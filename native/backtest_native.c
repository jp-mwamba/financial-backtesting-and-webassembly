/*
 * backtest_native.c : Moteur de backtesting en C natif (sans Emscripten)
 *
 * Compile :  gcc -O2 -std=c11 -Wno-unused-result -lm -o backtest_native backtest_native.c
 * Usage   :  ./backtest_native <csv_file> <n_runs> <warmup> <short_w> <long_w> <capital>
 *
 * Ce binaire est la RÉFÉRENCE de vitesse maximale pour le benchmark.
 *
 * Conception du harness de mesure :
 *   Les tableaux auxiliaires SMA sont alloués UNE SEULE FOIS avant la boucle
 *   de mesure et réutilisés à chaque run. Cela garantit une comparaison loyale
 *   avec WebAssembly, dont la mémoire linéaire est également pré-allouée une
 *   seule fois au chargement du module.
 */

#define _POSIX_C_SOURCE 200809L
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <math.h>
#include <time.h>

/* Structure de résultats */
typedef struct {
    double pnl;           /* rendement total en %      */
    double trades;        /* nombre de trades          */
    double max_drawdown;  /* drawdown maximal en %     */
    double sharpe;        /* ratio de Sharpe annualisé */
    double final_equity;  /* capital final en USD      */
} BacktestResult;

/* Kernel de backtesting 
 * Complexité O(n) : calcul SMA par fenêtre glissante.
 * Les buffers sma_s et sma_l sont passés en paramètre (pré-alloués) pour que
 * le malloc/free ne soit PAS inclus dans le temps mesuré. On mesure ainsi
 * uniquement le calcul, comme le fait le module WebAssembly.*/
static void backtest(
    const double*   prices,
    int             n,
    int             short_w,
    int             long_w,
    double          capital,
    double*         sma_s,    /* buffer pré-alloué, taille n */
    double*         sma_l,    /* buffer pré-alloué, taille n */
    BacktestResult* out
) {
    /* Calcul des SMA par fenêtre glissante O(n) */
    double sum_s = 0.0, sum_l = 0.0;
    for (int i = 0; i < n; i++) {
        sum_s += prices[i];
        sum_l += prices[i];
        if (i >= short_w) sum_s -= prices[i - short_w];
        if (i >= long_w)  sum_l -= prices[i - long_w];
        sma_s[i] = (i >= short_w - 1) ? sum_s / short_w : 0.0;
        sma_l[i] = (i >= long_w  - 1) ? sum_l / long_w  : 0.0;
    }

    /* Stratégie Long-only SMA Crossover */
    double cash    = capital;
    int    pos     = 0;
    int    trades  = 0;
    double peak    = capital;
    double max_dd  = 0.0;
    double sum_r   = 0.0, sum_r2 = 0.0;
    int    ret_cnt = 0;
    double prev_eq = capital;

    for (int i = long_w; i < n; i++) {
        double equity = cash + (double)pos * prices[i];

        if (equity > peak) peak = equity;
        double dd = (peak - equity) / peak;
        if (dd > max_dd) max_dd = dd;

        if (prev_eq > 0.0) {
            double r = (equity - prev_eq) / prev_eq;
            sum_r  += r;
            sum_r2 += r * r;
            ret_cnt++;
        }
        prev_eq = equity;

        int bull = (sma_s[i] > sma_l[i]) ? 1 : 0;
        if (bull && pos == 0) {
            pos   = (int)(cash / prices[i]);
            cash -= (double)pos * prices[i];
            trades++;
        } else if (!bull && pos > 0) {
            cash += (double)pos * prices[i];
            pos   = 0;
            trades++;
        }
    }

    if (pos > 0) cash += (double)pos * prices[n - 1];

    double sharpe = 0.0;
    if (ret_cnt > 0) {
        double mean     = sum_r / ret_cnt;
        double variance = (sum_r2 / ret_cnt) - (mean * mean);
        if (variance > 0.0) sharpe = (mean / sqrt(variance)) * sqrt(252.0);
    }

    out->pnl          = ((cash - capital) / capital) * 100.0;
    out->trades       = (double)trades;
    out->max_drawdown = max_dd * 100.0;
    out->sharpe       = sharpe;
    out->final_equity = cash;
}

/* Lecture CSV : extrait la colonne close (index 4, 0-based) */
static double* read_csv_prices(const char* filename, int* out_n) {
    FILE* f = fopen(filename, "r");
    if (!f) { fprintf(stderr, "Erreur: impossible d'ouvrir %s\n", filename); return NULL; }

    int     capacity = 4096;
    double* prices   = (double*)malloc(capacity * sizeof(double));
    int     n        = 0;
    char    line[512];
    fgets(line, sizeof(line), f); /* skip header */

    while (fgets(line, sizeof(line), f)) {
        char* tok = strtok(line, ",");
        for (int col = 0; col < 4; col++) tok = strtok(NULL, ",");
        if (tok) {
            if (n >= capacity) {
                capacity *= 2;
                prices = (double*)realloc(prices, capacity * sizeof(double));
            }
            prices[n++] = atof(tok);
        }
    }
    fclose(f);
    *out_n = n;
    return prices;
}

/* Horloge haute résolution */
static double now_ms(void) {
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC, &ts);
    return ts.tv_sec * 1000.0 + ts.tv_nsec / 1e6;
}

static int cmp_double(const void* a, const void* b) {
    double da = *(const double*)a;
    double db = *(const double*)b;
    return (da > db) - (da < db);
}

/* Point d'entrée */
int main(int argc, char* argv[]) {
    if (argc < 7) {
        fprintf(stderr, "Usage: %s <csv> <n_runs> <warmup> <short_w> <long_w> <capital>\n",
                argv[0]);
        return 1;
    }
    const char* csv_file = argv[1];
    int    n_runs  = atoi(argv[2]);
    int    warmup  = atoi(argv[3]);
    int    short_w = atoi(argv[4]);
    int    long_w  = atoi(argv[5]);
    double capital = atof(argv[6]);

    int     n;
    double* prices = read_csv_prices(csv_file, &n);
    if (!prices) return 1;

    /* Pré-allocation des buffers SMA UNE SEULE FOIS, hors boucle de mesure.
     * Même comportement que le module Wasm dont la mémoire linéaire est
     * initialisée au chargement du module, pas à chaque appel. */
    double* sma_s = (double*)malloc(n * sizeof(double));
    double* sma_l = (double*)malloc(n * sizeof(double));
    if (!sma_s || !sma_l) {
        fprintf(stderr, "Erreur: allocation mémoire impossible\n");
        return 1;
    }

    double*        times  = (double*)malloc(n_runs * sizeof(double));
    BacktestResult result = {0};

    /* Warm-up (non mesuré) */
    for (int i = 0; i < warmup; i++)
        backtest(prices, n, short_w, long_w, capital, sma_s, sma_l, &result);

    /* Mesures */
    for (int i = 0; i < n_runs; i++) {
        double t0 = now_ms();
        backtest(prices, n, short_w, long_w, capital, sma_s, sma_l, &result);
        times[i] = now_ms() - t0;
    }

    /* Statistiques */
    double sum = 0.0;
    for (int i = 0; i < n_runs; i++) sum += times[i];
    double mean = sum / n_runs;

    qsort(times, n_runs, sizeof(double), cmp_double);
    double p50 = times[(int)(n_runs * 0.50)];
    double p95 = times[(int)(n_runs * 0.95)];

    double var = 0.0;
    for (int i = 0; i < n_runs; i++) var += (times[i] - mean) * (times[i] - mean);
    double stddev = sqrt(var / n_runs);

    /* Sortie JSON */
    printf("{\n");
    printf("  \"engine\": \"native_c\",\n");
    printf("  \"n_prices\": %d,\n", n);
    printf("  \"n_runs\": %d,\n", n_runs);
    printf("  \"mean_ms\": %.4f,\n", mean);
    printf("  \"p50_ms\": %.4f,\n", p50);
    printf("  \"p95_ms\": %.4f,\n", p95);
    printf("  \"stddev_ms\": %.4f,\n", stddev);
    printf("  \"pnl\": %.4f,\n", result.pnl);
    printf("  \"trades\": %.0f,\n", result.trades);
    printf("  \"max_drawdown\": %.4f,\n", result.max_drawdown);
    printf("  \"sharpe\": %.4f,\n", result.sharpe);
    printf("  \"final_equity\": %.2f\n", result.final_equity);
    printf("}\n");

    free(sma_s);
    free(sma_l);
    free(prices);
    free(times);
    return 0;
}

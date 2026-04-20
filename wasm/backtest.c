/*
 * backtest.c : Kernel de backtesting WebAssembly
 * Compilé avec Emscripten : emcc backtest.c -o backtest.js ...
 *
 * Stratégie : Dual SMA Crossover (croisement de moyennes mobiles simples)
 *   - Achat  : SMA_courte > SMA_longue  et  position = 0
 *   - Vente  : SMA_courte <= SMA_longue et  position > 0
 *   - Long only, capital entièrement investi à chaque signal
 */

#include <math.h>
#include <stdint.h>
#include <emscripten.h>

/* Structure de résultats */
typedef struct {
    double pnl;           /* rendement total en %                 */
    double trades;        /* nombre de trades                     */
    double max_drawdown;  /* drawdown maximal en %                */
    double sharpe;        /* ratio de Sharpe annualisé (rf=0)     */
    double final_equity;  /* capital final en USD                 */
} BacktestResult;

/* Fonction principale exportée vers JavaScript */
EMSCRIPTEN_KEEPALIVE
void backtest(
    const double* prices,   /* tableau de prix de clôture          */
    int           n,        /* nombre de prix                      */
    int           short_w,  /* fenêtre SMA courte (ex. 10)         */
    int           long_w,   /* fenêtre SMA longue (ex. 50)         */
    double        capital,  /* capital initial (ex. 100000.0)      */
    BacktestResult* out     /* pointeur vers la struct de sortie   */
) {
    /* Tableaux auxiliaires alloués sur la pile (VLA C99) */
    double* sma_s = (double*)malloc(n * sizeof(double));
    double* sma_l = (double*)malloc(n * sizeof(double));

    if (!sma_s || !sma_l) return; // sécurité minimale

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

    /* Boucle de trading */
    double cash     = capital;
    int    position = 0;       /* nombre d'unités détenues */
    int    trades   = 0;
    double peak     = capital;
    double max_dd   = 0.0;

    /* Accumulateurs pour le ratio de Sharpe (évite un tableau de retours) */
    double sum_r    = 0.0;
    double sum_r2   = 0.0;
    int    ret_cnt  = 0;
    double prev_eq  = capital;

    for (int i = long_w; i < n; i++) {
        double equity = cash + (double)position * prices[i];

        /* Mise à jour du drawdown */
        if (equity > peak) peak = equity;
        double dd = (peak - equity) / peak;
        if (dd > max_dd) max_dd = dd;

        /* Retour journalier pour Sharpe */
        if (prev_eq > 0.0) {
            double r = (equity - prev_eq) / prev_eq;
            sum_r  += r;
            sum_r2 += r * r;
            ret_cnt++;
        }
        prev_eq = equity;

        int bull = (sma_s[i] > sma_l[i]) ? 1 : 0;

        /* Signal ACHAT */
        if (bull && position == 0) {
            position = (int)(cash / prices[i]);
            cash    -= (double)position * prices[i];
            trades++;
        }
        /* Signal VENTE */
        else if (!bull && position > 0) {
            cash    += (double)position * prices[i];
            position = 0;
            trades++;
        }
    }

    /* Clôture de la position ouverte en fin de série */
    if (position > 0) {
        cash += (double)position * prices[n - 1];
    }

    /* Ratio de Sharpe annualisé */
    double sharpe = 0.0;
    if (ret_cnt > 0) {
        double mean     = sum_r / ret_cnt;
        double variance = (sum_r2 / ret_cnt) - (mean * mean);
        if (variance > 0.0) {
            sharpe = (mean / sqrt(variance)) * sqrt(252.0);
        }
    }

    /* Écriture des résultats */
    out->pnl          = ((cash - capital) / capital) * 100.0;
    out->trades       = (double)trades;
    out->max_drawdown = max_dd * 100.0;
    out->sharpe       = sharpe;
    out->final_equity = cash;

    free(sma_s);
    free(sma_l);
}

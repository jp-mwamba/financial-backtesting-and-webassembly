# Projet Cassiopée : Backtesting Financier & WebAssembly

Moteur de backtesting financier comparant C natif (gcc -O2), WebAssembly (emcc -O2)
et JavaScript (V8 JIT) sur une stratégie SMA Crossover (BTC-USD synthétique, GBM seed=42).

## Démarrage en une seule commande

```bash
npm run all
```

Ce script unique fait dans l'ordre :

| 1/4 | Génération des CSV (GBM seed=42) | ~1 s |
| 2/4 | Compilation C natif (`gcc -O2`) | ~1 s |
| 3/4 | Installation emsdk + compilation Wasm (`emcc -O2`) | ~2 min (1ère fois) |
| 4/4 | Benchmark complet (30 runs × 3 tailles × 3 moteurs) | ~10 s |

Exécutions suivantes : les étapes 2 et 3 détectent que les binaires existent
et se sautent automatiquement. `npm run all` prend alors moins de 20 secondes.

## Prérequis

- Node.js v18+ : `node --version`
- GCC** : `gcc --version`
- Git + Python 3 : requis par Emscripten (généralement déjà présents sous Linux/macOS)

## Commandes individuelles

| `npm run generate-data` | Génère les 3 fichiers CSV |
| `npm run compile-native` | Compile `native/backtest_native` |
| `npm run compile-wasm` | Installe emsdk + compile `wasm/backtest.wasm` |
| `npm run benchmark` | Lance le benchmark (binaires déjà compilés) |
| **`npm run all`** | **Tout en une fois via `run_all.sh`** |

## Structure

```
cassiopee/
├── run_all.sh                  ← Script principal (appelé par npm run all)
├── package.json
├── data/
│   ├── generate.js             ← GBM seed=42
│   └── btcusd_{1000,10000,100000}.csv
├── native/
│   ├── backtest_native.c       ← Kernel C + harness, buffers pré-alloués
│   └── Makefile
├── wasm/
│   ├── backtest.c              ← Même kernel → WebAssembly
│   ├── engine_wasm.js          ← Wrapper Node.js
│   └── install_and_compile.sh  ← Installation emsdk locale
├── emsdk/                      ← Créé automatiquement
├── benchmark/
│   ├── benchmark_full.js       ← Compare les 3 moteurs
│   └── results_full.json       ← Résultats du dernier run
└── demo/
    └── index.html              ← Visualisation des résultats
```

## Résultats typiques (sur la même machine)

| Dataset | C natif | WebAssembly | JavaScript |
| 1 000 lignes  | 0,005 ms (réf.) | 0,059 ms (×0,08) | 0,362 ms (×0,01) |
| 10 000 lignes | 0,054 ms (réf.) | 0,376 ms (×0,14) | 0,469 ms (×0,12) |
| 100 000 lignes| 0,565 ms (réf.) | 1,131 ms (×0,50) | 2,911 ms (×0,19) |

> *Temps P50 (médiane). Le C natif est la référence vitesse maximale.
> Wasm est ~2× plus lent que natif sur grands datasets, mais
> ~2,6× plus rapide que JavaScript.*

## Note sur la mesure

Les buffers SMA (`sma_s`, `sma_l`) sont alloués une seule fois avant la boucle
de mesure dans le harness C, comme le fait le module Wasm (mémoire linéaire pré-allouée).
Cela garantit une comparaison équitable : on mesure le calcul pur, pas les allocations.

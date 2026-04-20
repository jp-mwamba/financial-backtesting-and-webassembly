/**
 * engine_wasm.js : Wrapper Node.js pour le module WebAssembly
 *
 * Orchestre l'interface entre Node.js et le kernel C compilé en Wasm :
 *   1. Initialisation asynchrone du module (Singleton)
 *   2. Sérialisation des données JS → mémoire linéaire Wasm (HEAPF64)
 *   3. Appel du kernel via ccall
 *   4. Désérialisation des résultats et libération mémoire
 */

'use strict';

const path = require('path');

let _Module = null;

/**
 * Charge et initialise le module WebAssembly (une seule fois).
 * Le fichier backtest.js (glue Emscripten) doit être dans le même dossier.
 */
async function initWasmEngine() {
  if (_Module) return _Module;

  const createModule = require(path.join(__dirname, 'backtest.js'));

  _Module = await createModule({
    // Indique au runtime l'emplacement exact du fichier .wasm sur le disque
    locateFile: (file) => {
      if (file.endsWith('.wasm')) {
        return path.join(__dirname, file);
      }
      return file;
    }
  });

  return _Module;
}

/**
 * Exécute la stratégie SMA Crossover via le kernel C compilé en Wasm.
 *
 * Flux :  Float64Array JS → HEAPF64 (heap Wasm) → kernel C → résultats → JS
 *
 * @param {Float64Array} prices  - Série de prix de clôture
 * @param {number} shortW        - Fenêtre SMA courte (défaut : 10)
 * @param {number} longW         - Fenêtre SMA longue (défaut : 50)
 * @param {number} capital       - Capital initial en USD (défaut : 100000)
 * @returns {Promise<object>}    - Métriques financières
 */
async function runBacktest(prices, shortW = 10, longW = 50, capital = 100000) {
  const Module = await initWasmEngine();
  const n = prices.length;

  // 1. Allouer n * 8 octets dans le heap Wasm (un double = 8 octets)
  const pricesPtr = Module._malloc(n * 8);

  // 2. Copier le Float64Array JS vers la mémoire linéaire Wasm
  Module.HEAPF64.set(prices, pricesPtr / 8);

  // 3. Allouer la structure de résultats (5 doubles = 40 octets)
  const resultPtr = Module._malloc(5 * 8);

  // 4. Appeler le kernel C compilé via ccall
  Module.ccall(
    'backtest',
    null,
    ['number', 'number', 'number', 'number', 'number', 'number'],
    [pricesPtr, n, shortW, longW, capital, resultPtr]
  );

  // 5. Lire les résultats depuis la mémoire Wasm
  const base = resultPtr / 8;
  const result = {
    pnl         : +Module.HEAPF64[base + 0].toFixed(4),
    trades      : Module.HEAPF64[base + 1],
    maxDrawdown : +Module.HEAPF64[base + 2].toFixed(4),
    sharpe      : +Module.HEAPF64[base + 3].toFixed(4),
    finalEquity : +Module.HEAPF64[base + 4].toFixed(2),
  };

  // 6. Libérer la mémoire : obligatoire (pas de GC en Wasm)
  Module._free(pricesPtr);
  Module._free(resultPtr);

  return result;
}

module.exports = { initWasmEngine, runBacktest };

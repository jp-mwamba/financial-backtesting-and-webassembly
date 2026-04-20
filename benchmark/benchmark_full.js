/**
 * benchmark_full.js : Comparaison Native C vs WebAssembly vs JavaScript
 *
 * Prérequis avant de lancer :
 *   1. cd native && make && cd ..           (compile le binaire C natif)
 *   2. bash wasm/install_and_compile.sh     (compile le module Wasm)
 *
 * Lancement :
 *   npm run all        → génère les données + lance ce benchmark
 *   node benchmark/benchmark_full.js
 */

'use strict';

const { execSync } = require('child_process');
const path         = require('path');
const fs           = require('fs');

const N_RUNS  = 30;
const WARMUP  = 5;
const SHORT_W = 10;
const LONG_W  = 50;
const CAPITAL = 100000;
const SIZES   = [1000, 10000, 100000];
const ROOT    = path.join(__dirname, '..');

function stats(arr) {
  const sorted   = [...arr].sort((a, b) => a - b);
  const mean     = arr.reduce((s, v) => s + v, 0) / arr.length;
  const variance = arr.reduce((s, v) => s + (v - mean) ** 2, 0) / arr.length;
  return {
    mean  : +mean.toFixed(4),
    p50   : +sorted[Math.floor(arr.length * 0.50)].toFixed(4),
    p95   : +sorted[Math.floor(arr.length * 0.95)].toFixed(4),
    stddev: +Math.sqrt(variance).toFixed(4),
  };
}

function loadCSV(csvPath) {
  const lines  = fs.readFileSync(csvPath, 'utf8').trim().split('\n');
  const prices = new Float64Array(lines.length - 1);
  for (let i = 1; i < lines.length; i++)
    prices[i - 1] = parseFloat(lines[i].split(',')[4]);
  return prices;
}

function backtestJS(prices, shortW, longW, capital) {
  const n = prices.length;
  const smaS = new Float64Array(n), smaL = new Float64Array(n);
  let sumS = 0, sumL = 0;
  for (let i = 0; i < n; i++) {
    sumS += prices[i]; sumL += prices[i];
    if (i >= shortW) sumS -= prices[i - shortW];
    if (i >= longW)  sumL -= prices[i - longW];
    smaS[i] = i >= shortW - 1 ? sumS / shortW : 0;
    smaL[i] = i >= longW  - 1 ? sumL / longW  : 0;
  }
  let cash = capital, pos = 0, trades = 0, peak = capital, maxDD = 0;
  let sumR = 0, sumR2 = 0, cnt = 0, prevEq = capital;
  for (let i = longW; i < n; i++) {
    const eq = cash + pos * prices[i];
    if (eq > peak) peak = eq;
    const dd = (peak - eq) / peak; if (dd > maxDD) maxDD = dd;
    if (prevEq > 0) { const r = (eq - prevEq) / prevEq; sumR += r; sumR2 += r*r; cnt++; }
    prevEq = eq;
    const bull = smaS[i] > smaL[i];
    if (bull && pos === 0)    { pos = Math.floor(cash / prices[i]); cash -= pos * prices[i]; trades++; }
    else if (!bull && pos > 0){ cash += pos * prices[i]; pos = 0; trades++; }
  }
  if (pos > 0) cash += pos * prices[n - 1];
  let sharpe = 0;
  if (cnt > 0) { const m = sumR/cnt, v = sumR2/cnt - m*m; if (v>0) sharpe = (m/Math.sqrt(v))*Math.sqrt(252); }
  return {
    pnl: +((cash-capital)/capital*100).toFixed(4), trades,
    maxDrawdown: +(maxDD*100).toFixed(4), sharpe: +sharpe.toFixed(4),
    finalEquity: +cash.toFixed(2),
  };
}

function runNative(csvPath) {
  const binaryPath = path.join(ROOT, 'native', 'backtest_native');
  if (!fs.existsSync(binaryPath)) {
    console.log('  ⚠  Binaire natif absent → cd native && make');
    return null;
  }
  try {
    const cmd = `"${binaryPath}" "${csvPath}" ${N_RUNS} ${WARMUP} ${SHORT_W} ${LONG_W} ${CAPITAL}`;
    return JSON.parse(execSync(cmd, { encoding: 'utf8', timeout: 60000 }).trim());
  } catch (e) {
    console.error(`  ✗  Erreur binaire natif : ${e.message}`);
    return null;
  }
}

async function benchmarkWasm(prices) {
  const emccPath = path.join(ROOT, 'wasm', 'backtest.js');
  if (!fs.existsSync(emccPath)) {
    console.log('  ⚠  Module Wasm absent → bash wasm/install_and_compile.sh');
    return null;
  }
  const { runBacktest, initWasmEngine } = require(path.join(ROOT, 'wasm', 'engine_wasm.js'));
  await initWasmEngine();
  const runFn = (p) => runBacktest(p, SHORT_W, LONG_W, CAPITAL);
  for (let i = 0; i < WARMUP; i++) await runFn(prices);
  const times = []; let last = null;
  for (let i = 0; i < N_RUNS; i++) {
    const t0 = performance.now(); last = await runFn(prices); times.push(performance.now() - t0);
  }
  return { ...stats(times), ...last, engine: 'wasm_emscripten' };
}

function benchmarkJS(prices) {
  for (let i = 0; i < WARMUP; i++) backtestJS(prices, SHORT_W, LONG_W, CAPITAL);
  const times = []; let last = null;
  for (let i = 0; i < N_RUNS; i++) {
    const t0 = performance.now(); last = backtestJS(prices, SHORT_W, LONG_W, CAPITAL); times.push(performance.now() - t0);
  }
  return { ...stats(times), ...last, engine: 'javascript_v8' };
}

function printTable(results) {
  console.log('\n' + '═'.repeat(95));
  console.log('  RÉSULTATS — C natif vs WebAssembly vs JavaScript');
  console.log('═'.repeat(95));
  for (const [size, r] of Object.entries(results)) {
    console.log(`\n  ── Dataset ${parseInt(size).toLocaleString('fr-FR')} lignes ──`);
    const ref = r.native ? r.native.mean_ms : null;
    if (r.native)
      console.log(`  ${'C natif (gcc -O2)'.padEnd(26)} moy=${r.native.mean_ms.toFixed(4)}ms  p50=${r.native.p50_ms.toFixed(4)}ms  p95=${r.native.p95_ms.toFixed(4)}ms  → référence`);
    else
      console.log(`  ${'C natif (gcc -O2)'.padEnd(26)} → non disponible`);
    if (r.wasm)
      console.log(`  ${'WebAssembly (emcc -O2)'.padEnd(26)} moy=${r.wasm.mean.toFixed(4)}ms  p50=${r.wasm.p50.toFixed(4)}ms  p95=${r.wasm.p95.toFixed(4)}ms${ref ? '  → ×' + (ref/r.wasm.mean).toFixed(2) + ' du natif' : ''}`);
    if (r.js)
      console.log(`  ${'JavaScript (V8 JIT)'.padEnd(26)} moy=${r.js.mean.toFixed(4)}ms  p50=${r.js.p50.toFixed(4)}ms  p95=${r.js.p95.toFixed(4)}ms${ref ? '  → ×' + (ref/r.js.mean).toFixed(2) + ' du natif' : ''}`);
    if (r.wasm && r.js) {
      const ok = Math.abs(r.wasm.pnl - r.js.pnl) < 0.001 && r.wasm.trades === r.js.trades;
      console.log(`  → Validation : PnL=${r.wasm.pnl}%  Trades=${r.wasm.trades}  MaxDD=${r.wasm.maxDrawdown}%  Sharpe=${r.wasm.sharpe}  [${ok ? '✓ IDENTIQUE' : '✗ DIVERGENCE'}]`);
    }
  }
  console.log('\n' + '═'.repeat(95));
}

async function main() {
  console.log('\n╔══════════════════════════════════════════════════════════╗');
  console.log('║   Projet Cassiopée — Benchmark C natif vs Wasm vs JS   ║');
  console.log('╚══════════════════════════════════════════════════════════╝\n');
  console.log(`  Protocole : ${N_RUNS} runs · ${WARMUP} warm-up → ${N_RUNS-WARMUP} mesures`);
  console.log(`  SMA(${SHORT_W}j)/SMA(${LONG_W}j) · Capital ${CAPITAL.toLocaleString('fr-FR')} USD\n`);
  const allResults = {};
  for (const size of SIZES) {
    const csvPath = path.join(ROOT, 'data', `btcusd_${size}.csv`);
    if (!fs.existsSync(csvPath)) {
      console.error(`  ✗  Fichier manquant : ${csvPath}\n     Lancez : npm run generate-data`);
      process.exit(1);
    }
    const prices = loadCSV(csvPath);
    console.log(`\n[Dataset ${size.toLocaleString('fr-FR')} lignes]`);
    console.log('  Exécution C natif...');
    const nativeResult = runNative(csvPath);
    console.log('  Exécution WebAssembly...');
    const wasmResult = await benchmarkWasm(prices);
    console.log('  Exécution JavaScript...');
    const jsResult = benchmarkJS(prices);
    allResults[size] = { native: nativeResult, wasm: wasmResult, js: jsResult };
  }
  printTable(allResults);
  const outPath = path.join(__dirname, 'results_full.json');
  fs.writeFileSync(outPath, JSON.stringify(allResults, null, 2));
  console.log(`\n  ✓  Résultats sauvegardés → ${outPath}\n`);
}

main().catch(console.error);

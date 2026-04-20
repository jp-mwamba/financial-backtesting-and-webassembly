/**
 * generate.js : Génération de données synthétiques via le modèle GBM
 *
 * Modèle : Mouvement Brownien Géométrique (Geometric Brownian Motion)
 *   S(t+1) = S(t) * exp((mu - sigma²/2) + sigma * Z)
 *   où Z ~ N(0,1) est généré par un LCG déterministe (seed=42)
 *
 * Usage : node data/generate.js
 * Sorties : data/btcusd_1000.csv, btcusd_10000.csv, btcusd_100000.csv
 */

const fs   = require('fs');
const path = require('path');

// Paramètres du marché BTC-USD 
const PARAMS = {
  S0    : 30000,   // Prix initial en USD
  mu    : 0.0002,  // Drift quotidien (~5.2 % annuel)
  sigma : 0.018,   // Volatilité quotidienne (~28.6 % annualisée)
  seed  : 42,      // Graine déterministe pour la reproductibilité
};

// Générateur de nombres pseudo-aléatoires (LCG : générateur congruentiel linéaire)
// LCG classique : garantit des résultats identiques entre JS et C
function makeLCG(seed) {
  let s = seed >>> 0;
  return function() {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

// Box-Muller : transforme U(0,1) en N(0,1)
function makeNormal(lcg) {
  let spare = null;
  return function() {
    if (spare !== null) { const v = spare; spare = null; return v; }
    let u, v, s;
    do { u = lcg() * 2 - 1; v = lcg() * 2 - 1; s = u*u + v*v; } while (s >= 1 || s === 0);
    const m = Math.sqrt(-2 * Math.log(s) / s);
    spare = v * m;
    return u * m;
  };
}

// Génération de la série de prix 
function generatePrices(n, params) {
  const { S0, mu, sigma, seed } = params;
  const lcg    = makeLCG(seed);
  const normal = makeNormal(lcg);
  const prices = new Float64Array(n);
  prices[0] = S0;
  const drift = mu - (sigma * sigma) / 2;
  for (let i = 1; i < n; i++) {
    prices[i] = prices[i-1] * Math.exp(drift + sigma * normal());
  }
  return prices;
}

// Écriture des fichiers CSV
function toCSV(prices) {
  let csv = 'date,open,high,low,close,volume\n';
  const base = new Date('2020-01-01');
  for (let i = 0; i < prices.length; i++) {
    const d   = new Date(base.getTime() + i * 86400000);
    const p   = prices[i];
    const hi  = p * 1.005;
    const lo  = p * 0.995;
    const vol = Math.floor(1e9 + Math.random() * 5e8);
    csv += `${d.toISOString().slice(0,10)},${p.toFixed(2)},${hi.toFixed(2)},${lo.toFixed(2)},${p.toFixed(2)},${vol}\n`;
  }
  return csv;
}

const SIZES = [1000, 10000, 100000];
const dir   = path.join(__dirname);

for (const n of SIZES) {
  const prices = generatePrices(n, PARAMS);
  const csv    = toCSV(prices);
  const file   = path.join(dir, `btcusd_${n}.csv`);
  fs.writeFileSync(file, csv);
  console.log(`✓ ${file} — ${n} lignes générées (S0=${PARAMS.S0}, mu=${PARAMS.mu}, sigma=${PARAMS.sigma}, seed=${PARAMS.seed})`);
}
console.log('\nDonnées générées avec succès.');

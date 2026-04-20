#!/usr/bin/env bash
# run_all.sh : Lance le pipeline complet du projet Cassiopée
#
# Ce script fait tout dans UNE SEULE session shell :
#   1. Génération des données CSV (GBM seed=42)
#   2. Compilation du binaire natif C (gcc -O2)
#   3. Installation d'Emscripten + compilation WebAssembly (emcc -O2)
#   4. Exécution du benchmark comparatif complet
#
# Usage :
#   npm run all
#   bash run_all.sh
#
# Durée (premier lancement) : ~2 min (téléchargement emsdk ~500 MB)
# Durées suivantes : quelques secondes (tout déjà compilé)

set -e  # Arrêt immédiat si une commande échoue

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
EMSDK_DIR="$ROOT/emsdk"

echo ""
echo "╔══════════════════════════════════════════════════════════════╗"
echo "║   Projet Cassiopée — Pipeline complet (npm run all)         ║"
echo "╚══════════════════════════════════════════════════════════════╝"
echo ""

# Étape 1 : Génération des données
echo "▶ [1/4] Génération des données synthétiques..."
node "$ROOT/data/generate.js"
echo ""

# Étape 2 : Compilation binaire natif C 
echo "▶ [2/4] Compilation du binaire natif C..."
cd "$ROOT/native"
make
cd "$ROOT"
echo ""

# Étape 3 : Installation Emscripten + compilation Wasm 
echo "▶ [3/4] WebAssembly (Emscripten)..."

WASM_JS="$ROOT/wasm/backtest.js"
WASM_BIN="$ROOT/wasm/backtest.wasm"

if [ -f "$WASM_JS" ] && [ -f "$WASM_BIN" ]; then
  echo "  ✓ Module Wasm déjà compilé — skip."
  echo "    (Pour recompiler : rm $WASM_JS $WASM_BIN && npm run all)"
else
  # Vérifier les dépendances
  for cmd in git python3; do
    if ! command -v "$cmd" &>/dev/null; then
      echo "  ✗ '$cmd' est requis. Installez-le : sudo apt install $cmd"
      exit 1
    fi
  done

  # Cloner emsdk si absent
  if [ ! -d "$EMSDK_DIR" ]; then
    echo "  ▶ Clonage du SDK Emscripten dans $EMSDK_DIR ..."
    git clone https://github.com/emscripten-core/emsdk.git "$EMSDK_DIR"
  else
    echo "  ✓ emsdk déjà présent."
  fi

  # Installer et activer Emscripten
  echo "  ▶ Installation/activation d'Emscripten (latest)..."
  cd "$EMSDK_DIR"
  ./emsdk install latest
  ./emsdk activate latest

  # Charger les variables d'environnement dans CETTE session
  source "$EMSDK_DIR/emsdk_env.sh"

  echo ""
  echo "  ▶ Version Emscripten : $(emcc --version | head -1)"

  # Compiler backtest.c -> .wasm + .js
  echo "  ▶ Compilation backtest.c → backtest.wasm + backtest.js ..."
  cd "$ROOT/wasm"

  emcc backtest.c \
    -O2 \
    -s WASM=1 \
    -o backtest.js \
    -s EXPORTED_FUNCTIONS='["_backtest","_malloc","_free"]' \
    -s EXPORTED_RUNTIME_METHODS='["ccall","cwrap","HEAPF64"]' \
    -s ALLOW_MEMORY_GROWTH=1 \
    -s ENVIRONMENT='node' \
    -s MODULARIZE=1 \
    -s EXPORT_NAME='createModule'

  echo "  ✓ Compilation Wasm réussie."
  cd "$ROOT"
fi

echo ""

# Étape 4 : Benchmark 
echo "▶ [4/4] Exécution du benchmark..."
echo ""
node "$ROOT/benchmark/benchmark_full.js"

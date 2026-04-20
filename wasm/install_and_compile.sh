#!/usr/bin/env bash
# install_and_compile.sh
# Installe Emscripten (emsdk) localement dans le projet, puis compile
# backtest.c en module WebAssembly (backtest.wasm + backtest.js).
#
# • L'emsdk est installé dans <racine_projet>/emsdk/ : rien n'est modifié
#   dans le système global.
# • Si backtest.js est déjà présent, la compilation est sautée.
# • Si emsdk est déjà cloné, on saute le git clone.
#
# Durée (premier lancement) : ~2 min (téléchargement ~500 MB).
# Systèmes supportés : Linux, macOS.
#
# Usage :
#   bash wasm/install_and_compile.sh
#   npm run compile-wasm

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
EMSDK_DIR="$ROOT_DIR/emsdk"
WASM_OUT="$SCRIPT_DIR/backtest.js"

echo ""
echo "═══════════════════════════════════════════════════════════════"
echo "  Projet Cassiopée — Emscripten + Compilation WebAssembly"
echo "═══════════════════════════════════════════════════════════════"

# Vérifier si la compilation est déjà faite 
if [ -f "$WASM_OUT" ] && [ -f "$SCRIPT_DIR/backtest.wasm" ]; then
  echo ""
  echo "✓ Module WebAssembly déjà compilé (backtest.js + backtest.wasm présents)."
  echo "  Pour forcer une recompilation, supprimez les fichiers générés :"
  echo "    rm $WASM_OUT $SCRIPT_DIR/backtest.wasm"
  echo ""
  echo "  Skipping."
  exit 0
fi

# Vérifier les dépendances système 
if ! command -v git &>/dev/null; then
  echo "✗ git est requis mais n'est pas installé."
  echo "  sudo apt install git  (Debian/Ubuntu)"
  exit 1
fi

if ! command -v python3 &>/dev/null; then
  echo "✗ python3 est requis par emsdk mais n'est pas installé."
  echo "  sudo apt install python3  (Debian/Ubuntu)"
  exit 1
fi

# Étape 1 : Cloner emsdk si absent 
if [ ! -d "$EMSDK_DIR" ]; then
  echo ""
  echo "▶ Clonage du SDK Emscripten dans $EMSDK_DIR ..."
  git clone https://github.com/emscripten-core/emsdk.git "$EMSDK_DIR"
  if [ $? -ne 0 ]; then
    echo "✗ Échec du clonage. Vérifiez votre connexion internet."
    exit 1
  fi
else
  echo ""
  echo "✓ emsdk déjà présent dans $EMSDK_DIR"
fi

# Étape 2 : Installer et activer Emscripten 
echo ""
echo "▶ Installation et activation d'Emscripten (latest) ..."
cd "$EMSDK_DIR"
./emsdk install latest
if [ $? -ne 0 ]; then
  echo "✗ Échec de l'installation d'Emscripten."
  exit 1
fi

./emsdk activate latest
if [ $? -ne 0 ]; then
  echo "✗ Échec de l'activation d'Emscripten."
  exit 1
fi

# Charger les variables d'environnement (PATH, EMCC, etc.)
source "$EMSDK_DIR/emsdk_env.sh"

# Vérification 
echo ""
echo "▶ Version Emscripten installée :"
emcc --version | head -1

# Étape 3 : Compiler backtest.c → WebAssembly 
echo ""
echo "▶ Compilation de backtest.c → backtest.wasm + backtest.js ..."
cd "$SCRIPT_DIR"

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

if [ $? -ne 0 ]; then
  echo "✗ Échec de la compilation Emscripten."
  exit 1
fi

# Vérification finale 
if [ ! -f "$WASM_OUT" ] || [ ! -f "$SCRIPT_DIR/backtest.wasm" ]; then
  echo "✗ Les fichiers de sortie sont absents malgré la compilation."
  exit 1
fi

echo ""
echo "✓ Compilation réussie !"
echo "  → $SCRIPT_DIR/backtest.wasm"
echo "  → $SCRIPT_DIR/backtest.js"
echo ""

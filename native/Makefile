# Makefile — Compilation du moteur de backtesting natif (C)
#
# Usage depuis la racine du projet :
#   cd native && make          → compile backtest_native
#   cd native && make clean    → supprime le binaire
#   npm run compile-native     → équivalent depuis la racine
#
# Ce binaire est la référence de vitesse maximale pour le benchmark.

CC     = gcc
CFLAGS = -O2 -std=c11 -Wall -Wextra -Wno-unused-result
LIBS   = -lm
TARGET = backtest_native
SRC    = backtest_native.c

all: $(TARGET)

$(TARGET): $(SRC)
	@echo "▶ Compilation de $(SRC) → $(TARGET) ..."
	$(CC) $(CFLAGS) -o $(TARGET) $(SRC) $(LIBS)
	@echo "✓ Binaire natif compilé : native/$(TARGET)"

clean:
	rm -f $(TARGET)
	@echo "✓ Nettoyage effectué."

.PHONY: all clean

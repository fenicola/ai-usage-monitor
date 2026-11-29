#!/bin/bash
# Installazione completa su macOS in un solo comando:
#  1) servizio che parte a ogni accensione e tiene la dashboard sempre aggiornata
#  2) app "AI Usage Monitor" con icona in Applicazioni, Launchpad e Spotlight
set -e
DIR="$(cd "$(dirname "$0")/.." && pwd)"
command -v node >/dev/null || { echo "Serve Node.js 18 o successivo: https://nodejs.org (oppure: brew install node)"; exit 1; }
# cartella per i dati personali accanto al codice (mai su git)
mkdir -p "$DIR/../dati-personali"
"$DIR/scripts/autostart-macos.sh" install
"$DIR/scripts/build-macos-app.sh"
open -a "AI Usage Monitor" || true
echo "✓ Fatto. Trovi AI Usage Monitor in Applicazioni: trascinala nel Dock se vuoi."

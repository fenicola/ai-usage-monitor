#!/bin/bash
# Doppio clic su macOS per avviare la dashboard e aprirla nel browser.
cd "$(dirname "$0")" || exit 1
if ! command -v node >/dev/null 2>&1; then
  echo "Serve Node.js (versione 18 o successiva): https://nodejs.org"
  read -r -p "Premi invio per chiudere"
  exit 1
fi
node server.js --open

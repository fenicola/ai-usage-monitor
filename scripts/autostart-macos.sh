#!/bin/bash
# Avvio automatico su macOS: la dashboard parte al login e resta sempre attiva su http://localhost:4317
#   ./scripts/autostart-macos.sh install     installa e avvia
#   ./scripts/autostart-macos.sh uninstall   rimuove
set -e
LABEL="local.ai-usage-monitor"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
DIR="$(cd "$(dirname "$0")/.." && pwd)"
NODE="$(command -v node || true)"

case "$1" in
  install)
    [ -z "$NODE" ] && { echo "Node.js non trovato"; exit 1; }
    mkdir -p "$HOME/Library/LaunchAgents"
    cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key><array><string>$NODE</string><string>$DIR/server.js</string></array>
  <key>WorkingDirectory</key><string>$DIR</string>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>StandardOutPath</key><string>/tmp/ai-usage-monitor.log</string>
  <key>StandardErrorPath</key><string>/tmp/ai-usage-monitor.log</string>
</dict>
</plist>
EOF
    launchctl unload "$PLIST" 2>/dev/null || true
    launchctl load "$PLIST"
    echo "Installato. Apri http://localhost:4317"
    ;;
  uninstall)
    launchctl unload "$PLIST" 2>/dev/null || true
    rm -f "$PLIST"
    echo "Rimosso."
    ;;
  *)
    echo "Uso: $0 install | uninstall"
    ;;
esac

#!/bin/bash
# Crea "AI Usage Monitor.app" (app nativa con icona) e la installa in /Applications (o ~/Applications).
# Richiede gli strumenti da riga di comando di Xcode:  xcode-select --install
set -e
DIR="$(cd "$(dirname "$0")/.." && pwd)"
NAME="AI Usage Monitor"
BUILD="$(mktemp -d)"
APP="$BUILD/$NAME.app"
PORT="${PORT:-4317}"

command -v swiftc >/dev/null || { echo "Serve Swift: esegui 'xcode-select --install' e riprova."; exit 1; }

echo "→ Compilo l'app…"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
swiftc -O -o "$APP/Contents/MacOS/$NAME" "$DIR/macos/AIUsageMonitor.swift" -framework Cocoa -framework WebKit

echo "→ Disegno l'icona…"
swift "$DIR/macos/make-icon.swift" "$BUILD/AppIcon.iconset" >/dev/null
iconutil -c icns "$BUILD/AppIcon.iconset" -o "$APP/Contents/Resources/AppIcon.icns"

cat > "$APP/Contents/Info.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key><string>$NAME</string>
  <key>CFBundleDisplayName</key><string>$NAME</string>
  <key>CFBundleIdentifier</key><string>local.ai-usage-monitor.app</string>
  <key>CFBundleExecutable</key><string>$NAME</string>
  <key>CFBundleIconFile</key><string>AppIcon</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>1.0</string>
  <key>CFBundleVersion</key><string>1</string>
  <key>LSMinimumSystemVersion</key><string>12.0</string>
  <key>LSApplicationCategoryType</key><string>public.app-category.productivity</string>
  <key>NSHighResolutionCapable</key><true/>
  <key>NSHumanReadableCopyright</key><string>© 2026 Nicola (github.com/fenicola) · MIT</string>
  <key>NSAppTransportSecurity</key><dict><key>NSAllowsLocalNetworking</key><true/></dict>
  <key>AIUDServerPath</key><string>$DIR</string>
  <key>AIUDPort</key><integer>$PORT</integer>
</dict>
</plist>
EOF

codesign --force --deep -s - "$APP" >/dev/null 2>&1 || true

DEST="/Applications"
[ -w "$DEST" ] || { DEST="$HOME/Applications"; mkdir -p "$DEST"; }
rm -rf "$DEST/$NAME.app"
cp -R "$APP" "$DEST/"
rm -rf "$BUILD"
# aggiorna la cache delle icone di Finder/Dock
touch "$DEST/$NAME.app"
/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister -f "$DEST/$NAME.app" >/dev/null 2>&1 || true
echo "✓ Installata in $DEST/$NAME.app"

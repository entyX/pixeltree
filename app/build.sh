#!/bin/zsh
# Builds Pixeltree.app into build/. Copy it to /Applications to install.
set -e
cd "${0:A:h}/.."
A=build/Pixeltree.app/Contents
rm -rf build/Pixeltree.app build/icon.iconset
mkdir -p $A/MacOS $A/Resources build/icon.iconset
swiftc -O -o $A/MacOS/Pixeltree app/main.swift app/lens.swift
for s in 16 32 128 256 512; do
  sips -z $s $s app/icon.png --out build/icon.iconset/icon_${s}x$s.png >/dev/null
  sips -z $((s*2)) $((s*2)) app/icon.png --out build/icon.iconset/icon_${s}x$s@2x.png >/dev/null
done
iconutil -c icns build/icon.iconset -o $A/Resources/icon.icns
cat > $A/Info.plist <<P
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleName</key><string>Pixeltree</string>
<key>CFBundleIdentifier</key><string>local.pixeltree</string>
<key>CFBundleExecutable</key><string>Pixeltree</string>
<key>CFBundleIconFile</key><string>icon</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>0.1</string>
<key>LSMinimumSystemVersion</key><string>14.0</string>
<key>NSHighResolutionCapable</key><true/>
<key>NSDocumentsFolderUsageDescription</key><string>Pixeltree keeps its models and your art in Documents/Pixeltree.</string>
<key>NSAppTransportSecurity</key><dict><key>NSAllowsLocalNetworking</key><true/></dict>
<key>PixeltreeRoot</key><string>$PWD</string>
</dict></plist>
P
codesign --force --sign - build/Pixeltree.app

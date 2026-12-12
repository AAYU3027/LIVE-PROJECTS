#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
if [ ! -d WebRTC.xcframework ]; then
 curl -fsSL https://github.com/stasel/WebRTC/releases/download/137.0.0/WebRTC-M137.xcframework.zip -o WebRTC.zip
 echo "9b45c5c5ecae392403758bb7262f408aa3cff705d41e862dd766856b610c3edd  WebRTC.zip" | shasum -a 256 -c -
 unzip -qo WebRTC.zip
fi
xcodegen generate
xcodebuild -project Player.xcodeproj -scheme Player -configuration Release -destination 'generic/platform=iOS' -derivedDataPath build CODE_SIGNING_ALLOWED=NO build

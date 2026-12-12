#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
sdk=${ANDROID_HOME:?Set ANDROID_HOME}
bt=${BUILD_TOOLS:-"$sdk/build-tools/35.0.0"}
jar="$sdk/platforms/android-35/android.jar"
abi=${ABI:-arm64-v8a}
d="$(mktemp -d)"
trap 'rm -rf "$d"' EXIT
aar=${WEBRTC_AAR:-"$d/rtc.aar"}
if [ ! -f "$aar" ]; then
  curl -fsSL https://repo.maven.apache.org/maven2/io/github/webrtc-sdk/android/144.7559.09/android-144.7559.09.aar -o "$aar"
fi
echo "34cf91dd7497e5fe88adb76ba29ccae35db42dd6614ce548b79ce037b6d634d5  $aar" | shasum -a 256 -c -
unzip -qo "$aar" classes.jar "jni/$abi/*" -d "$d"
mv "$d/jni" "$d/lib"
mkdir "$d/classes"
javac --release 11 -cp "$jar:$d/classes.jar" -d "$d/classes" src/app/anishare/player/*.java
"$bt/d8" --min-api 29 --lib "$jar" --output "$d" "$d/classes.jar" "$d"/classes/app/anishare/player/*.class
"$bt/aapt2" compile --dir res -o "$d/res.zip"
"$bt/aapt2" link -I "$jar" --manifest AndroidManifest.xml -o "$d/base.apk" "$d/res.zip"
(cd "$d" && zip -q -9 -r base.apk classes.dex lib)
"$bt/zipalign" -f -P 16 4 "$d/base.apk" "$d/aligned.apk"
: "${PLAYER_KEYSTORE:?Set path to signing keystore}" "${PLAYER_PASSWORD:?Set password in environment}"
"$bt/apksigner" sign --ks "$PLAYER_KEYSTORE" --ks-pass env:PLAYER_PASSWORD --out "ANishare-player-$abi.apk" "$d/aligned.apk"
"$bt/apksigner" verify --verbose --print-certs "ANishare-player-$abi.apk"

#!/usr/bin/env bash
# Сборка APK на Linux без Gradle; шаги те же, что в build-android-apk.ps1.
# Нужны JDK 17+, node, unzip и Android SDK:
#   ANDROID_BUILD_TOOLS — папка build-tools с aapt2, zipalign, lib/d8.jar и lib/apksigner.jar
#   ANDROID_JAR         — android.jar из platform-35
# Подпись: android/signing/orbita-dev.keystore и ORBITA_KEYSTORE_PASS (или keystore-password.txt рядом с ключом).
set -euo pipefail
cd "$(dirname "$0")/.."
: "${ANDROID_BUILD_TOOLS:?укажите папку build-tools}" "${ANDROID_JAR:?укажите путь к android.jar}"
bt=$ANDROID_BUILD_TOOLS; build=android/build; signing=android/signing; keystore=$signing/orbita-dev.keystore; pass_file=$signing/keystore-password.txt
out=dist/Orbita-Android.apk

node scripts/build-android.mjs
rm -rf "$build"; mkdir -p "$build"/{gen,classes,dex} "$signing" android/assets
cp dist/Orbita-Android.html android/assets/orbita.html
"$bt/aapt2" compile --dir android/res -o "$build/res.zip"
"$bt/aapt2" link -o "$build/unsigned.apk" -I "$ANDROID_JAR" --manifest android/AndroidManifest.xml -R "$build/res.zip" -A android/assets --java "$build/gen" --auto-add-overlay
find "$build/gen" android/java -name '*.java' -print0 | xargs -0 javac -encoding UTF-8 -source 17 -target 17 -Xlint:-options -classpath "$ANDROID_JAR" -d "$build/classes"
find "$build/classes" -name '*.class' -print0 | xargs -0 java -cp "$bt/lib/d8.jar" com.android.tools.r8.D8 --lib "$ANDROID_JAR" --min-api 29 --output "$build/dex"
jar --update --file "$build/unsigned.apk" -C "$build/dex" classes.dex
"$bt/zipalign" -f 4 "$build/unsigned.apk" "$build/aligned.apk"

if [ -n "${ORBITA_KEYSTORE_PASS:-}" ]; then ORBITA_KS_PASS=$ORBITA_KEYSTORE_PASS
elif [ -f "$pass_file" ]; then ORBITA_KS_PASS=$(tr -d '\r\n' < "$pass_file")
elif [ -f "$keystore" ]; then echo "Ключ $keystore есть, но пароль не задан: ORBITA_KEYSTORE_PASS или $pass_file" >&2; exit 1
else ORBITA_KS_PASS=$(od -An -N16 -tx1 /dev/urandom | tr -d ' \n'); (umask 077; echo "$ORBITA_KS_PASS" > "$pass_file"); fi
export ORBITA_KS_PASS
[ -f "$keystore" ] || keytool -genkeypair -keystore "$keystore" -storepass:env ORBITA_KS_PASS -keypass:env ORBITA_KS_PASS -alias orbita -keyalg RSA -keysize 2048 -validity 10000 -dname 'CN=Orbita Offline, OU=Office, O=Orbita, L=Local, C=RU'
java -jar "$bt/lib/apksigner.jar" sign --ks "$keystore" --ks-key-alias orbita --ks-pass env:ORBITA_KS_PASS --key-pass env:ORBITA_KS_PASS --v1-signing-enabled false --v2-signing-enabled true --v3-signing-enabled true --v4-signing-enabled false --out "$out" "$build/aligned.apk"
java -jar "$bt/lib/apksigner.jar" verify --verbose --print-certs "$out"
echo "APK: $out"

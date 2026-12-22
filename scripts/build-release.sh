#!/usr/bin/env bash
# Собирает файлы релиза в out/. APK берётся готовым из dist/: ключа подписи в репозитории нет.
set -euo pipefail
cd "$(dirname "$0")/.."
v=$(node -p "require('./package.json').version")
rm -rf out; mkdir out
npm run -s build:android
cmp dist/Orbita-Android.html android/assets/orbita.html
# APK должен содержать именно этот интерфейс, иначе его забыли пересобрать.
unzip -p dist/Orbita-Android.apk assets/orbita.html | cmp - dist/Orbita-Android.html

tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
base=https://nodejs.org/dist/latest-v24.x
curl -fsSL "$base/SHASUMS256.txt" -o "$tmp/sums"
curl -fsSL "$base/win-x64/node.exe" -o "$tmp/node.exe"
echo "$(awk '$2=="win-x64/node.exe"{print $1}' "$tmp/sums")  $tmp/node.exe" | sha256sum -c -
ORBITA_WINDOWS_NODE="$tmp/node.exe" npm run -s package:windows
(cd dist && python3 -m zipfile -c ../out/Orbita-Windows.zip Orbita-Windows)
cp dist/Orbita-Android.apk dist/Orbita-Android.html out/
{ cat "releases/$v.md"; printf '\n### SHA-256\n```\n'; (cd out && sha256sum Orbita-Windows.zip Orbita-Android.apk Orbita-Android.html); printf '```\n'; } > "$tmp/notes"
mv "$tmp/notes" out/NOTES.md

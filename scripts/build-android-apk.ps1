# Builds the native Orbitа Android WebView APK without Gradle.
# Requires the toolchain downloaded by: node scripts/fetch-android-toolchain.mjs
# and unpacked into .android-tools as described in android/README.md.
param([switch]$SkipWebBuild)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root
$tools = Join-Path $root '.android-tools'
$node = (Get-Command node -ErrorAction SilentlyContinue | Select-Object -First 1).Source
if (-not $node) { throw 'Node.js не найден в PATH.' }
if (-not $SkipWebBuild) { & $node scripts\build-android.mjs; if ($LASTEXITCODE -ne 0) { throw 'build-android.mjs failed' } }
$javaHome = Get-ChildItem $tools -Directory | Where-Object { Test-Path (Join-Path $_.FullName 'bin\java.exe') } | Select-Object -First 1
if (-not $javaHome) { $javaHome = Get-ChildItem (Join-Path $tools 'jdk21') -Directory | Where-Object { Test-Path (Join-Path $_.FullName 'bin\java.exe') } | Select-Object -First 1 }
if (-not $javaHome) { throw 'JDK not found in .android-tools. Run scripts/fetch-android-toolchain.mjs and unpack jdk21.zip.' }
$javaHome = $javaHome.FullName
$java = Join-Path $javaHome 'bin\java.exe'; $javac = Join-Path $javaHome 'bin\javac.exe'; $jar = Join-Path $javaHome 'bin\jar.exe'; $keytool = Join-Path $javaHome 'bin\keytool.exe'
$bt = Get-ChildItem $tools -Directory | Where-Object { Test-Path (Join-Path $_.FullName 'aapt2.exe') } | Select-Object -First 1
if (-not $bt) { $bt = Get-ChildItem (Join-Path $tools 'build-tools') -Directory | Where-Object { Test-Path (Join-Path $_.FullName 'aapt2.exe') } | Select-Object -First 1 }
if (-not $bt) { throw 'Android build-tools not found (aapt2.exe). Extract build-tools_r35_windows.zip into .android-tools/build-tools.' }
$bt = $bt.FullName
$aapt2 = Join-Path $bt 'aapt2.exe'; $zipalign = Join-Path $bt 'zipalign.exe'; $d8jar = Join-Path $bt 'lib\d8.jar'; $apksigner = Join-Path $bt 'lib\apksigner.jar'
$androidJar = Get-ChildItem $tools -Recurse -Filter android.jar | Select-Object -First 1
if (-not $androidJar) { throw 'android.jar not found. Extract platform-35_r02.zip into .android-tools/platform-35.' }
$androidJar = $androidJar.FullName
$env:JAVA_HOME = $javaHome; $env:Path = (Join-Path $javaHome 'bin') + ';' + $env:Path
$build = Join-Path $root 'android\build'
if (Test-Path $build) { Remove-Item -Recurse -Force $build }
$gen = Join-Path $build 'gen'; $classes = Join-Path $build 'classes'; $dex = Join-Path $build 'dex'
New-Item -ItemType Directory -Force $gen, $classes, $dex, (Join-Path $root 'android\assets'), (Join-Path $root 'dist') | Out-Null
Copy-Item (Join-Path $root 'dist\Orbita-Android.html') (Join-Path $root 'android\assets\orbita.html') -Force
Write-Host '[1/8] aapt2 compile resources'
& $aapt2 compile --dir 'android\res' -o (Join-Path $build 'res.zip'); if ($LASTEXITCODE -ne 0) { throw 'aapt2 compile failed' }
Write-Host '[2/8] aapt2 link'
& $aapt2 link -o (Join-Path $build 'base.apk') -I $androidJar --manifest 'android\AndroidManifest.xml' -R (Join-Path $build 'res.zip') -A 'android\assets' --java $gen --auto-add-overlay; if ($LASTEXITCODE -ne 0) { throw 'aapt2 link failed' }
Write-Host '[3/8] javac'
$sources = @((Get-ChildItem $gen -Recurse -Filter '*.java' | ForEach-Object { $_.FullName }), (Join-Path $root 'android\java\ru\orbita\app\MainActivity.java'))
& $javac -encoding UTF-8 -source 17 -target 17 -Xlint:-options -classpath $androidJar -d $classes @sources; if ($LASTEXITCODE -ne 0) { throw 'javac failed' }
Write-Host '[4/8] d8 → classes.dex'
$classFiles = @(Get-ChildItem (Join-Path $classes 'ru\orbita\app') -Filter '*.class' | ForEach-Object { $_.FullName })
& $java -Xmx1g -cp $d8jar com.android.tools.r8.D8 --lib $androidJar --min-api 29 --output $dex @classFiles; if ($LASTEXITCODE -ne 0) { throw 'd8 failed' }
Write-Host '[5/8] package classes.dex'
Copy-Item (Join-Path $build 'base.apk') (Join-Path $build 'unsigned.apk') -Force
& $jar --update --file (Join-Path $build 'unsigned.apk') -C $dex classes.dex; if ($LASTEXITCODE -ne 0) { throw 'jar update failed' }
Write-Host '[6/8] zipalign'
& $zipalign -f 4 (Join-Path $build 'unsigned.apk') (Join-Path $build 'aligned.apk'); if ($LASTEXITCODE -ne 0) { throw 'zipalign failed' }
$signing = Join-Path $root 'android\signing'; New-Item -ItemType Directory -Force $signing | Out-Null
$keystore = Join-Path $signing 'orbita-dev.keystore'; $alias = 'orbita'
# Пароль ключа не хранится в репозитории: переменная ORBITA_KEYSTORE_PASS или файл рядом с ключом (папка signing/ в .gitignore).
$passFile = Join-Path $signing 'keystore-password.txt'
if ($env:ORBITA_KEYSTORE_PASS) { $pass = $env:ORBITA_KEYSTORE_PASS }
elseif (Test-Path $passFile) { $pass = (Get-Content $passFile -Raw).Trim() }
elseif (Test-Path $keystore) { throw "Ключ $keystore уже есть, но пароль не задан. Укажите его в ORBITA_KEYSTORE_PASS или в файле $passFile." }
else { $pass = [guid]::NewGuid().ToString('N'); Set-Content -Path $passFile -Value $pass -Encoding ascii; Write-Host "Пароль нового ключа сохранён в $passFile" }
$env:ORBITA_KS_PASS = $pass
if (-not (Test-Path $keystore)) {
  Write-Host '[7/8] generate local signing key (development/self-distribution key)'
  & $keytool -genkeypair -v -keystore $keystore -storepass:env ORBITA_KS_PASS -keypass:env ORBITA_KS_PASS -alias $alias -keyalg RSA -keysize 2048 -validity 10000 -dname 'CN=Orbita Offline, OU=Office, O=Orbita, L=Local, C=RU'; if ($LASTEXITCODE -ne 0) { throw 'keytool failed' }
} else { Write-Host '[7/8] using existing local signing key' }
$out = Join-Path $root 'dist\Orbita-Android.apk'
& $java -jar $apksigner sign --ks $keystore --ks-key-alias $alias --ks-pass env:ORBITA_KS_PASS --key-pass env:ORBITA_KS_PASS --v1-signing-enabled false --v2-signing-enabled true --v3-signing-enabled true --v4-signing-enabled false --out $out (Join-Path $build 'aligned.apk'); if ($LASTEXITCODE -ne 0) { throw 'apksigner sign failed' }
Write-Host '[8/8] verify'
& $java -jar $apksigner verify --verbose --print-certs $out; if ($LASTEXITCODE -ne 0) { throw 'apksigner verify failed' }
$sizeMb = [math]::Round((Get-Item $out).Length / 1MB, 2)
Write-Host "APK built: $out ($sizeMb MB)"

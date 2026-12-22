# Android-исходники «Орбиты»

- `AndroidManifest.xml` — `ru.orbita.app`, minSdk 29, targetSdk 34, только разрешения календаря; разрешения `INTERNET` нет.
- `java/ru/orbita/app/MainActivity.java` — WebView-оболочка, выбор файлов, `MediaStore` и `JavascriptInterface` `OrbitaNative` для `CalendarContract`.
- `res/drawable-nodpi/orbita_icon.png` — иконка 192×192.
- `assets/orbita.html` — генерируется сборкой из `dist/Orbita-Android.html` (не редактируйте вручную).
- `signing/orbita-dev.keystore` — локальный ключ разработки (alias `orbita`; пароль — в переменной `ORBITA_KEYSTORE_PASS` или в файле `signing/keystore-password.txt`) для самоподписанных обновлений. Он создаётся скриптом сборки при отсутствии и **не публикуется в git** (папка `signing/` в `.gitignore`). Для публикации в магазине замените его собственным закрытым ключом. Если вы потеряете этот локальный ключ, Android не установит новое обновление поверх уже установленного APK без удаления приложения.
- `build/` — временная папка сборки.

Сборка без Gradle:

```powershell
node ..\scripts\fetch-android-toolchain.mjs
# распаковать архивы из ..\.android-tools\downloads в ..\.android-tools\jdk21, build-tools, platform-35
powershell -ExecutionPolicy Bypass -File ..\scripts\build-android-apk.ps1
```

Подробности: [../docs/NATIVE_ANDROID.md](../docs/NATIVE_ANDROID.md).

# Hrvatko Jukebox on Android

The app id is `com.hrvatko.jukebox`. It is a Capacitor WebView around `apps/web/dist`, plus a QR scanner (`@capacitor-mlkit/barcode-scanning`) and saved hosts (`@capacitor/preferences`).

The phone talks to the PC over plain HTTP on the LAN. Capacitor is set to `androidScheme: 'http'` and `cleartext: true`, and the manifest sets `usesCleartextTraffic="true"`. A network-security config cannot whitelist a whole private IP range, so cleartext is allowed for the app. Do not put this APK on the public internet.

Optional HTTPS is off unless the admin sets `https_enabled`. The host then generates a self-signed certificate whose SAN list includes `localhost`, `127.0.0.1`, and the current LAN addresses. A browser can continue past the warning. The APK will not trust that certificate by itself: Android does not give WebViews the user's installed CAs unless the app's network security config allows user CAs, and this project does not do that. To use HTTPS from the APK you would install the host certificate and change the app to trust user CAs, or keep using HTTP on the LAN. That APK path was not tried here.

## What was not run here

This build machine has JDK 21 and does not have an Android SDK (`ANDROID_HOME` is unset). `./gradlew assembleDebug` was not run, and no APK was installed. The staff alert plugin at `apps/android/plugins/staff-alerts` is source only and was not compiled. The steps below are what to run on a Windows or macOS machine with Android Studio.

## Build a debug APK

1. Install Android Studio (current stable) so it provides JDK 21 and Android SDK 36 (or the SDK Capacitor 9 asks for).
2. From the repo root, with Node.js 24:

   ```bash
   pnpm install
   pnpm android:sync
   ```

   That builds the web app and runs `cap sync android`.

3. Either open `apps/android/android` in Android Studio and choose Run, or:

   ```bash
   pnpm android:debug
   ```

   The debug APK is `apps/android/android/app/build/outputs/apk/debug/app-debug.apk`.

4. On the Pixel 6: Settings → Security → Install unknown apps, allow the installer you use, then sideload the APK. First launch asks for the camera (Scan QR). Point it at the QR on `http://localhost:8787/host` on the PC. The phone and the PC must be on the same Wi‑Fi, and that Wi‑Fi must not isolate clients.

`<input type="file" accept="audio/*" multiple>` is what the Upload tab uses. If Android 13+ WebView does not return the file, add `@capawesome/capacitor-file-picker` (8.1.1 is the current release that accepts Capacitor 8 or 9) and call it from the Upload tab.

Android 17 may add a local-network permission. If the phone can open the page in Chrome but the APK cannot connect, add that permission to the manifest and ask for it at runtime.

## Speaker bridge (not compiled here)

`apps/android/plugins/bridge-player/` is the Capacitor plugin contract for “Use this phone as speaker”. The Java source is written. It is not wired into the Gradle project and was not compiled, because this machine has no Android SDK. On a machine with Android Studio, replace the stub with a Media3 `MediaSessionService` plus ExoPlayer, a foreground service of type `mediaPlayback`, and an OkHttp WebSocket to `/ws/bridge`. Declare `FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_MEDIA_PLAYBACK`, `POST_NOTIFICATIONS`, `WAKE_LOCK`, and `INTERNET`. The 30-minute screen-off test to a JBL 720 was not run.

## Release signing

Keep the keystore outside this repo.

```bash
keytool -genkeypair -v -keystore "$HOME/hrvatko-jukebox.jks" -alias hrvatko -keyalg RSA -keysize 2048 -validity 10000
cd apps/android/android
./gradlew assembleRelease
```

Sign the release APK with `apksigner` using that keystore. Do not commit `*.jks`.

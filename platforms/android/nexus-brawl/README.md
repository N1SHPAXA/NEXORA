# NEXUS BRAWL — Android Floating Overlay App

Dedicated Android Kotlin project enabling the circular 3D **BRAWL** assistant across your home screen, app switcher, Chrome, and the Chess.com Android app.

## Capabilities & Platform Compliance
- **System Overlay (`SYSTEM_ALERT_WINDOW`)**: Floats the 56×56 circular 3D purple orb above other apps with drag-anywhere placement, persisted coordinates, tap-outside minimization, and 5-second press-and-hold deactivation.
- **Foreground Service (`mediaProjection`)**: Keeps BRAWL alive under Android background-service rules with a persistent notification and a one-tap **Disable BRAWL** action.
- **Battery & Screen Awareness**: Automatically skips capture cycles whenever `PowerManager.isInteractive` is false (screen off).
- **4-Control Compact Panel**: Strictly `WHICH PLAY?`, `SWITCH`, `TIME LOOP`, and `SCAN / STOP`.
- **Non-Touchable Board-Locked Layer**: Draws the purple best-move arrow and square highlights over the detected board without blocking your touches.

## Build & Run
1. Open `platforms/android/nexus-brawl` in **Android Studio (Ladybug or newer)**.
2. Connect an Android 8.0+ (API 26+) device or emulator.
3. Set your NEXUS server URL inside the app (defaults to `http://10.0.2.2:3000` for Android Emulator, or use your LAN/HTTPS NEXUS host URL on a physical phone).
4. Grant **Display over other apps** and **Screen capture** when prompted, then open Chess.com or Chrome.

# Definitely Not a Trap!

A browser platformer built with Phaser, TypeScript, and Vite. Play through seven Adventure Mode levels, each with its own traps and checkpoints. Choose Easy for the seven original courses. Hard Level 1 takes a separate route through the flooded foundry, with higher platforms, a moving deck, bait traps, and two widely spaced checkpoints. Level unlocks are shared. Checkpoint saves and records are stored separately for each mode.

## Run locally

```sh
npm ci
npm run dev
npm run build
npm run preview
```

Move with **A / D** or the **arrow keys**. Jump using **Space**, **W**, or **↑**. Tap jump for a short hop or hold it for height. The game fills the window and enters fullscreen on the first click when the browser allows it. Click **Pause** or press **P** to pause. Press **R** to retry the current checkpoint. Menus support Tab and Enter. On phones, turn the screen sideways and use the on-screen direction arrows, up arrow to jump, and Pause button. Turning the phone upright during a run pauses the game.

Open the `.tmj` maps in `src/maps` with Tiled to edit platforms, traps, coins, and narrator triggers. The map's coordinate system matches the game world. Surface rectangles define platforms. The Objects layer uses point objects with a type. The integer `range` sets patrol distance, bridge width, chase length, or moving-platform travel, depending on the object. Spikes can set an integer `warningMs` to change their warning duration. A matching `channel` links a switch to a platform. Set `mounted` to true to place the switch on the moving deck. Narrator points use a string `text` property. A return route uses a returnExit point with outboundSurface and returnSurface rectangles in the Surfaces layer.

The six backdrops and the eight-pose hero sprite sheet in `public/art` were generated from the approved Easy Peasy concept using ImageGen. The original concept is in `design/easy-peasy-reference.png`.

## Android test build

The Android app includes the seven levels and their assets for offline play. Browser and Android progress are stored separately.

Install Node.js 24 or newer, JDK 25, and the [Android SDK command-line tools](https://developer.android.com/tools/sdkmanager). Set ANDROID_HOME to your SDK folder and add the command-line tools to PATH. Then install the SDK packages and build the app.

```powershell
sdkmanager --install 'platforms;android-37.0' 'build-tools;36.0.0'
npm ci
npm run android:sync
Push-Location android
.\gradlew.bat assembleDebug
Pop-Location
```

The APK is at **android/app/build/outputs/apk/debug/app-debug.apk**. For a cloud build, open **Actions → Android APK** on GitHub and download **definitely-not-a-trap-android** from a successful run. It contains the debug APK for testing on an Android device.

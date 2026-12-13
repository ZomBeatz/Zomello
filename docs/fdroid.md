# Zomello on F-Droid

F-Droid only lists free software. The Android app has one part that isn't: Google's Firebase, used for notifications
from a Zomello Server while Zomello is closed. So there's a second build without it.

## The build without Firebase

`ZOMELLO_FOSS=1` (or Gradle's `-Pfoss`) leaves out the Firebase library, its Gradle plugin and its service:

```bash
source scripts/android-env.sh
ZOMELLO_FOSS=1 npx tauri android build --apk --target aarch64
```

- Firebase code lives in `src-tauri/gen/android/app/src/gms/`; the stand-in that never gets a token is in `src/foss/`.
- The manifest's Firebase service sits between `<!-- gms -->` markers and is cut out of this build.
- That phone can't get notifications while Zomello is closed (Settings says so). Everything else is the same.

Each tagged release's "Build apps" run attaches `Zomello-fdroid-arm64.apk` (signed with the same key as `Zomello.apk`).

The listing (name, descriptions, icon, screenshots, What's new) is in `fastlane/metadata/android/en-US/`. Each release
needs `changelogs/<versionCode>.txt`, where the version code is major × 1000000 + minor × 1000 + patch (0.7.2 is 7002).

## Not IzzyOnDroid

IzzyOnDroid (requests now at https://codeberg.org/IzzyOnDroid/repodata) won't take apps whose code was written with
generative AI tools (their App Inclusion Policy, "AI policy"), and their request form asks about it. Zomello's code was,
so it doesn't qualify there. Checked December 2026; not requested.

## Obtainium (works now, no approval)

Obtainium installs and updates apps straight from GitHub releases. In Obtainium: Add app, paste
https://github.com/ZomBeatz/Zomello, and set the APK filter to `fdroid` to get `Zomello-fdroid-arm64.apk`.

## The main F-Droid repository (slower)

F-Droid builds the app itself from source, with a recipe in https://gitlab.com/fdroid/fdroiddata (a merge request
adding `metadata/com.zombeatz.zomello.yml`). A Tauri app needs Rust with the Android targets, Node and the Android
NDK on their build server. Expect review to take weeks.

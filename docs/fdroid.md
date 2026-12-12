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

## Route 1: IzzyOnDroid (quick)

IzzyOnDroid is an F-Droid repository that takes the APK from GitHub releases. The F-Droid app shows it once the repo
is added, and Droid-ify and Neo Store have it on by default. Ask for inclusion with an issue at
https://gitlab.com/IzzyOnDroid/repo/-/issues (template "Request for inclusion"):

- Source: https://github.com/ZomBeatz/Zomello (MIT)
- APK: the release asset `Zomello-fdroid-arm64.apk`
- Package name: `com.zombeatz.zomello`
- Listing: Fastlane metadata in `fastlane/metadata/android/en-US`
- Notes: the APK has no Firebase or Google Play Services; it's built with `ZOMELLO_FOSS=1`.

## Route 2: the main F-Droid repository (slower)

F-Droid builds the app itself from source, with a recipe in https://gitlab.com/fdroid/fdroiddata (a merge request
adding `metadata/com.zombeatz.zomello.yml`). A Tauri app needs Rust with the Android targets, Node and the Android
NDK on their build server. Expect review to take weeks. Start with IzzyOnDroid, then do this once it works there.

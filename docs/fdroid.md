# Zomello on F-Droid

F-Droid only lists free software. The Android app has one part that isn't: Google's Firebase, used for notifications
from a Zomello Server while Zomello is closed. So there's a second build without it.

## The build without Firebase

`ZOMELLO_FOSS=1` (or Gradle's `-Pfoss`) leaves out the Firebase library and plugin (`app/firebase.gradle.kts`) and its
service. For a quick local try:

```bash
source scripts/android-env.sh
ZOMELLO_FOSS=1 npx tauri android build --apk --target aarch64
```

- Firebase code lives in `src-tauri/gen/android/app/src/gms/`; the stand-in that never gets a token is in `src/foss/`.
- The manifest's Firebase service sits between `<!-- gms -->` markers and is cut out of this build.
- That phone can't get notifications while Zomello is closed (Settings says so). Everything else is the same.

The real F-Droid APK comes from `scripts/fdroid-build.sh`: it builds in F-Droid's own build-server image with the
same steps as F-Droid's recipe, so F-Droid's build of a release is byte for byte the same as ours (a reproducible
build). Each tagged release's "Build apps" run uses it and attaches `Zomello-fdroid-arm64.apk`, signed with the same key
as `Zomello.apk` but without zipalign or realigning (`apksigner --alignment-preserved`): F-Droid copies that signature
onto its own build, which only works if nothing else in the file changed. Things that made the builds differ, fixed:
git details in the APK (`vcsInfo` off), and an NDK named twice (F-Droid's `local.properties` and our `ndkPath`), which
made Gradle skip stripping the Rust library.

The listing (name, descriptions, icon, screenshots, What's new) is in `fastlane/metadata/android/en-US/`. Each release
needs `changelogs/<versionCode>.txt`, where the version code is major × 1000000 + minor × 1000 + patch (0.7.2 is 7002).

## Not IzzyOnDroid

IzzyOnDroid (requests now at https://codeberg.org/IzzyOnDroid/repodata) won't take apps whose code was written with
generative AI tools (their App Inclusion Policy, "AI policy"), and their request form asks about it. Zomello's code was,
so it doesn't qualify there. Checked December 2026; not requested.

## Obtainium (works now, no approval)

Obtainium installs and updates apps straight from GitHub releases. In Obtainium: Add app, paste
https://github.com/ZomBeatz/Zomello, and set the APK filter to `fdroid` to get `Zomello-fdroid-arm64.apk`.

## The main F-Droid repository

F-Droid builds the app itself from source, with our recipe: [`docs/fdroid-recipe.yml`](fdroid-recipe.yml), which
becomes `metadata/com.zombeatz.zomello.yml` in https://gitlab.com/fdroid/fdroiddata. It's reproducible: F-Droid
checks its build against `Zomello-fdroid-arm64.apk` from our release and ships it with our signature, so people can
switch between the F-Droid and GitHub copies without reinstalling.

Tested December 2026 with F-Droid's own `fdroid build` (their CI's steps, image `buildserver-trixie`): it builds,
passes their scanner, has no Google code, and comes out identical to ours.

**When:** F-Droid wants an app to be public and maintained for 6 months. The repository went public on
17 October 2026, so submit from **17 April 2027**.

**How to submit** (needs a GitLab account):

1. On https://gitlab.com/fdroid/fdroiddata click **Fork** (keep it public).
2. In the fork, add `metadata/com.zombeatz.zomello.yml` with the recipe. Set `versionName`, `versionCode` and
   `commit` (the full hash of the release tag: `git rev-parse v0.7.4^{commit}`) and `CurrentVersion` /
   `CurrentVersionCode` to the latest release. Keep only that one build.
3. Commit it to a new branch and open a merge request into `fdroid/fdroiddata` titled `New app: Zomello`, filling in
   the template (the text is in [`docs/fdroid-merge-request.md`](fdroid-merge-request.md)).
4. Watch the pipeline and answer the reviewers there. After it's merged, new tags are picked up automatically; each
   release only needs its `changelogs/<versionCode>.txt`.

If F-Droid's build server changes (image, NDK or Rust version), change `scripts/fdroid-build.sh` and the recipe together.

# F-Droid merge request (to paste)

Submit from 17 April 2027 (six months public). Steps are in [fdroid.md](fdroid.md). Title:

    New app: Zomello

Description (replace the template's text with this, then tick the checklist boxes below it that apply):

---

## Abstract for new app inclusion

### Please introduce the functions and usage of your app in summary, and also attach some screenshots.

Zomello is a planner: kanban boards with buckets and cards, plus list, calendar, timeline and chart views, and a
Home page with what's late, due today and coming up. Cards have checklists, due dates, priorities, labels, notes,
files and pictures, reminders and repeating tasks. Everything is stored on the phone; no account
is needed and it works offline. Optionally it syncs with Zomello on your own computer over the local network, or
with a Zomello Server you run yourself. Screenshots are in the Fastlane folder
(`fastlane/metadata/android/en-US/images/phoneScreenshots`).

### Please elaborate why you wrote this app. Please highlight the unique functions it provides over other similar apps in F-Droid.

A Trello-style planner that keeps your data on your own devices: no cloud account, and the same app on Android,
desktop (Windows, Linux, Mac) and iPhone, kept in sync directly between your own devices or through a self-hosted
server.

## Notes for reviewers

- **Reproducible build:** the recipe sets `Binaries` and `AllowedAPKSigningKeys`. Our release APK
  (`Zomello-fdroid-arm64.apk`) is built with `scripts/fdroid-build.sh` in the `buildserver-trixie` image with the
  recipe's steps, and we tested `fdroid build` against it locally: identical, and `apksigcopier compare` passes.
- **Tauri 2 app** (Rust + web view), built like the other Tauri recipes: Node and rustup from Debian, `npm ci`,
  `tauri android build`. arm64 only (about 13 MB).
- **No Firebase:** the Play build uses Firebase only for notifications from a self-hosted server while the app is
  closed. The F-Droid build leaves it out (`ZOMELLO_FOSS=1`, and the recipe deletes `firebase.gradle.kts` and
  `src/gms`); the built APK has no Google Play Services or Firebase code.
- **Anti-feature:** NonFreeNet, because you can optionally import a public Trello board from a link. Nothing else
  talks to a non-free service, there's no tracking, and the Android app doesn't check for updates.
- **AI disclosure:** the README says Zomello is made "with help from Claude Code", an AI coding assistant. It's MIT-licensed
  and the code is reviewed and tested by us.

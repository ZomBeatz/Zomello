# IzzyOnDroid request (to paste)

Open https://gitlab.com/IzzyOnDroid/repo/-/issues/new, pick the "Request for inclusion" template if offered,
and use this. Title:

    Request for inclusion: Zomello (com.zombeatz.zomello)

Body:

    **App:** Zomello, a free, open source planner: kanban boards with calendar and timeline views. No account, works offline.
    **Source code:** https://github.com/ZomBeatz/Zomello
    **License:** MIT
    **Package name:** com.zombeatz.zomello
    **APK:** the release asset `Zomello-fdroid-arm64.apk` on each GitHub release (https://github.com/ZomBeatz/Zomello/releases), first in v0.7.3
    **Listing:** Fastlane metadata in `fastlane/metadata/android/en-US` (title, descriptions, icon, screenshots, changelogs by version code)

    This APK is built without Firebase or any Google Play Services (`ZOMELLO_FOSS=1`, see docs/fdroid.md), so it has no
    proprietary libraries. The only thing missing compared with the Play build is notifications from a self-hosted
    Zomello Server while the app is closed.

    Optional network features, all off unless the user sets them up: connecting to a Zomello Server they run themselves,
    pairing with Zomello on their own computer over the local network, calendar links they add, and importing a public
    Trello board from a link they paste. No analytics or tracking, and the Android app doesn't check for updates
    itself, so it makes no network requests until the user sets one of these up.

    It's a Tauri app (Rust + a web view). The APK is arm64 only, about 13 MB.

    Thank you!

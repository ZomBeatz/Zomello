# The Zomello apps

Zomello comes in two kinds of programs, the way Plex does:

| | What it is | Runs on |
|---|---|---|
| **Zomello** (the app) | Your own boards, stored on that device. It can also open any **Zomello Server** you have an account on. | Windows, Linux, Android |
| **Zomello Server** | Hosts boards for several people: accounts, an Admin page, shared boards with invitations. | Windows, Linux, macOS (PC, NAS, Raspberry Pi) or Docker. See [server.md](server.md) |

Ways to work together:

- **Board files (`.zomello`)** work without any server. On a board, open **⋯ > Save as board file…** and send the file however you like: email, a USB stick, a chat. Whoever opens it gets their own copy of the board, attachments included. Double-clicking the file opens it in Zomello.
- **A Zomello Server** keeps one board that everyone works on together, live. In the app, add servers under **Settings > Zomello Servers**, by address or with **Find servers on this network**. They appear in the sidebar under *Servers*, and each one opens in its own window.
- **Phone & tablet access** (desktop app) lets your phone use the boards on your computer while you're on the same Wi-Fi. Set it up in **Settings > Phones & tablets**.

## Downloads

Every version is on the repository's **Releases** page:

| File | Install |
|---|---|
| `Zomello_x.y.z_x64-setup.exe` | **Windows 10/11.** Run it; it installs for your user, no admin needed. SmartScreen may say "Windows protected your PC": click **More info > Run anyway**. |
| `.AppImage`, `.deb`, `.rpm` | **Linux.** `.deb` for Ubuntu/Debian/Mint, `.rpm` for Fedora/openSUSE. The `.AppImage` runs anywhere (mark it executable first). |
| `Zomello.apk` | **Android.** See below. |

Data lives in `%APPDATA%\com.zombeatz.zomello` on Windows and `~/.local/share/com.zombeatz.zomello` on Linux.

## Android

### Installing the APK

1. Download `Zomello.apk` on the phone (or copy it over).
2. Open it. Android asks to allow installs from that app (Files or Chrome). Allow it, then tap **Install**.

Updates install over the old copy and keep your boards.

### Your computer's boards on your phone

The Android app keeps its own boards, and can also show your computer's boards, encrypted:

1. On the computer: Zomello > **Settings > Phones & tablets**. Turn it on and install its certificate on the phone; the page shows how.
2. In the phone app: **Settings > Servers > Boards on your computer**. Type the computer's `https://` address, or paste the pairing link from **Pair a device**, and tap **Connect**. Allow Zomello to reach devices on your network if Android asks.
3. The menu now has a section for each place: **This phone** and **My computer** (plus any Zomello Servers), each with its own sections and **+ Board**.

While the phone is on the same network, its boards also show up in the computer's sidebar and can be edited there. Nothing is copied: when the phone leaves, they disappear from the computer.

## Moving boards and cards between devices

**Boards.** In the phone app's menu, each place has its own heading (This phone, Computer, and any servers). Press and hold a board, drag it onto another place's heading, and let go. Zomello asks whether to **Move** it (it leaves the old place) or **Copy** it. You can also hold a board and choose **Move to…** or **Copy to…**. The board travels with its buckets, cards and attached files.

On the computer, a phone that's connected on the same Wi-Fi shows up in the sidebar with its boards. Drag one of your boards onto the phone's name to send it there, or drag one of the phone's boards into your own boards to bring it over. Right-click gives the same choices. Files attached to a phone's board stay on the phone when you bring it over from the computer; to move those too, do it from the phone.

**Cards.** Right-click (or press and hold) a card and choose **Copy card**, or use **Copy work order** on a bucket or board. Then open any board, on any device, and choose **Paste cards…** from the board's menu or a bucket's menu. If the device doesn't let Zomello read the clipboard, press and hold in the box and choose Paste. On a computer you can also just press Ctrl+V on a board. A plain list from anywhere works too: each line becomes a card.

## Building it yourself

Needs Node.js 20+ and Rust (rustup).

```bash
npm install
npm run app        # dev window with hot reload
npm run bundle     # Linux: AppImage, deb, rpm in src-tauri/target/release/bundle/
```

On Linux, `./scripts/install-desktop.sh` builds and installs Zomello into your app menu.

**Windows:** on a Windows PC, install Node.js LTS, Rust and the "Desktop development with C++" build tools, then `npm install` and `npm run bundle`. Or cross-compile from Linux:

```bash
rustup target add x86_64-pc-windows-msvc
cargo install --locked cargo-xwin
npm run bundle:windows
```

**Android:** install Android Studio, and in its SDK Manager add **NDK (Side by side)** and **Android SDK Command-line Tools**. Turn on USB debugging on the phone, plug it in, then:

```bash
npm run android
```

It builds the app, installs it on the phone and opens it.

**On GitHub:** **Actions > Build apps > Run workflow** builds Windows, Linux and the APK. Pushing a version tag (`git tag v0.2.0 && git push --tags`) starts **Release**: it runs the tests, builds everything into a draft release and checks that every file is there. `AUTO_PUBLISH` at the top of `.github/workflows/release.yml` decides whether it then publishes by itself or waits for you to press Publish. Run `./scripts/check-release.sh v0.2.0` before tagging.

**Updates from inside the app** (Windows installer, AppImage and Mac download) need a signing key, made once:
1. `npx tauri signer generate -w ~/.tauri/zomello.key` and pick a password. Keep the key file and password somewhere safe and never in git: if they're lost, everyone has to download the next version by hand once.
2. On GitHub, **Settings > Secrets and variables > Actions**: `TAURI_SIGNING_PRIVATE_KEY` (what's in `zomello.key`) and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`.
3. Put what's in `zomello.key.pub` (it's public) in `src-tauri/tauri.updater.conf.json` as `pubkey`.

Without the key, the app links to the release page instead.

## Known limits

- **Opening `.zomello` files by tapping (Android):** use **Settings > Data > Import a board** instead.
- **Finding servers on Android:** "Find servers on this network" may find nothing in the Android app. Add the server by its address.

# Zomello on Flathub

The files Flathub needs: the build manifest (`com.zombeatz.zomello.yml`), the desktop file and the
AppStream metainfo. Flathub builds from source without network access, so the Rust and npm
dependencies are listed ahead of time in `cargo-sources.json` and `node-sources.json`.

## Before each release

1. Tag the release in `ZomBeatz/Zomello` (`v0.7.4`) and set the same `tag:` and its `commit:` in the manifest.
2. Add the release to `<releases>` in the metainfo.
3. If `package-lock.json` or `src-tauri/Cargo.lock` changed, make the dependency lists again
   (tools from [flatpak-builder-tools](https://github.com/flatpak/flatpak-builder-tools)):

```bash
python3 flatpak-builder-tools/cargo/flatpak-cargo-generator.py ../../src-tauri/Cargo.lock -o cargo-sources.json
```

```bash
flatpak-node-generator npm ../../package-lock.json -o node-sources.json
```

4. Check, build and try it:

```bash
flatpak run --command=flatpak-builder-lint org.flatpak.Builder manifest com.zombeatz.zomello.yml
```

```bash
flatpak run org.flatpak.Builder --force-clean --user --install --install-deps-from=flathub build com.zombeatz.zomello.yml
```

```bash
flatpak run com.zombeatz.zomello
```

## Submitting

Fork `flathub/flathub` on GitHub, make a branch from `new-pr`, add the 5 files in this folder
(not this README), and open a pull request against `new-pr` titled `Add com.zombeatz.zomello`.
A reviewer checks it; once merged, Flathub makes a `com.zombeatz.zomello` repo you maintain.

## Why each permission

- `--share=network`: calendar feeds, Zomello Server, and the phone link on the same Wi-Fi.
- `--filesystem=xdg-download`: saving boards, backups and exports to Downloads.
- `--filesystem=xdg-config/autostart:create`: the "start with my computer" setting.
- `org.freedesktop.Notifications`, `org.kde.StatusNotifierWatcher`: reminders and the tray icon.
- Boards themselves stay in the app's own folder (`~/.var/app/com.zombeatz.zomello`).

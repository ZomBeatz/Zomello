//! Updating Zomello from inside the app (desktop): downloads the new version from the GitHub release, checks its
//! signature against the public key built into the app, and swaps itself in when the person says so.
//!
//! Only for copies that can replace themselves: the Windows installer, the AppImage and the Mac download. The
//! .deb and .rpm (the system's package manager owns those files), the portable Windows folder and the store
//! copies keep the note with a link. Off altogether in builds without the updater's settings
//! (tauri.updater.conf.json, added by the release workflow once the signing key exists).

use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::SystemTime;
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_updater::{Update, UpdaterExt};

/// The downloaded, checked update, waiting for "Restart to update".
#[derive(Default)]
pub struct Ready(Mutex<Option<(Update, Vec<u8>)>>);

fn configured(app: &AppHandle) -> bool {
    app.config().plugins.0.contains_key("updater")
}

/// Install the downloaded update when Zomello quits, instead of right away.
static ON_QUIT: AtomicBool = AtomicBool::new(false);

/// This copy's program file as it was at start, to notice when something else replaces it (a newer download
/// copied over it, or a package update). The AppImage's own file, not the mounted copy it runs from.
static PROGRAM: OnceLock<Option<(PathBuf, SystemTime, u64)>> = OnceLock::new();

fn program_path() -> Option<PathBuf> {
    std::env::var_os("APPIMAGE").map(PathBuf::from).or_else(|| std::env::current_exe().ok())
}

fn stamp(path: &std::path::Path) -> Option<(SystemTime, u64)> {
    let m = std::fs::metadata(path).ok()?;
    Some((m.modified().ok()?, m.len()))
}

/// Turns the updater on when this build has its settings.
pub fn init(app: &AppHandle) -> tauri::Result<()> {
    app.manage(Ready::default());
    PROGRAM.get_or_init(|| program_path().and_then(|p| stamp(&p).map(|(t, n)| (p, t, n))));
    if configured(app) {
        app.plugin(tauri_plugin_updater::Builder::new().build())?;
    }
    Ok(())
}

/// Whether this copy's own file can be replaced by the app.
fn replaceable() -> bool {
    if cfg!(debug_assertions) || crate::desktop::store_package() {
        return false;
    }
    if cfg!(target_os = "linux") {
        // Swapping the AppImage writes a new file next to it.
        return std::env::var_os("APPIMAGE")
            .map(std::path::PathBuf::from)
            .and_then(|f| f.parent().map(|d| d.to_path_buf()))
            .is_some_and(|d| {
                let probe = d.join(".zomello-update-check");
                let ok = std::fs::write(&probe, b"").is_ok();
                let _ = std::fs::remove_file(&probe);
                ok
            });
    }
    // The installer would put a second copy on the computer instead of updating the portable folder.
    !(cfg!(windows) && crate::portable::dir().is_some())
}

#[tauri::command]
pub fn can_update(app: AppHandle) -> bool {
    configured(&app) && replaceable()
}

/// Downloads the newest version and checks its signature. Says how far it is with "update-progress" (0 to 100).
/// Returns the version that's ready, or nothing when there's no newer one.
#[tauri::command]
pub async fn download_update(app: AppHandle) -> Result<Option<String>, String> {
    if !can_update(app.clone()) {
        return Err("This copy of Zomello can't update itself.".into());
    }
    let Some(update) = app.updater().map_err(|e| e.to_string())?.check().await.map_err(|e| e.to_string())? else {
        return Ok(None);
    };
    let (mut got, mut said) = (0u64, 0u64);
    let progress = app.clone();
    let bytes = update
        .download(
            move |chunk, total| {
                got += chunk as u64;
                if let Some(percent) = total.filter(|t| *t > 0).map(|t| (got * 100 / t).min(100)) {
                    if percent != said {
                        said = percent;
                        let _ = progress.emit("update-progress", percent);
                    }
                }
            },
            || {},
        )
        .await
        .map_err(|e| e.to_string())?;
    let version = update.version.clone();
    *app.state::<Ready>().0.lock().unwrap() = Some((update, bytes));
    Ok(Some(version))
}

/// Puts the downloaded version in place and restarts into it. (On Windows the installer closes and reopens Zomello.)
#[tauri::command]
pub fn apply_update(app: AppHandle) -> Result<(), String> {
    let ready = app.state::<Ready>().0.lock().unwrap().take();
    let (update, bytes) = ready.ok_or("There's no downloaded update.")?;
    if let Err(e) = update.install(&bytes) {
        // Kept, so trying again doesn't download it again.
        *app.state::<Ready>().0.lock().unwrap() = Some((update, bytes));
        return Err(e.to_string());
    }
    app.request_restart();
    Ok(())
}

/// After the download: put it in place when Zomello quits (true), or wait for "Restart to update" (false).
#[tauri::command]
pub fn install_on_quit(on: bool) {
    ON_QUIT.store(on, Ordering::Relaxed);
}

/// Zomello is quitting: put a waiting update in place, without opening Zomello again.
pub fn on_exit(app: &AppHandle) {
    if !ON_QUIT.load(Ordering::Relaxed) {
        return;
    }
    let Some(ready) = app.try_state::<Ready>() else { return };
    let Some((update, bytes)) = ready.0.lock().unwrap().take() else { return };
    if let Err(e) = update.restart_after_install(false).install(&bytes) {
        crate::logs::write("warn", &format!("Update: couldn't install it while quitting: {e}"));
    }
}

/// How this copy was installed, so the note can link to the right file: "appimage", "deb", "rpm", "nsis",
/// "msi", "mac", "portable" or "other" (a program file copied by hand). With the processor: "x86_64", "aarch64".
#[tauri::command]
pub fn install_kind() -> (String, String) {
    use tauri::utils::config::BundleType;
    let kind = if crate::desktop::store_package() {
        "store"
    } else if cfg!(windows) && crate::portable::dir().is_some() {
        "portable"
    } else {
        match tauri::utils::platform::bundle_type() {
            Some(BundleType::AppImage) => "appimage",
            Some(BundleType::Deb) => "deb",
            Some(BundleType::Rpm) => "rpm",
            Some(BundleType::Nsis) => "nsis",
            Some(BundleType::Msi) => "msi",
            Some(BundleType::App) | Some(BundleType::Dmg) => "mac",
            _ => "other",
        }
    };
    (kind.into(), std::env::consts::ARCH.into())
}

/// Something replaced this copy's program file since it started: it's still running the old version.
#[tauri::command]
pub fn program_replaced() -> bool {
    match PROGRAM.get() {
        Some(Some((path, t, n))) => stamp(path).is_some_and(|(t2, n2)| t2 != *t || n2 != *n),
        _ => false,
    }
}

/// Opens Zomello again, as the version now on disk.
#[tauri::command]
pub fn restart_app(app: AppHandle) {
    app.request_restart();
}

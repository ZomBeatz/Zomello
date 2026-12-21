//! Updating Zomello from inside the app (desktop): downloads the new version from the GitHub release, checks its
//! signature against the public key built into the app, and swaps itself in when the person says so.
//!
//! Only for copies that can replace themselves: the Windows installer, the AppImage and the Mac download. The
//! .deb and .rpm (the system's package manager owns those files), the portable Windows folder and the store
//! copies keep the note with a link. Off altogether in builds without the updater's settings
//! (tauri.updater.conf.json, added by the release workflow once the signing key exists).

use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_updater::{Update, UpdaterExt};

/// The downloaded, checked update, waiting for "Restart to update".
#[derive(Default)]
pub struct Ready(Mutex<Option<(Update, Vec<u8>)>>);

fn configured(app: &AppHandle) -> bool {
    app.config().plugins.0.contains_key("updater")
}

/// Turns the updater on when this build has its settings.
pub fn init(app: &AppHandle) -> tauri::Result<()> {
    app.manage(Ready::default());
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

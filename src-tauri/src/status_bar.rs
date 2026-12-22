//! Show or hide the status bar on iPhone and iPad (Settings > Appearance > Status bar; the page's statusBar.ts).
//! The Apple side is Objective-C in gen/apple/Sources/zomello/ZomelloStatusBar.m, found by name at run time.
//! Android does this in its own activity (MainActivity.setStatusBar); elsewhere this does nothing.

#[cfg(target_os = "ios")]
mod apple {
    use objc2::{msg_send, rc::Retained, runtime::AnyClass};
    use objc2_foundation::NSString;

    pub fn set(mode: &str) {
        if let Some(c) = AnyClass::get(c"ZomelloStatusBar") {
            let mode = NSString::from_str(mode);
            let _: () = unsafe { msg_send![c, setMode: &*mode] };
        }
    }

    pub fn info() -> Option<String> {
        let c = AnyClass::get(c"ZomelloStatusBar")?;
        let s: Option<Retained<NSString>> = unsafe { msg_send![c, info] };
        s.map(|s| s.to_string())
    }
}

/// "auto" (hidden when sideways on a phone), "show", "landscape" (hidden when sideways) or "hide". Called
/// again when the page's size changes (the phone turned), so the choice follows.
#[tauri::command]
pub fn set_status_bar(mode: String) {
    #[cfg(target_os = "ios")]
    apple::set(&mode);
    #[cfg(not(target_os = "ios"))]
    let _ = mode;
}

/// iPhone and iPad: battery and connection as JSON (ZomelloStatusBar.m), for the page's own clock where iOS never
/// shows a status bar (DuoClock.tsx). Nothing elsewhere.
#[tauri::command]
pub fn status_info() -> Option<String> {
    #[cfg(target_os = "ios")]
    return apple::info();
    #[cfg(not(target_os = "ios"))]
    None
}

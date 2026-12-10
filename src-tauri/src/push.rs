//! Notifications from a Zomello Server while Zomello is closed, on iPhone and iPad (the page's push.ts).
//!
//! The Apple side is Objective-C in gen/apple/Sources/zomello/ZomelloPush.m (asking for the token, noting which
//! notification was tapped), found by name at run time, and the NotificationService extension, which unlocks each
//! notification with the key the page made. Android does this in its own activity (Push.kt); elsewhere these do
//! nothing.

#[derive(serde::Serialize)]
pub struct PushToken {
    token: String,
    /// A test build: its tokens only work with Apple's test servers.
    sandbox: bool,
}

#[cfg(target_os = "ios")]
mod apple {
    use objc2::{msg_send, rc::Retained, runtime::AnyClass};
    use objc2_foundation::NSString;

    fn class() -> Option<&'static AnyClass> {
        AnyClass::get(c"ZomelloPush")
    }

    pub fn register() {
        if let Some(c) = class() {
            let _: () = unsafe { msg_send![c, registerForPush] };
        }
    }

    pub fn token() -> Option<String> {
        let s: Option<Retained<NSString>> = unsafe { msg_send![class()?, token] };
        s.map(|s| s.to_string())
    }

    pub fn set_key(device: &str, key: &str) {
        if let Some(c) = class() {
            let (key, device) = (NSString::from_str(key), NSString::from_str(device));
            let _: () = unsafe { msg_send![c, setKey: &*key, forDevice: &*device] };
        }
    }

    pub fn take_link() -> Option<String> {
        let s: Option<Retained<NSString>> = unsafe { msg_send![class()?, takeLink] };
        s.map(|s| s.to_string())
    }
}

/// Ask for notifications (the system asks the person the first time) and for this device's token.
#[tauri::command]
pub fn push_register() -> Result<(), String> {
    #[cfg(target_os = "ios")]
    {
        apple::register();
        Ok(())
    }
    #[cfg(not(target_os = "ios"))]
    Err("Not on this device".into())
}

/// This device's token: none while it's on its way, "" if it can't get one.
#[tauri::command]
pub fn push_token() -> Option<PushToken> {
    #[cfg(target_os = "ios")]
    return apple::token().map(|token| PushToken { token, sandbox: cfg!(debug_assertions) });
    #[cfg(not(target_os = "ios"))]
    None
}

/// The key this device's notifications from a server are locked with, for the NotificationService extension.
#[tauri::command]
pub fn push_set_key(device: String, key: String) {
    #[cfg(target_os = "ios")]
    apple::set_key(&device, &key);
    #[cfg(not(target_os = "ios"))]
    let _ = (device, key);
}

/// What a tapped notification is about ("inbox:12", "chat:board"), once.
#[tauri::command]
pub fn push_take_link() -> Option<String> {
    #[cfg(target_os = "ios")]
    return apple::take_link();
    #[cfg(not(target_os = "ios"))]
    None
}

import CryptoKit
import UserNotifications

/// Unlocks a notification from a Zomello Server. The server locks each one with a key only this device has (the
/// app keeps it in the shared app group, see ZomelloPush.m), so ZomBeatz Media's relay and Apple carry it without
/// being able to read it. Unlocked, its words replace the plain "New in Zomello" it arrives with.
class NotificationService: UNNotificationServiceExtension {
  private var done: ((UNNotificationContent) -> Void)?
  private var best: UNMutableNotificationContent?

  override func didReceive(_ request: UNNotificationRequest, withContentHandler contentHandler: @escaping (UNNotificationContent) -> Void) {
    guard let content = request.content.mutableCopy() as? UNMutableNotificationContent else {
      return contentHandler(request.content)
    }
    done = contentHandler
    best = content
    let info = request.content.userInfo
    if let device = info["d"] as? String,
       let sealed = (info["z"] as? String).flatMap({ Data(base64Encoded: $0) }),
       let keyText = UserDefaults(suiteName: "group.com.zombeatz.zomello")?.dictionary(forKey: "keys")?[device] as? String,
       let key = Data(base64Encoded: keyText),
       let box = try? AES.GCM.SealedBox(combined: sealed),
       let plain = try? AES.GCM.open(box, using: SymmetricKey(data: key)),
       let m = (try? JSONSerialization.jsonObject(with: plain)) as? [String: Any]
    {
      if let title = m["t"] as? String, !title.isEmpty { content.title = title }
      content.body = m["b"] as? String ?? ""
      if let tag = m["g"] as? String, !tag.isEmpty { content.threadIdentifier = tag }
      var user = content.userInfo
      user["z"] = nil
      user["l"] = m["l"] as? String ?? ""
      user["g"] = m["g"] as? String ?? ""
      content.userInfo = user
    }
    contentHandler(content)
    done = nil
  }

  override func serviceExtensionTimeWillExpire() {
    // Out of time: show it as it came.
    if let done, let best { done(best) }
    done = nil
  }
}

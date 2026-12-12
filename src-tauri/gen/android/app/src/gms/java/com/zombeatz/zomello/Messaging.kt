package com.zombeatz.zomello

import android.content.Context
import com.google.firebase.FirebaseApp
import com.google.firebase.messaging.FirebaseMessaging
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage

/** Firebase, for notifications while Zomello is closed (the Play and GitHub builds). The F-Droid build uses src/foss. */
object Messaging {
  fun available(c: Context): Boolean = try {
    FirebaseApp.getApps(c).isNotEmpty() || FirebaseApp.initializeApp(c) != null
  } catch (e: Exception) {
    false
  }

  /** This phone's token, or "none". */
  fun fetch(c: Context, done: (String) -> Unit) {
    try {
      FirebaseMessaging.getInstance().token.addOnCompleteListener { t -> done(if (t.isSuccessful) t.result ?: "none" else "none") }
    } catch (e: Exception) {
      done("none")
    }
  }
}

class PushService : FirebaseMessagingService() {
  override fun onNewToken(token: String) {
    // The page signs up again with it the next time Zomello opens.
    Push.saveToken(this, token)
  }

  override fun onMessageReceived(message: RemoteMessage) {
    val id = message.data["d"] ?: return
    val sealed = message.data["z"] ?: return
    val m = Push.open(this, id, sealed) ?: return
    // Zomello is in front: it shows a note itself (a test from Settings shows anyway).
    if (Push.inFront && m.optString("g") != "test") return
    Push.show(this, m)
  }
}

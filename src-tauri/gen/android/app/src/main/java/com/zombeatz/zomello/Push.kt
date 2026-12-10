package com.zombeatz.zomello

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.util.Base64
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import com.google.firebase.FirebaseApp
import com.google.firebase.messaging.FirebaseMessaging
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec
import org.json.JSONObject

/**
 * Notifications from a Zomello Server while Zomello is closed (server/src/push.rs, the app's push.ts).
 *
 * The server locks each one with a key this phone made (AES-GCM), and ZomBeatz Media's relay passes it on through
 * Firebase. Only this phone can read it: here it's unlocked and shown. A tap opens Zomello at what it's about.
 * Builds without Firebase (no google-services.json) simply never get a token.
 */
object Push {
  private const val PREFS = "zomello-push"
  private const val CHANNEL = "zomello-news"
  const val LINK = "zomelloPushLink"

  /** Zomello is on screen: it shows a note itself instead. */
  @Volatile var inFront = false

  private fun prefs(c: Context) = c.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

  /** Firebase is set up in this build. */
  fun available(c: Context): Boolean = try {
    FirebaseApp.getApps(c).isNotEmpty() || FirebaseApp.initializeApp(c) != null
  } catch (e: Exception) {
    false
  }

  /** The token, "" while it's being fetched, "none" if this build can't get one. */
  fun token(c: Context): String = prefs(c).getString("token", null) ?: ""

  fun saveToken(c: Context, token: String) {
    prefs(c).edit().putString("token", token).apply()
  }

  /** Ask Firebase for the token (kept for token()). */
  fun fetchToken(c: Context, done: (String) -> Unit) {
    if (!available(c)) {
      saveToken(c, "none")
      return done("none")
    }
    try {
      FirebaseMessaging.getInstance().token.addOnCompleteListener { t ->
        val token = if (t.isSuccessful) t.result ?: "none" else "none"
        saveToken(c, token)
        done(token)
      }
    } catch (e: Exception) {
      saveToken(c, "none")
      done("none")
    }
  }

  /** The key for a device id the page signed up with (it may be signed up on several servers). */
  fun saveKey(c: Context, id: String, key: String) {
    val keys = JSONObject(prefs(c).getString("keys", "{}") ?: "{}")
    keys.remove(id)
    keys.put(id, key)
    // Keep the newest ten.
    while (keys.length() > 10) keys.remove(keys.keys().next())
    prefs(c).edit().putString("keys", keys.toString()).apply()
  }

  /** Unlock a message: base64 of the nonce (12 bytes) and the sealed text. */
  fun open(c: Context, id: String, sealed: String): JSONObject? = try {
    val keyText = JSONObject(prefs(c).getString("keys", "{}") ?: "{}").optString(id)
    if (keyText.isEmpty()) null else {
      val key = Base64.decode(keyText, Base64.DEFAULT)
      val data = Base64.decode(sealed, Base64.DEFAULT)
      val cipher = Cipher.getInstance("AES/GCM/NoPadding")
      cipher.init(Cipher.DECRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(128, data, 0, 12))
      JSONObject(String(cipher.doFinal(data, 12, data.size - 12), Charsets.UTF_8))
    }
  } catch (e: Exception) {
    null
  }

  fun show(c: Context, m: JSONObject) {
    if (Build.VERSION.SDK_INT >= 33 &&
      ContextCompat.checkSelfPermission(c, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
    ) return
    val manager = c.getSystemService(NotificationManager::class.java)
    if (manager.getNotificationChannel(CHANNEL) == null) {
      manager.createNotificationChannel(
        NotificationChannel(CHANNEL, c.getString(R.string.push_channel), NotificationManager.IMPORTANCE_HIGH)
      )
    }
    val tag = m.optString("g").ifEmpty { "zomello" }
    val open = Intent(c, MainActivity::class.java)
      .putExtra(LINK, m.optString("l"))
      .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
    val tap = PendingIntent.getActivity(c, tag.hashCode(), open, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    val body = m.optString("b")
    val n = NotificationCompat.Builder(c, CHANNEL)
      .setSmallIcon(R.drawable.ic_stat_zomello)
      .setColor(0xFF2580C3.toInt())
      .setContentTitle(m.optString("t").ifEmpty { "Zomello" })
      .setContentText(body)
      .setStyle(NotificationCompat.BigTextStyle().bigText(body))
      .setPriority(NotificationCompat.PRIORITY_HIGH)
      .setAutoCancel(true)
      .setContentIntent(tap)
      .build()
    NotificationManagerCompat.from(c).notify(tag, 0, n)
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

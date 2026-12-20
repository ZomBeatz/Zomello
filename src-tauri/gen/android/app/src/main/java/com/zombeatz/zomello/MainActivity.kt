package com.zombeatz.zomello

import android.Manifest
import android.content.ComponentName
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.os.Build
import android.os.Bundle
import android.util.Base64
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.MimeTypeMap
import android.webkit.WebView
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import java.io.File

/** Launcher icons (activity aliases in AndroidManifest.xml) by style. */
private val ICONS = mapOf("classic" to "IconClassic", "bassdrop" to "IconBassDrop", "partycat" to "IconPartyCat")

class MainActivity : TauriActivity() {
  private var webView: WebView? = null

  // Android 17+: reaching your computer (or finding servers) on the home network needs the
  // "local network" permission. The page asks for it when you connect, not at start-up.
  private val localNetworkRequest =
    registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted -> tellPage(granted) }

  // "Save as board file": the system's Save dialog (Downloads, Drive, …) for a file the page made.
  private var pendingSave: ByteArray? = null
  private val saveRequest =
    registerForActivityResult(ActivityResultContracts.CreateDocument("application/octet-stream")) { uri ->
      val bytes = pendingSave
      pendingSave = null
      val result = when {
        uri == null || bytes == null -> "cancelled"
        else -> try {
          contentResolver.openOutputStream(uri)?.use { it.write(bytes) }
          "saved"
        } catch (e: Exception) {
          "failed"
        }
      }
      webView?.evaluateJavascript(
        "window.dispatchEvent(new CustomEvent('zomello-file-saved', { detail: '$result' }))", null
      )
    }

  // "Download" for an attached file: the system's Save dialog, then the file is copied there in the background,
  // straight from the server (or this app's own files), so it never passes through the page (any size works).
  private var pendingCopy: ((android.net.Uri) -> Boolean)? = null
  private val copyRequest =
    registerForActivityResult(ActivityResultContracts.CreateDocument("application/octet-stream")) { uri ->
      val copy = pendingCopy
      pendingCopy = null
      if (uri == null || copy == null) {
        tellSaved("cancelled")
      } else {
        Thread {
          val ok = try { copy(uri) } catch (e: Exception) { false }
          // Don't leave an empty or half-written file behind.
          if (!ok) try { android.provider.DocumentsContract.deleteDocument(contentResolver, uri) } catch (ignored: Exception) {}
          tellSaved(if (ok) "saved" else "failed")
        }.start()
      }
    }

  private fun tellSaved(result: String) {
    runOnUiThread {
      webView?.evaluateJavascript("window.dispatchEvent(new CustomEvent('zomello-file-saved', { detail: '$result' }))", null)
    }
  }

  private fun copyInto(uri: android.net.Uri, input: java.io.InputStream): Boolean =
    input.use { i -> contentResolver.openOutputStream(uri)?.use { i.copyTo(it, 64 * 1024); true } ?: false }

  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
    applyStatusBar()
    keepNotificationAction(intent)
    keepShared(intent)
    keepOpen(intent)
    keepPushLink(intent)
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    keepNotificationAction(intent)
    keepShared(intent)
    keepOpen(intent)
    keepPushLink(intent)
  }

  override fun onResume() {
    super.onResume()
    Push.inFront = true
  }

  // The status bar (Settings > Appearance > Status bar): "show", "hide", "landscape" (hidden when sideways) or
  // "auto": hidden when sideways on phones and foldables, where the room it takes at the top (on some foldables a
  // tall, mostly empty bar) leaves little for the boards. Tablets keep it. A swipe down from the top shows it.
  @Volatile private var statusBarMode = "auto"

  private fun applyStatusBar() {
    val controller = WindowCompat.getInsetsController(window, window.decorView)
    val config = resources.configuration
    val sideways = config.orientation == Configuration.ORIENTATION_LANDSCAPE
    val hide = when (statusBarMode) {
      "hide" -> true
      "show" -> false
      "landscape" -> sideways
      else -> sideways && config.smallestScreenWidthDp < 720
    }
    controller.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
    if (hide) controller.hide(WindowInsetsCompat.Type.statusBars()) else controller.show(WindowInsetsCompat.Type.statusBars())
  }

  // Turning the phone, folding or unfolding (the activity isn't restarted for these, see AndroidManifest.xml).
  override fun onConfigurationChanged(newConfig: Configuration) {
    super.onConfigurationChanged(newConfig)
    applyStatusBar()
  }

  // A notification from a server (Push.kt) was tapped: the page opens what it's about (takePushLink).
  private var pendingPushLink: String? = null

  private fun keepPushLink(intent: Intent?) {
    pendingPushLink = intent?.getStringExtra(Push.LINK)?.takeIf { it.isNotEmpty() } ?: return
    webView?.evaluateJavascript("window.dispatchEvent(new Event('zomello-push-open'))", null)
  }

  // Android 13+: notifications need permission. Asked when the page signs up for them (pushStart).
  private val notificationRequest =
    registerForActivityResult(ActivityResultContracts.RequestPermission()) { Push.fetchToken(this) {} }

  // The My Day widget was tapped: the page opens My Day (takeOpen).
  private var pendingOpen: String? = null

  private fun keepOpen(intent: Intent?) {
    pendingOpen = intent?.getStringExtra("zomelloOpen") ?: return
    webView?.evaluateJavascript("window.dispatchEvent(new Event('zomello-open'))", null)
  }

  // Text or a link shared to Zomello from another app: the page makes a task of it (takeShared).
  private var pendingShare: String? = null

  private fun keepShared(intent: Intent?) {
    if (intent?.action != Intent.ACTION_SEND || intent.type?.startsWith("text/") != true) return
    val text = intent.getStringExtra(Intent.EXTRA_TEXT) ?: return
    pendingShare = org.json.JSONObject()
      .put("text", text)
      .put("subject", intent.getStringExtra(Intent.EXTRA_SUBJECT) ?: "")
      .toString()
    webView?.evaluateJavascript("window.dispatchEvent(new Event('zomello-shared'))", null)
  }

  // A reminder's button (Done, Snooze) or the reminder itself was tapped: Zomello opened for it. The page
  // may not be loaded yet, so keep it until the page asks (takeNotificationAction), and tell it if it's there.
  private var pendingAction: String? = null

  private fun keepNotificationAction(intent: Intent?) {
    val action = intent?.getStringExtra("NotificationUserAction") ?: return
    pendingAction = org.json.JSONObject()
      .put("action", action)
      .put("notification", intent.getStringExtra("LocalNotficationObject"))
      .toString()
    webView?.evaluateJavascript("window.dispatchEvent(new Event('zomello-notification-action'))", null)
  }

  // Sign-ins (pairing with your computer, server accounts) are cookies, which the WebView writes to
  // disk only now and then. Write them whenever the app goes to the background, so they survive.
  override fun onPause() {
    super.onPause()
    Push.inFront = false
    CookieManager.getInstance().flush()
  }

  // The status bar, notch and navigation bar, in CSS pixels. Many Android WebViews report 0 for
  // env(safe-area-inset-*) even edge to edge, so the page reads these instead (styles.css --safe-*).
  @Volatile private var insetsJson = "{\"top\":0,\"right\":0,\"bottom\":0,\"left\":0}"

  override fun onWebViewCreate(webView: WebView) {
    this.webView = webView
    webView.addJavascriptInterface(LocalNetwork(), "ZomelloAndroid")
    ViewCompat.setOnApplyWindowInsetsListener(webView) { v, insets ->
      val i = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
      // Edge to edge, Android no longer makes the app smaller for the keyboard, so it covered the text box being
      // typed in (the chat's, a comment's). The page ends above the keyboard instead; then the navigation bar is
      // under the keyboard, so no room is kept for it.
      val keyboard = insets.getInsets(WindowInsetsCompat.Type.ime()).bottom
      (v.layoutParams as? ViewGroup.MarginLayoutParams)?.let { lp ->
        if (lp.bottomMargin != keyboard) {
          lp.bottomMargin = keyboard
          v.layoutParams = lp
        }
      }
      val bottom = if (keyboard > 0) 0 else i.bottom
      val d = v.resources.displayMetrics.density
      insetsJson = "{\"top\":${i.top / d},\"right\":${i.right / d},\"bottom\":${bottom / d},\"left\":${i.left / d}}"
      v.post { webView.evaluateJavascript("window.dispatchEvent(new Event('zomello-insets'))", null) }
      insets
    }
  }

  private fun localNetworkPermission(): String? =
    if (Build.VERSION.SDK_INT >= 37) "android.permission.ACCESS_LOCAL_NETWORK" else null

  private fun tellPage(granted: Boolean) {
    webView?.evaluateJavascript(
      "window.dispatchEvent(new CustomEvent('zomello-local-network', { detail: $granted }))", null
    )
  }

  /** window.ZomelloAndroid in the page: the local network permission, and saving sign-ins. */
  inner class LocalNetwork {
    /** The system bars' sizes, as JSON: {"top":24,"right":0,"bottom":48,"left":0}. */
    @JavascriptInterface
    fun insets(): String = insetsJson

    /** Show or hide the status bar: "auto", "show", "landscape" or "hide" (see applyStatusBar). */
    @JavascriptInterface
    fun setStatusBar(mode: String) {
      statusBarMode = if (mode in setOf("auto", "show", "landscape", "hide")) mode else "auto"
      runOnUiThread { applyStatusBar() }
    }

    @JavascriptInterface
    fun hasLocalNetwork(): Boolean {
      val p = localNetworkPermission() ?: return true
      return ContextCompat.checkSelfPermission(this@MainActivity, p) == PackageManager.PERMISSION_GRANTED
    }

    /** Save sign-in cookies right away (after pairing or signing in). */
    @JavascriptInterface
    fun saveSignIn() {
      CookieManager.getInstance().flush()
    }

    /** Save a file (base64) where the person picks; answers with a 'zomello-file-saved' event. */
    @JavascriptInterface
    fun saveFile(base64: String, name: String) {
      pendingSave = Base64.decode(base64, Base64.DEFAULT)
      runOnUiThread { saveRequest.launch(name) }
    }

    /**
     * Save a file from the server (or computer) this page came from, signed in with the page's own cookie.
     * Only addresses on the page's own server; answers with a 'zomello-file-saved' event.
     */
    @JavascriptInterface
    fun saveFromUrl(url: String, name: String) {
      val target = try { java.net.URL(url) } catch (e: Exception) { return tellSaved("failed") }
      runOnUiThread {
        val page = try { java.net.URL(webView?.url ?: "") } catch (e: Exception) { null }
        if (page == null || target.protocol != page.protocol || target.host != page.host || target.port != page.port) {
          tellSaved("failed")
          return@runOnUiThread
        }
        pendingCopy = { uri ->
          val conn = target.openConnection() as java.net.HttpURLConnection
          CookieManager.getInstance().getCookie(url)?.let { conn.setRequestProperty("Cookie", it) }
          conn.instanceFollowRedirects = false
          conn.connectTimeout = 15_000
          conn.readTimeout = 60_000
          conn.responseCode == 200 && copyInto(uri, conn.inputStream)
        }
        copyRequest.launch(name)
      }
    }

    /** Save one of this app's own attached files (its full path, from attachment_abs_path). Only attached files. */
    @JavascriptInterface
    fun saveFromPath(path: String, name: String) {
      val file = try { File(path).canonicalFile } catch (e: Exception) { return tellSaved("failed") }
      val root = File(applicationInfo.dataDir).canonicalFile
      if (!file.path.startsWith(root.path + File.separator) || !file.path.contains("${File.separator}attachments${File.separator}") || !file.isFile) {
        return tellSaved("failed")
      }
      runOnUiThread {
        pendingCopy = { uri -> copyInto(uri, file.inputStream()) }
        copyRequest.launch(name)
      }
    }

    /** Hand a file (base64) to another app: the share sheet (email, chat, Drive…). */
    @JavascriptInterface
    fun shareFile(base64: String, name: String) {
      val dir = File(cacheDir, "shared").apply { mkdirs() }
      val file = File(dir, name.replace(Regex("[\\\\/:*?\"<>|]"), " "))
      file.writeBytes(Base64.decode(base64, Base64.DEFAULT))
      val uri = FileProvider.getUriForFile(this@MainActivity, "$packageName.fileprovider", file)
      val send = Intent(Intent.ACTION_SEND).apply {
        type = "application/octet-stream"
        putExtra(Intent.EXTRA_STREAM, uri)
        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
      }
      runOnUiThread { startActivity(Intent.createChooser(send, name)) }
    }

    /**
     * Open a file (base64) in another app that can show it (a PDF viewer, Photos, Docs…). Android can't
     * open a file by its path, so it goes through the same file provider as Share.
     */
    @JavascriptInterface
    fun viewFile(base64: String, name: String) {
      val dir = File(cacheDir, "shared").apply { mkdirs() }
      val file = File(dir, name.replace(Regex("[\\\\/:*?\"<>|]"), " "))
      file.writeBytes(Base64.decode(base64, Base64.DEFAULT))
      val uri = FileProvider.getUriForFile(this@MainActivity, "$packageName.fileprovider", file)
      val ext = file.extension.lowercase()
      val mime = MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext) ?: "application/octet-stream"
      val view = Intent(Intent.ACTION_VIEW).apply {
        setDataAndType(uri, mime)
        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
      }
      runOnUiThread { startActivity(Intent.createChooser(view, name)) }
    }

    // The aliases live next to MainActivity (its package can differ from the installed app's id).
    private fun iconComponent(alias: String) =
      ComponentName(this@MainActivity, "${MainActivity::class.java.name.substringBeforeLast('.')}.$alias")

    /** The launcher icon: "classic", "bassdrop" or "partycat" (turns on that launcher entry, off the others). */
    @JavascriptInterface
    fun setAppIcon(style: String) {
      val on = ICONS[style] ?: return
      for (alias in ICONS.values) {
        val state = if (alias == on) PackageManager.COMPONENT_ENABLED_STATE_ENABLED else PackageManager.COMPONENT_ENABLED_STATE_DISABLED
        val component = iconComponent(alias)
        if (packageManager.getComponentEnabledSetting(component) == state) continue
        packageManager.setComponentEnabledSetting(component, state, PackageManager.DONT_KILL_APP)
      }
    }

    /** The My Day widget's content (see src/widget.ts): saved and drawn on every widget. */
    @JavascriptInterface
    fun updateWidget(json: String) {
      MyDayWidget.save(this@MainActivity, json)
    }

    /** What the widget asked to open ("myday"), once. */
    @JavascriptInterface
    fun takeOpen(): String? {
      val o = pendingOpen
      pendingOpen = null
      return o
    }

    /** Text shared to Zomello, waiting for the page, once: {"text", "subject"}. */
    @JavascriptInterface
    fun takeShared(): String? {
      val s = pendingShare
      pendingShare = null
      return s
    }

    /** Sign up for notifications while Zomello is closed: asks for permission if needed, then fetches the token. */
    @JavascriptInterface
    fun pushStart() {
      runOnUiThread {
        val p = Manifest.permission.POST_NOTIFICATIONS
        if (Build.VERSION.SDK_INT >= 33 && ContextCompat.checkSelfPermission(this@MainActivity, p) != PackageManager.PERMISSION_GRANTED) {
          notificationRequest.launch(p)
        } else {
          Push.fetchToken(this@MainActivity) {}
        }
      }
    }

    /** The token for notifications: "" while it's fetched, "none" if this build can't get one. */
    @JavascriptInterface
    fun pushToken(): String = Push.token(this@MainActivity)

    /** The key this device's notifications from a server are locked with (see Push.open). */
    @JavascriptInterface
    fun pushKey(id: String, key: String) {
      Push.saveKey(this@MainActivity, id, key)
    }

    /** What a tapped notification is about ("inbox:12", "chat:board"), once. */
    @JavascriptInterface
    fun takePushLink(): String? {
      val l = pendingPushLink
      pendingPushLink = null
      return l
    }

    /** A reminder action waiting for the page (see keepNotificationAction), once. */
    @JavascriptInterface
    fun takeNotificationAction(): String? {
      val a = pendingAction
      pendingAction = null
      return a
    }

    /** Which launcher icon is on now. */
    @JavascriptInterface
    fun appIcon(): String {
      for ((style, alias) in ICONS) {
        val s = packageManager.getComponentEnabledSetting(iconComponent(alias))
        if (s == PackageManager.COMPONENT_ENABLED_STATE_ENABLED) return style
      }
      return "classic"
    }

    @JavascriptInterface
    fun requestLocalNetwork() {
      runOnUiThread {
        val p = localNetworkPermission()
        if (p == null || hasLocalNetwork()) tellPage(true) else localNetworkRequest.launch(p)
      }
    }
  }
}

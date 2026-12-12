package com.zombeatz.zomello

import android.content.Context

/**
 * The F-Droid build has no Firebase (it isn't free software), so it can't get notifications while Zomello is
 * closed. Everything else works the same; Settings says these notifications aren't available on this phone.
 */
object Messaging {
  fun available(c: Context): Boolean = false

  fun fetch(c: Context, done: (String) -> Unit) = done("none")
}

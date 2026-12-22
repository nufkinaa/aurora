package com.auroratv.ui.focus

import android.os.Handler
import android.os.Looper
import com.auroratv.ui.view.AuroraFocusableView
import com.facebook.react.bridge.ReactContext
import com.facebook.react.bridge.UiThreadUtil

/** The one-ring rule (RingClaims) for the process's focusable views. UI thread only. */
object AuroraRingRegistry {
  private val claims = RingClaims<AuroraFocusableView>()
  private val main = Handler(Looper.getMainLooper())

  fun claim(v: AuroraFocusableView) {
    UiThreadUtil.assertOnUiThread()
    claims.claim(v)?.ringLostToClaim()
  }

  fun release(v: AuroraFocusableView) {
    if (!claims.release(v)) return
    // after this focus change has run its course: a blip leaves the focused one dark
    val ctx = v.context as? ReactContext
    main.post { relightFocused(ctx) }
  }

  private fun relightFocused(ctx: ReactContext?) {
    val root = ctx?.currentActivity?.window?.decorView ?: return
    val focused = root.findFocus() as? AuroraFocusableView
    val t = claims.relightTarget(focused) { it.isLit() } ?: return
    if (t.isAttachedToWindow && t.isFocused) t.relight()
  }
}

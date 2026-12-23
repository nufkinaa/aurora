package com.auroratv.ui.view

import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.view.Choreographer
import com.auroratv.ui.anim.AuroraClock

/**
 * Cards that have just come on the screen get their layers a few at a time, once the page is there. In the
 * frame a page appears in, twenty of them at once held it up by 50 ms on a Mi TV. UI thread.
 */
internal object RestLayers {
  private const val WAIT_MS = 320L
  private const val A_FRAME = 3
  private const val A_MOVING_FRAME = 1

  private val waiting = LinkedHashSet<AuroraFocusableView>()
  private val main = Handler(Looper.getMainLooper())
  private var from = 0L
  private var posted = false

  private val frame = Choreographer.FrameCallback {
    posted = false
    val left = from - SystemClock.uptimeMillis()
    if (left > 0) return@FrameCallback post(left)
    var n = if (AuroraClock.busy()) A_MOVING_FRAME else A_FRAME
    val it = waiting.iterator()
    while (n > 0 && it.hasNext()) {
      val v = it.next()
      it.remove()
      if (v.rest()) n--
    }
    if (waiting.isNotEmpty()) post(0)
  }
  private val later = Runnable { Choreographer.getInstance().postFrameCallback(frame) }

  fun add(v: AuroraFocusableView) {
    waiting.add(v)
    from = SystemClock.uptimeMillis() + WAIT_MS
    if (!posted) post(WAIT_MS)
  }

  fun remove(v: AuroraFocusableView) {
    waiting.remove(v)
  }

  private fun post(inMs: Long) {
    posted = true
    if (inMs > 0) main.postDelayed(later, inMs) else later.run()
  }
}

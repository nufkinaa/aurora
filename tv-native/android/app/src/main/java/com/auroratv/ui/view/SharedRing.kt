package com.auroratv.ui.view

import android.content.Context
import com.auroratv.ui.focus.RingPool
import com.facebook.react.views.view.ReactViewGroup
import java.lang.ref.WeakReference

/**
 * The focus rings of one screen. A focusable takes a ring when it is lit and gives it back when it
 * has faded out, so a screen holds the one or few rings that show, not one per card.
 */
internal object SharedRing {
  /** `shadow` is null on a scaled panel (TvCanvas.kt), where the ring draws its own. */
  class Unit(val ring: ReactViewGroup, val shadow: ShadowLayer?) {
    /** The style it was last given (AuroraFocusableView.styleRing). */
    var signature = ""
    var owner: WeakReference<AuroraFocusableView>? = null
  }

  private val pool = RingPool<Context, Unit>()

  fun acquire(context: Context, make: () -> Unit): Unit = pool.acquire(context, make)

  /** At the cap: the screen's oldest ring that is already fading out. */
  fun evictable(context: Context): Unit? = pool.evictable(context) { u -> u.owner?.get()?.isLit() == false }

  fun release(context: Context, u: Unit) = pool.release(context, u)

  fun discard(u: Unit) = pool.discard(u)
}

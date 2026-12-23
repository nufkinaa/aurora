package com.auroratv.ui.view

import android.content.Context
import com.auroratv.ui.focus.RingPool
import com.facebook.react.views.view.ReactViewGroup
import java.lang.ref.WeakReference

/**
 * The focus rings of one screen. A focusable takes a ring when it is lit and gives it back when it
 * has faded out, so a screen holds the one or few rings that show, not one per card (four views that
 * every card had to be made with, and that were in every frame's way).
 */
internal object SharedRing {
  /**
   * `shadow` is null on a scaled panel (TvCanvas.kt), where the ring draws its own. `gap`: what holds the
   * ring of a `light` element off its fill; a plain ring has none.
   */
  class Unit(val ring: ReactViewGroup, val shadow: ShadowLayer?, val gap: ReactViewGroup?) {
    val views = listOfNotNull(gap, shadow, ring) // (from below)
    /** The style it was last given (AuroraFocusableView.styleRing). */
    var signature = ""
    var owner: WeakReference<AuroraFocusableView>? = null
  }

  private val plain = RingPool<Context, Unit>()
  private val light = RingPool<Context, Unit>()
  private fun of(u: Unit) = if (u.gap != null) light else plain

  fun acquire(context: Context, isLight: Boolean, make: () -> Unit): Unit = (if (isLight) light else plain).acquire(context, make)

  /** At the cap: the screen's oldest ring that is already fading out. */
  fun evictable(context: Context, isLight: Boolean): Unit? =
    (if (isLight) light else plain).evictable(context) { u -> u.owner?.get()?.isLit() == false }

  fun release(context: Context, u: Unit) = of(u).release(context, u)

  fun discard(u: Unit) = of(u).discard(u)
}

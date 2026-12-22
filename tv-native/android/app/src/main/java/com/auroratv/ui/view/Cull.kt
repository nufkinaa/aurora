package com.auroratv.ui.view

import android.view.View
import android.view.ViewGroup
import com.facebook.react.uimanager.PixelUtil

/**
 * Leaves a sliding container's children that are wholly outside the window out of what it draws. A
 * React Native view never clips, so Android would walk every card of every mounted shelf on every
 * frame. The children stay mounted, laid out and focusable.
 *
 * The slide itself (a translation) does not redraw the container, so each step calls [moved], which
 * asks for a redraw only when the SET of hidden children has changed.
 */
internal class Cull(private val host: ViewGroup, private val vertical: Boolean) {
  private val loc = IntArray(2)
  private var origin = 0f
  private var scale = 1f
  private var extent = 0f
  private var margin = 0f
  /** The hidden set the last drawing used. */
  private var drawn = 0L
  private var ready = false

  /** Read the host's place in the window. False = cannot tell (draw everything). */
  private fun measure(): Boolean {
    val root = host.rootView ?: return false
    extent = (if (vertical) root.height else root.width).toFloat()
    if (extent <= 0f) return false
    host.getLocationInWindow(loc)
    origin = (if (vertical) loc[1] else loc[0]).toFloat()
    // the whole app may be scaled to the panel (src/canvas.tsx)
    var s = 1f
    var p = host.parent
    while (p is View) {
      s *= if (vertical) p.scaleY else p.scaleX
      p = p.parent
    }
    scale = s * (if (vertical) host.scaleY else host.scaleX)
    margin = PixelUtil.toPixelFromDIP(MARGIN_DP) * scale
    return true
  }

  private fun outside(child: View): Boolean {
    val a = origin + (if (vertical) child.top + child.translationY else child.left + child.translationX) * scale
    val b = origin + (if (vertical) child.bottom + child.translationY else child.right + child.translationX) * scale
    return b + margin < 0f || a - margin > extent
  }

  private fun signature(): Long {
    var sig = 17L
    for (i in 0 until host.childCount) sig = sig * 31L + (if (outside(host.getChildAt(i))) 1L else 2L)
    return sig
  }

  /** The host is about to draw its children: fix the hidden set. */
  fun beginDraw() {
    ready = measure()
    if (ready) drawn = signature()
  }

  /** During that drawing: is this child left out? */
  fun hidden(child: View): Boolean = ready && outside(child)

  fun moved() {
    if (measure() && signature() != drawn) host.invalidate()
  }

  private companion object {
    /** More than twice the furthest a lit card's ring, scale and shadow reach past its box. */
    const val MARGIN_DP = 96f
  }
}

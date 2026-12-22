package com.auroratv.ui.view

import android.content.Context
import android.graphics.Color
import android.view.View
import android.view.ViewTreeObserver
import android.widget.TextView
import com.facebook.react.views.view.ReactViewGroup

/**
 * "AuroraTextLayer": the billboard's words in one hardware layer. Their blurred shadows would
 * otherwise be blurred again on every frame the words are on screen.
 *
 * Only while the layer would be drawn 1:1 and opaque (every ancestor's alpha and scale is 1, asked
 * before each frame): mid-fade, or on a scaled panel, the words are drawn as they are.
 */
class AuroraTextLayerView(context: Context) : ReactViewGroup(context) {

  private val preDraw = ViewTreeObserver.OnPreDrawListener {
    sync()
    true
  }
  private var observer: ViewTreeObserver? = null

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    observer = viewTreeObserver.also { it.addOnPreDrawListener(preDraw) }
    sync()
  }

  override fun onDetachedFromWindow() {
    super.onDetachedFromWindow()
    observer?.let { if (it.isAlive) it.removeOnPreDrawListener(preDraw) }
    observer = null
    if (layerType != LAYER_TYPE_NONE) setLayerType(LAYER_TYPE_NONE, null)
  }

  /** The manager calls it after every props transaction: React Native resets the layer type there. */
  fun sync() {
    val want = isAttachedToWindow && drawnWhole()
    if (want != (layerType == LAYER_TYPE_HARDWARE)) setLayerType(if (want) LAYER_TYPE_HARDWARE else LAYER_TYPE_NONE, null)
  }

  private fun drawnWhole(): Boolean {
    if (width <= 0 || height <= 0 || visibility != VISIBLE) return false
    var v: View? = this
    while (v != null) {
      if (v.alpha != 1f || v.scaleX != 1f || v.scaleY != 1f) return false
      v = v.parent as? View
    }
    return true
  }

  /**
   * A TextView clips to its text box, widened by its OWN shadow only; React Native draws
   * `textShadow` through a span the TextView does not know of, and the cut edge shows as a faint box
   * behind the words. A transparent shadow of [SHADOW_ROOM_DP] widens the clip and draws nothing.
   */
  override fun onViewAdded(child: View) {
    super.onViewAdded(child)
    if (child is TextView) {
      val r = SHADOW_ROOM_DP * resources.displayMetrics.density
      child.setShadowLayer(r, 0f, 0f, Color.TRANSPARENT)
    }
  }

  fun resetForRecycle() {
    if (layerType != LAYER_TYPE_NONE) setLayerType(LAYER_TYPE_NONE, null)
  }

  companion object {
    /** In step with Home.tsx HERO_SHADOW_ROOM. */
    const val SHADOW_ROOM_DP = 20f
  }
}

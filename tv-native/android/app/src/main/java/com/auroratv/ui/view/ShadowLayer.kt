package com.auroratv.ui.view

import android.content.Context
import com.facebook.react.bridge.ReadableArray
import com.facebook.react.uimanager.BackgroundStyleApplicator
import com.facebook.react.uimanager.LengthPercentage
import com.facebook.react.uimanager.PixelUtil
import com.facebook.react.uimanager.style.BorderRadiusProp
import com.facebook.react.views.view.ReactViewGroup
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.max

/**
 * A box shadow in a hardware layer. React Native blurs a `boxShadow` again on EVERY frame it is on
 * screen; here it is drawn once, by React Native's own drawable on the one child, and a ring's fade
 * is the layer's alpha. No layer is held while the shadow is invisible.
 */
internal class ShadowLayer(context: Context) : ReactViewGroup(context) {
  private val inner = ReactViewGroup(context)
  private var extent = 0

  init {
    isFocusable = false
    isClickable = false
    importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
    inner.isFocusable = false
    inner.isClickable = false
    inner.importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
    outlineProvider = null
    inner.outlineProvider = null
    addView(inner)
  }

  /** `shadows`: the array RN's `boxShadow` setter receives (dp); `radius`: the element's corner radius. */
  fun set(shadows: ReadableArray, radius: LengthPercentage?) {
    BackgroundStyleApplicator.setBorderRadius(inner, BorderRadiusProp.BORDER_RADIUS, radius)
    BackgroundStyleApplicator.setBoxShadow(inner, shadows)
    extent = extentPx(shadows)
  }

  /** The element's rect in the parent's coordinates (px): the host reaches `extent` past it on every side. */
  fun place(l: Int, t: Int, r: Int, b: Int) {
    layout(l - extent, t - extent, r + extent, b + extent)
    inner.layout(extent, extent, extent + (r - l), extent + (b - t))
  }

  /** The shadow's opacity (a ring's fade value, or 1 for a permanent shadow). */
  fun show(opacity: Float) {
    seen = opacity > 0f
    syncLayer()
    setOpacityIfPossible(opacity)
  }

  private var seen = false

  /** (Without a window the processor would draw the layer.) */
  private fun syncLayer() {
    val want = if (seen && isAttachedToWindow) LAYER_TYPE_HARDWARE else LAYER_TYPE_NONE
    if (layerType != want) setLayerType(want, null)
  }

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    syncLayer()
  }

  override fun onDetachedFromWindow() {
    super.onDetachedFromWindow()
    syncLayer()
  }

  private companion object {
    /** How far the shadows can reach past the box, in px: |offset| + spread + twice the blur (it ends at 1.5). */
    fun extentPx(shadows: ReadableArray): Int {
      var dp = 0.0
      for (i in 0 until shadows.size()) {
        val m = shadows.getMap(i) ?: continue
        if (m.hasKey("inset") && m.getBoolean("inset")) continue
        val ox = if (m.hasKey("offsetX")) abs(m.getDouble("offsetX")) else 0.0
        val oy = if (m.hasKey("offsetY")) abs(m.getDouble("offsetY")) else 0.0
        val blur = if (m.hasKey("blurRadius")) m.getDouble("blurRadius") else 0.0
        val spread = if (m.hasKey("spreadDistance")) max(0.0, m.getDouble("spreadDistance")) else 0.0
        dp = max(dp, max(ox, oy) + spread + 2.0 * blur)
      }
      return ceil(PixelUtil.toPixelFromDIP(dp.toFloat()).toDouble()).toInt() + 2
    }
  }
}

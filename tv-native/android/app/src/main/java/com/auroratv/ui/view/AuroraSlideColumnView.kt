package com.auroratv.ui.view

import android.content.Context
import android.graphics.Canvas
import android.view.View
import com.auroratv.ui.UiTheme
import com.auroratv.ui.anim.AuroraClock
import com.auroratv.ui.anim.AuroraDriver
import com.auroratv.ui.anim.AuroraSpring
import com.auroratv.ui.home.ColumnLink
import com.auroratv.ui.home.HomeMath
import com.facebook.react.R
import com.facebook.react.bridge.ReadableArray
import com.facebook.react.uimanager.PixelUtil
import com.facebook.react.views.view.ReactViewGroup

/**
 * "AuroraSlideColumn": Home's sliding page (the hero block, then the shelves). Android calls
 * [requestChildFocus] while it is moving focus, so the slide starts in the same frame as the ring;
 * the billboard art follows through the [ColumnLink], and JS hears of it afterwards (`onRowFocus`).
 *
 * `targets` are Home's own measured offsets. A new `targets` prop never moves the page by itself.
 */
class AuroraSlideColumnView(context: Context) : ReactViewGroup(context) {

  private var targets = DoubleArray(0)
  private var linkKey = ""
  private var link: ColumnLink? = null

  /** translateY, dp. */
  private var value = 0.0
  private var spring: AuroraSpring? = null
  private var atTop = true
  /** The target last slid to: the same one again starts nothing. */
  private var lastTarget = 0.0

  private val driver = object : AuroraDriver {
    override fun step(frameTimeNanos: Long): Boolean {
      val d = spring ?: return true
      value = d.step(frameTimeNanos, value)
      apply()
      link?.publishOffset(value)
      if (d.finished) spring = null
      return d.finished
    }
  }

  fun setTargets(array: ReadableArray?) {
    val n = array?.size() ?: 0
    val next = DoubleArray(n)
    for (i in 0 until n) next[i] = array!!.getDouble(i)
    targets = next
  }

  fun setLink(key: String?) {
    val k = key ?: ""
    if (k == linkKey) return
    dropLink()
    linkKey = k
    if (k.isNotEmpty()) {
      link = ColumnLink.links.acquire(k).also {
        it.publishOffset(value)
        it.publishTop(atTop)
      }
    }
  }

  private fun dropLink() {
    if (linkKey.isNotEmpty()) ColumnLink.links.release(linkKey)
    link = null
    linkKey = ""
  }

  // ---- focus → slide -------------------------------------------------------------------

  /** Android is moving focus onto `focused`, somewhere under our direct child `child`. */
  override fun requestChildFocus(child: View, focused: View) {
    super.requestChildFocus(child, focused)
    val marker = markerAbove(focused)
    if (marker == HomeMath.NONE) return
    setTop(marker == HomeMath.TOP)
    slideTo(HomeMath.targetFor(targets, marker))
    emit("topRowFocus") { putInt("index", marker) }
  }

  /** The nearest marked ancestor of `v` below this view (homeLayout.ts tags them). */
  private fun markerAbove(v: View): Int {
    var cur: View? = v
    while (cur != null && cur !== this) {
      val m = HomeMath.markerOf(cur.getTag(R.id.view_tag_native_id) as? String)
      if (m != HomeMath.NONE) return m
      cur = cur.parent as? View
    }
    return HomeMath.NONE
  }

  private fun setTop(next: Boolean) {
    if (next == atTop) return
    atTop = next
    link?.publishTop(next)
  }

  /** Also the `slideTo` command. NaN = not measured yet: no slide. */
  fun slideTo(to: Double) {
    if (to.isNaN() || to == lastTarget) return
    lastTarget = to
    spring = AuroraSpring(UiTheme.slideSpring, to)
    AuroraClock.add(driver)
  }

  private fun apply() {
    translationY = PixelUtil.toPixelFromDIP(value.toFloat())
    cull.moved()
  }

  private val cull = Cull(this, vertical = true)

  override fun dispatchDraw(canvas: Canvas) {
    cull.beginDraw()
    super.dispatchDraw(canvas)
  }

  override fun drawChild(canvas: Canvas, child: View, drawingTime: Long): Boolean =
    !cull.hidden(child) && super.drawChild(canvas, child, drawingTime)

  // ---- lifecycle -----------------------------------------------------------------------

  /** Fabric is about to hand this view to another node: a fresh column rests at 0, at the top. */
  fun resetForRecycle() {
    onDropped()
    value = 0.0
    translationY = 0f
    atTop = true
    lastTarget = 0.0
    targets = DoubleArray(0)
  }

  fun onDropped() {
    spring = null
    AuroraClock.remove(driver)
    dropLink()
  }
}

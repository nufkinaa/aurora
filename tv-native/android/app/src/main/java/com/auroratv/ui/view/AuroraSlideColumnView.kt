package com.auroratv.ui.view

import android.content.Context
import android.graphics.Canvas
import android.view.View
import com.auroratv.ui.UiTheme
import com.auroratv.ui.anim.AuroraClock
import com.auroratv.ui.anim.AuroraDriver
import com.auroratv.ui.home.ColumnLink
import com.auroratv.ui.home.HomeMath
import com.auroratv.ui.row.Slide
import com.facebook.react.R
import com.facebook.react.bridge.ReadableArray
import com.facebook.react.uimanager.PixelUtil
import com.facebook.react.views.view.ReactViewGroup

/**
 * "AuroraSlideColumn": Home's sliding page (the hero block, then the shelves). Android calls
 * [requestChildFocus] while it is moving focus, so the slide starts in the same frame as the ring;
 * the billboard art follows through the [ColumnLink].
 *
 * `targets` are the page's own measured offsets, by the mark of its children.
 */
class AuroraSlideColumnView(context: Context) : ReactViewGroup(context) {

  private var targets = DoubleArray(0)
  private var linkKey = ""
  private var link: ColumnLink? = null

  /** translateY, dp. */
  private var value = 0.0
  private var slide: Slide? = null
  /** The child focus came to last, and where the page rests with it, or will. */
  private var at: View? = null
  private var aim = 0.0

  private val driver = object : AuroraDriver {
    override fun step(frameTimeNanos: Long): Boolean {
      val d = slide ?: return true
      value = d.step(frameTimeNanos, value)
      apply()
      link?.publishOffset(value)
      if (d.finished) slide = null
      return d.finished
    }
  }

  fun setTargets(array: ReadableArray?) {
    val n = array?.size() ?: 0
    val next = DoubleArray(n)
    for (i in 0 until n) next[i] = array!!.getDouble(i)
    targets = next
    fit()
  }

  fun setLink(key: String?) {
    val k = key ?: ""
    if (k == linkKey) return
    dropLink()
    linkKey = k
    if (k.isNotEmpty()) {
      link = ColumnLink.links.acquire(k).also { it.publishOffset(value) }
    }
  }

  private fun dropLink() {
    if (linkKey.isNotEmpty()) ColumnLink.links.release(linkKey)
    link = null
    linkKey = ""
  }

  // ---- focus → slide -------------------------------------------------------------------

  override fun requestChildFocus(child: View, focused: View) {
    super.requestChildFocus(child, focused)
    at = child
    fit()
  }

  /** To where the child in focus has the page: also when it was measured only now, or stands elsewhere now
   *  (Continue Watching above it came to its end). */
  private fun fit() {
    val mark = at?.takeIf { it.parent === this }?.getTag(R.id.view_tag_native_id) as? String
    val to = HomeMath.targetFor(targets, HomeMath.markerOf(mark))
    if (to.isNaN() || to == aim) return // (NaN: not measured yet)
    aim = to
    slide = Slide(UiTheme.slideSpring, to)
    AuroraClock.add(driver)
  }

  private fun apply() {
    translationY = PixelUtil.toPixelFromDIP(value.toFloat())
    cull.moved()
  }

  private val cull = Cull(this, vertical = true)

  override fun dispatchDraw(canvas: Canvas) {
    fit() // (its children may have changed places)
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
    at = null
    aim = 0.0
    targets = DoubleArray(0)
  }

  fun onDropped() {
    slide = null
    AuroraClock.remove(driver)
    dropLink()
  }
}

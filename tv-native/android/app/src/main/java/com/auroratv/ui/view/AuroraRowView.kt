package com.auroratv.ui.view

import android.content.Context
import android.graphics.Canvas
import android.view.View
import com.auroratv.ui.UiTheme
import com.auroratv.ui.anim.AuroraClock
import com.auroratv.ui.anim.AuroraDriver
import com.auroratv.ui.row.PaintOrder
import com.auroratv.ui.row.RowAim
import com.auroratv.ui.row.RowMath
import com.auroratv.ui.row.Slide
import com.facebook.react.uimanager.PixelUtil
import com.facebook.react.views.view.ReactViewGroup

/**
 * "AuroraRow": a shelf's sliding track. Its children are the card slots Row.tsx mounts, placed by
 * Yoga. Android calls [requestChildFocus] while it is moving focus, so the slide starts in the same
 * frame as the ring, however busy JS is.
 */
class AuroraRowView(context: Context) : ReactViewGroup(context) {
  val aim = RowAim()

  /** translateX, dp. */
  private var value = 0.0
  private var slide: Slide? = null
  /** Where it rests, or will, dp. */
  private var rest = 0.0
  private val driver = object : AuroraDriver {
    override fun step(frameTimeNanos: Long): Boolean {
      val d = slide ?: return true
      value = d.step(frameTimeNanos, value)
      apply()
      if (d.finished) slide = null
      return d.finished
    }
  }

  init {
    isChildrenDrawingOrderEnabled = true
  }

  override fun requestChildFocus(child: View, focused: View) {
    super.requestChildFocus(child, focused)
    slideTo(aim.focused(leftOf(child)))
  }

  private fun leftOf(slot: View) = PixelUtil.toDIPFromPixel(slot.left.toFloat()).toDouble()

  /** To where the card in focus has it: also when the shelf became shorter or longer (rowWindow.ts mounts for there). */
  fun fit() = slideTo(aim.rest())

  private fun slideTo(to: Double?) {
    if (to == null || to == rest) return
    rest = to
    slide = Slide(UiTheme.slideSpring, to)
    AuroraClock.add(driver)
  }

  private fun apply() {
    translationX = PixelUtil.toPixelFromDIP(value.toFloat())
    melt()
    cull.moved()
  }

  /** The cards that have slid past the row's start, under the menu, melt away. */
  private fun melt() {
    for (i in 0 until childCount) {
      val c = getChildAt(i)
      val a = RowMath.passed(leftOf(c) + value, aim.contentLeft, aim.step)
      if (c.alpha != a) c.alpha = a
    }
  }

  // (React Native hands the slot to something else)
  override fun onViewRemoved(child: View) {
    super.onViewRemoved(child)
    child.alpha = 1f
  }

  // ---- drawing: only the cards on screen, from left to right ----------------------------------

  private val cull = Cull(this, vertical = false)
  private val order = PaintOrder()

  override fun dispatchDraw(canvas: Canvas) {
    melt() // (a slot may stand for another card by now, the one with the focus too)
    focusedChild?.let { slideTo(aim.drawn(leftOf(it))) }
    order.begin(childCount) { getChildAt(it).left }
    cull.beginDraw()
    super.dispatchDraw(canvas)
  }

  override fun drawChild(canvas: Canvas, child: View, drawingTime: Long): Boolean =
    !cull.hidden(child) && super.drawChild(canvas, child, drawingTime)

  override fun getChildDrawingOrder(childCount: Int, drawingPosition: Int): Int = order.at(childCount, drawingPosition)

  // ---- lifecycle ------------------------------------------------------------------------------

  /** Fabric is about to hand this view to another shelf: a fresh one rests at 0. */
  fun resetForRecycle() {
    onDropped()
    value = 0.0
    rest = 0.0
    translationX = 0f
    aim.reset()
  }

  fun onDropped() {
    slide = null
    AuroraClock.remove(driver)
  }
}

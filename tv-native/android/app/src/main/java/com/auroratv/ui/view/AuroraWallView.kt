package com.auroratv.ui.view

import android.content.Context
import android.graphics.Canvas
import com.auroratv.ui.row.PaintOrder
import com.facebook.react.views.view.ReactViewGroup

/**
 * "AuroraWall": the rows of a wall of posters (Grid.tsx). They take turns as slots, so their order here is
 * not the one on the screen: they are painted from the top down, and what the card in focus throws lies
 * over the row above it and under the row below.
 */
class AuroraWallView(context: Context) : ReactViewGroup(context) {
  private val order = PaintOrder()

  init {
    isChildrenDrawingOrderEnabled = true
  }

  override fun dispatchDraw(canvas: Canvas) {
    order.begin(childCount) { getChildAt(it).top }
    super.dispatchDraw(canvas)
  }

  override fun getChildDrawingOrder(childCount: Int, drawingPosition: Int): Int = order.at(childCount, drawingPosition)
}

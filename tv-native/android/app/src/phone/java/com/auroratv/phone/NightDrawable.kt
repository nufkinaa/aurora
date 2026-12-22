package com.auroratv.phone

import android.content.res.Resources
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.ColorFilter
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.PixelFormat
import android.graphics.Rect
import android.graphics.drawable.Drawable
import com.auroratv.R

/**
 * The night behind every screen of the phone app: the window's own background, so the screens above
 * it are transparent and nobody draws it twice. It fills the window without stretching, both ways up.
 */
class NightDrawable(res: Resources) : Drawable() {
  private val night = BitmapFactory.decodeResource(res, R.drawable.phone_sky)
  private val paint = Paint(Paint.FILTER_BITMAP_FLAG)
  private val place = Matrix()

  override fun onBoundsChange(bounds: Rect) {
    val s = maxOf(bounds.width() / night.width.toFloat(), bounds.height() / night.height.toFloat())
    place.setScale(s, s)
    place.postTranslate((bounds.width() - night.width * s) / 2, 0f)
  }

  override fun draw(canvas: Canvas) = canvas.drawBitmap(night, place, paint)
  override fun setAlpha(alpha: Int) {}
  override fun setColorFilter(filter: ColorFilter?) {}
  @Deprecated("Deprecated in Java")
  override fun getOpacity() = PixelFormat.OPAQUE
}

package com.auroratv.phone

import android.content.res.Resources
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.ColorFilter
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.PixelFormat
import android.graphics.Rect
import android.graphics.RectF
import android.graphics.drawable.Drawable
import com.auroratv.R

/**
 * The night behind every screen of the phone app: the window's own background, so the screens above
 * it are transparent and nobody draws it twice. It fills the window without stretching, both ways up.
 * While there is nothing above it yet Aurora's mark stands on it, where Android's own starting screen
 * has it: a slow phone takes seconds to its first page, and those were an empty sky.
 */
class NightDrawable(private val res: Resources) : Drawable() {
  private val night = BitmapFactory.decodeResource(res, R.drawable.phone_sky)
  private val paint = Paint(Paint.FILTER_BITMAP_FLAG)
  private val place = Matrix()
  private var mark: Bitmap? = null
  private val half = res.displayMetrics.density * MARK_DP / 2

  /** Is there nothing on it? */
  var bare = false
    set(v) {
      if (field == v) return
      field = v
      if (v && mark == null) mark = BitmapFactory.decodeResource(res, R.drawable.phone_mark)
      invalidateSelf()
    }

  override fun onBoundsChange(bounds: Rect) {
    val s = maxOf(bounds.width() / night.width.toFloat(), bounds.height() / night.height.toFloat())
    place.setScale(s, s)
    place.postTranslate((bounds.width() - night.width * s) / 2, 0f)
  }

  override fun draw(canvas: Canvas) {
    canvas.drawBitmap(night, place, paint)
    if (!bare) return
    val x = bounds.exactCenterX()
    val y = bounds.exactCenterY()
    mark?.let { canvas.drawBitmap(it, null, RectF(x - half, y - half, x + half, y + half), paint) }
  }

  override fun setAlpha(alpha: Int) {}
  override fun setColorFilter(filter: ColorFilter?) {}
  @Deprecated("Deprecated in Java")
  override fun getOpacity() = PixelFormat.OPAQUE

  private companion object {
    // the size it has on the starting screen: PhoneApp.tsx puts its words under it, phone_window_sky.xml draws it too
    const val MARK_DP = 129
  }
}

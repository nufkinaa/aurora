package com.auroratv.ui.image

import android.content.Context
import android.graphics.Bitmap
import android.net.Uri
import com.facebook.common.executors.CallerThreadExecutor
import com.facebook.common.references.CloseableReference
import com.facebook.datasource.DataSource
import com.facebook.drawee.backends.pipeline.Fresco
import com.facebook.imagepipeline.datasource.BaseBitmapDataSubscriber
import com.facebook.imagepipeline.image.CloseableImage
import com.facebook.react.bridge.ReadableMap
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/** What can be read off a picture, small (the website's public/js/hero.js aim, evenEdge). */
object PictureSense {
  /**
   * A wide picture in a tall window shows a third of itself. Which third: the one with the faces (skin,
   * and detail in the upper part), not simply the middle. `seen`: the share of its width that shows.
   * Answers the middle of that part, 0 to 1 across the picture.
   */
  fun aim(px: IntArray, w: Int, h: Int, seen: Double): Double {
    val cols = DoubleArray(w)
    fun light(p: Int) = .3 * (p shr 16 and 255) + .59 * (p shr 8 and 255) + .11 * (p and 255)
    for (y in 1 until (h * .72).toInt()) for (x in 1 until w) {
      val p = px[y * w + x]
      val r = p shr 16 and 255; val g = p shr 8 and 255; val b = p and 255
      val l = light(p)
      val cb = 128 - .169 * r - .331 * g + .5 * b
      val cr = 128 + .5 * r - .419 * g - .081 * b
      val skin = l > 50 && cb > 80 && cb < 124 && cr > 136 && cr < 172
      cols[x] += (if (skin) 26.0 else 0.0) + min(40.0, abs(l - light(px[y * w + x - 1])) + abs(l - light(px[(y - 1) * w + x]))) * .35
    }
    val wide = (seen * w).roundToInt().coerceIn(4, w)
    var best = -1.0
    var at = 0
    for (x in 0..w - wide) {
      var sum = 0.0
      // (what matters stands in the middle of the window)
      for (k in 0 until wide) sum += cols[x + k] * (1 - .5 * abs((2 * k + 1.0) / wide - 1))
      sum *= 1 - .24 * abs((x + wide / 2.0) / w - .5)
      if (sum > best) { best = sum; at = x }
    }
    return (at + wide / 2.0) / w
  }

  /** Where what is drawn on a clear ground begins and ends: left, right, bottom, 0 to 1. Null: nothing is. */
  fun ink(px: IntArray, w: Int, h: Int): DoubleArray? {
    var left = w; var right = -1; var bottom = -1
    for (y in 0 until h) for (x in 0 until w) if (px[y * w + x] ushr 24 > 40) {
      left = min(left, x); right = max(right, x); bottom = y
    }
    return if (right < left) null else doubleArrayOf(left / w.toDouble(), (right + 1) / w.toDouble(), (bottom + 1) / h.toDouble())
  }

  /** Reads the picture `w` pixels wide, on a thread of Fresco's. `then` always comes, with null when there is none. */
  fun read(context: Context, uri: Uri, headers: ReadableMap?, w: Int, then: (px: IntArray, w: Int, h: Int) -> Unit, orElse: () -> Unit) {
    Fresco.getImagePipeline().fetchDecodedImage(AuroraImages.request(uri, headers, null, 0f), context).subscribe(
      object : BaseBitmapDataSubscriber() {
        override fun onNewResultImpl(bitmap: Bitmap?) {
          if (bitmap == null) return orElse()
          try {
            val h = max(1, (w.toDouble() * bitmap.height / bitmap.width).roundToInt())
            val small = Bitmap.createScaledBitmap(bitmap, w, h, true)
            val px = IntArray(w * h)
            small.getPixels(px, 0, w, 0, 0, w, h)
            if (small !== bitmap) small.recycle()
            then(px, w, h)
          } catch (_: Throwable) {
            orElse()
          }
        }

        override fun onFailureImpl(source: DataSource<CloseableReference<CloseableImage>>) = orElse()
      },
      CallerThreadExecutor.getInstance(),
    )
  }
}

package com.auroratv.ui.image

import android.content.Context
import android.graphics.Bitmap
import android.net.Uri
import com.facebook.common.references.CloseableReference
import com.facebook.datasource.DataSource
import com.facebook.drawee.backends.pipeline.Fresco
import com.facebook.imagepipeline.datasource.BaseBitmapDataSubscriber
import com.facebook.imagepipeline.image.CloseableImage
import com.facebook.react.bridge.ReadableMap
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.sqrt

/** What can be read off a picture, small. */
object PictureSense {
  const val AIM_W = 384

  /**
   * A wide picture in a tall window shows a third of itself. Which third: the one with what the picture is
   * of. Four things say where that is: what is in focus, detail, what is unlike the picture's ground, and
   * skin that has some detail in it (a wall has the colour of skin too). The middle wins unless another
   * place is clearly better. The website's public/js/aim.js, line for line; the tests hold both to the
   * same answers. `px`: the picture, [AIM_W] wide; `seen`: the share of its width that shows.
   * Answers the middle of that part, 0 to 1 across the picture.
   */
  fun aim(px: IntArray, bw: Int, bh: Int, seen: Double): Double {
    // the big one says what is in focus; everything else is read off a quarter of it
    val w = bw / 4; val h = bh / 4; val n = w * h
    if (w < 8 || h < 4) return .5
    val big = FloatArray(bw * bh); val focus = FloatArray(n)
    val r = FloatArray(n); val g = FloatArray(n); val b = FloatArray(n)
    for (y in 0 until h * 4) for (x in 0 until w * 4) {
      val i = y * bw + x; val at = (y / 4) * w + x / 4; val p = px[i]
      val pr = p shr 16 and 255; val pg = p shr 8 and 255; val pb = p and 255
      big[i] = .3f * pr + .59f * pg + .11f * pb
      r[at] += pr / 16f; g[at] += pg / 16f; b[at] += pb / 16f
    }
    for (y in 1 until h * 4 - 1) for (x in 1 until w * 4 - 1) {
      val i = y * bw + x
      focus[(y / 4) * w + x / 4] += min(60f, abs(4 * big[i] - big[i - 1] - big[i + 1] - big[i - bw] - big[i + bw]))
    }
    val light = FloatArray(n) { .3f * r[it] + .59f * g[it] + .11f * b[it] }
    val edge = FloatArray(n)
    for (y in 1 until h - 1) for (x in 1 until w - 1) {
      val i = y * w + x; val dx = light[i + 1] - light[i - 1]; val dy = light[i + w] - light[i - w]
      edge[i] = min(90f, sqrt(dx * dx + dy * dy))
    }
    val detail = soften(edge, w, h, 2)
    val sr = soften(r, w, h, 1); val sg = soften(g, w, h, 1); val sb = soften(b, w, h, 1)
    val top = ceil(h * .7).toInt() * w // (its foot lies under the words)
    fun mean(c: FloatArray): Float { var s = 0.0; for (i in 0 until top) s += c[i]; return (s / top).toFloat() }
    val mr = mean(sr); val mg = mean(sg); val mb = mean(sb)
    val other = FloatArray(n); val skin = FloatArray(n)
    for (i in 0 until n) {
      val x = sr[i] - mr; val y = sg[i] - mg; val z = sb[i] - mb
      other[i] = sqrt(x * x + y * y + z * z)
      val cb = 128 - .169f * r[i] - .331f * g[i] + .5f * b[i]
      val cr = 128 + .5f * r[i] - .419f * g[i] - .081f * b[i]
      if (light[i] > 50 && light[i] < 245 && cb > 80 && cb < 124 && cr > 136 && cr < 172) skin[i] = min(1f, detail[i] / 13)
    }
    val cols = DoubleArray(w)
    // each of them counts by where it is, not by how much there is of it; `full`: except when there is next to none
    fun add(a: FloatArray, weight: Double, full: Double = 0.0) {
      val c = DoubleArray(w)
      var sum = 0.0
      for (y in 0 until h) {
        val at = y.toDouble() / h
        val row = if (at < .05) .5 else if (at < .6) 1.0 else max(.06, 1 - (at - .6) * 3)
        for (x in 0 until w) { val v = a[y * w + x] * row; c[x] += v; sum += v }
      }
      if (sum > 0) for (x in 0 until w) cols[x] += c[x] / sum * weight * (if (full > 0) min(1.0, sum / n / full) else 1.0)
    }
    add(focus, 1.0)
    add(edge, 1.0)
    add(other, 1.0)
    add(skin, .5, .03)
    val wide = (seen * w).roundToInt().coerceIn(4, w)
    var best = 0.0
    var at = .5
    var middle = 0.0
    for (x in 0..w - wide) {
      var sum = 0.0
      // (what matters stands in the middle of the window)
      for (k in 0 until wide) { val off = (2 * k + 1.0) / wide - 1; sum += cols[x + k] * (1 - .4 * off * off) }
      val mid = (x + wide / 2.0) / w
      sum *= 1 - .5 * abs(mid - .5)
      if (abs(mid - .5) <= .5 / w + 1e-6) middle = max(middle, sum)
      if (sum > best) { best = sum; at = mid }
    }
    return if (best > middle * 1.05) at else .5
  }

  private fun soften(a: FloatArray, w: Int, h: Int, r: Int): FloatArray {
    fun pass(from: FloatArray, step: Int, len: Int, other: Int, stride: Int): FloatArray {
      val to = FloatArray(from.size)
      for (o in 0 until other) for (i in 0 until len) {
        var s = 0f
        for (k in -r..r) s += from[o * stride + (i + k).coerceIn(0, len - 1) * step]
        to[o * stride + i * step] = s / (2 * r + 1)
      }
      return to
    }
    return pass(pass(a, 1, w, h, w), w, h, w, 1)
  }

  /** By halves, so that every pixel counts: one step down from 1280 to 72 would look at one in seventeen. */
  private fun smaller(bitmap: Bitmap, w: Int, h: Int): Bitmap {
    var at = bitmap
    while (at.width >= w * 3 && at.height >= h * 3) {
      val half = Bitmap.createScaledBitmap(at, at.width / 2, at.height / 2, true)
      if (at !== bitmap && at !== half) at.recycle()
      at = half
    }
    val last = Bitmap.createScaledBitmap(at, w, h, true)
    if (at !== bitmap && at !== last) at.recycle()
    return last
  }

  /**
   * Reads the picture `w` pixels wide. One of the two answers always comes, on a thread of Fresco's: never
   * on the UI thread, where a picture that is in memory (it was drawn a moment ago) would be handed over.
   */
  fun read(context: Context, uri: Uri, headers: ReadableMap?, w: Int, then: (px: IntArray, w: Int, h: Int) -> Unit, orElse: () -> Unit) {
    val pipeline = Fresco.getImagePipeline()
    pipeline.fetchDecodedImage(AuroraImages.request(uri, headers, null, 0f), context).subscribe(
      object : BaseBitmapDataSubscriber() {
        override fun onNewResultImpl(bitmap: Bitmap?) {
          if (bitmap == null) return orElse()
          try {
            val h = max(1, (w.toDouble() * bitmap.height / bitmap.width).roundToInt())
            val small = smaller(bitmap, w, h)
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
      pipeline.config.executorSupplier.forBackgroundTasks(),
    )
  }
}

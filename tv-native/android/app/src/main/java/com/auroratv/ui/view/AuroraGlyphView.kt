package com.auroratv.ui.view

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.Path
import android.util.LruCache
import android.view.View
import androidx.core.graphics.PathParser
import com.auroratv.ui.UiTheme

/**
 * An icon in one colour (src/glyph.ts has how one is written). It is drawn once for its size, as a mask
 * every icon like it shares, whatever its colour: a page's icons are a handful of small pictures.
 */
class AuroraGlyphView(context: Context) : View(context) {
  private val paint = Paint(Paint.FILTER_BITMAP_FLAG).apply { color = Color.WHITE }
  private var mask: Bitmap? = null

  var art = ""
    set(v) {
      if (field == v) return
      field = v
      mask = null
      invalidate()
    }

  var ink = Color.WHITE
    set(v) {
      if (field == v) return
      field = v
      paint.color = v
      invalidate()
    }

  override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
    mask = null
  }

  override fun hasOverlappingRendering() = false

  override fun onDraw(canvas: Canvas) {
    val side = minOf(width, height)
    if (side <= 0 || art.isEmpty()) return
    val m = mask ?: Glyphs.mask(art, side).also { mask = it }
    canvas.drawBitmap(m, ((width - side) / 2).toFloat(), ((height - side) / 2).toFloat(), paint)
  }
}

internal object Glyphs {
  private const val BOX = 24f
  private const val LINE = 1.9f
  private const val KEPT_BYTES = 512 * 1024

  private val masks =
      object : LruCache<String, Bitmap>(KEPT_BYTES) {
        override fun sizeOf(key: String, value: Bitmap) = value.byteCount
      }

  /** UI thread. */
  fun mask(art: String, side: Int): Bitmap {
    val key = "$side$art"
    return masks.get(key) ?: draw(art, side).also { masks.put(key, it) }
  }

  private fun draw(art: String, side: Int): Bitmap {
    val out = Bitmap.createBitmap(side, side, Bitmap.Config.ALPHA_8)
    val canvas = Canvas(out)
    val paint = Paint(Paint.ANTI_ALIAS_FLAG)
    val scale = side / BOX
    canvas.scale(scale, scale)
    for (part in art.split('|')) {
      if (part.length < 2) continue
      val says = part.substring(1)
      when (part[0]) {
        'l' -> {
          paint.style = Paint.Style.STROKE
          paint.strokeWidth = LINE
          paint.strokeCap = Paint.Cap.ROUND
          paint.strokeJoin = Paint.Join.ROUND
          canvas.drawPath(pathOf(says), paint)
        }
        'f', 'e' -> {
          paint.style = Paint.Style.FILL
          val path = pathOf(says)
          path.fillType = if (part[0] == 'e') Path.FillType.EVEN_ODD else Path.FillType.WINDING
          canvas.drawPath(path, paint)
        }
        't' -> {
          val (x, y, size, weight, words) = says.split(' ', limit = 5)
          paint.style = Paint.Style.FILL
          paint.typeface = UiTheme.face(weight.toInt())
          paint.textSize = size.toFloat()
          paint.textAlign = Paint.Align.CENTER
          canvas.drawText(words, x.toFloat(), y.toFloat(), paint)
        }
        'm' -> {
          val (a, b, c, d, e) = says.split(' ', limit = 5)
          val (tx, ty) = e.split(' ')
          canvas.concat(Matrix().apply { setValues(floatArrayOf(a.toFloat(), c.toFloat(), tx.toFloat(), b.toFloat(), d.toFloat(), ty.toFloat(), 0f, 0f, 1f)) })
        }
      }
    }
    return out
  }

  private fun pathOf(d: String): Path =
      try {
        PathParser.createPathFromPathData(d)
      } catch (_: RuntimeException) {
        Path()
      }
}

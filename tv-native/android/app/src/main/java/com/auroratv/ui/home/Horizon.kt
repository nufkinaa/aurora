package com.auroratv.ui.home

import android.graphics.Bitmap
import android.graphics.BitmapShader
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.LinearGradient
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RadialGradient
import android.graphics.Region
import android.graphics.Shader
import android.os.Build
import kotlin.math.roundToInt

/**
 * The horizon: the edge of a planet where a title's picture ends, lit as far as you are through it,
 * a small sun where you stopped (the website's public/js/horizon.js). The colours belong to the whole
 * track, so the same place always has the same colour. The light in the air is baked
 * (aurora_horizon_air.png, tools/gen_night.py) and shown up to the sun; the edge itself is drawn. The light
 * may move for as long as a film runs: drawing it makes no objects.
 */
class Horizon {
  /**
   * The planet itself, a circle, which the edge over a page's width is the top of (to a tenth of a pixel). The
   * graphics chip cuts by a circle for nothing; any other curve is drawn by the processor, for each thing that
   * is cut and in every frame.
   */
  private val planet = Path()
  private val edge = Path()
  private val airAt = Matrix()
  private var air: Bitmap? = null
  // the light in the air as a net of narrow strips, each as strong as the light is there
  private val net = FloatArray(4 * (STRIPS + 1))
  private val tints = IntArray(2 * (STRIPS + 1))
  private var airTop = 0f
  private var w = 0f
  private var h = 0f
  private var bend = 0f
  private var dp = 1f

  private val airPaint = Paint(Paint.FILTER_BITMAP_FLAG or Paint.DITHER_FLAG).apply { alpha = 34 }
  private val litPaint = Paint(Paint.FILTER_BITMAP_FLAG or Paint.DITHER_FLAG)
  private val linePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE }
  private val restPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE; color = 0x42E2DEFF }
  private val sunPaint = Paint(Paint.DITHER_FLAG)

  fun layout(w: Float, h: Float, bend: Float, density: Float, bitmap: Bitmap?, track: IntArray, stops: FloatArray) {
    if (w == this.w && h == this.h && bend == this.bend && air != null) return
    this.w = w
    this.h = h
    this.bend = bend
    dp = density
    edge.rewind()
    edge.moveTo(0f, h)
    edge.quadTo(w / 2, h - 2 * bend, w, h)
    planet.rewind()
    if (bend > 0f) {
      val r = (w * w / 4 + bend * bend) / (2 * bend)
      planet.addOval(w / 2 - r, h - bend, w / 2 + r, h - bend + 2 * r, Path.Direction.CW)
    }
    linePaint.shader = LinearGradient(0f, 0f, w, 0f, track, stops, Shader.TileMode.CLAMP)
    if (bitmap != null) {
      // baked for a 25 dp bend; the picture is stretched with it
      val tall = bitmap.height * (bend / BAKED_BEND)
      airTop = h - tall
      airAt.setScale(w / bitmap.width, tall / bitmap.height)
      airAt.postTranslate(0f, airTop)
      airPaint.shader = BitmapShader(bitmap, Shader.TileMode.CLAMP, Shader.TileMode.CLAMP).also { it.setLocalMatrix(airAt) }
      for (i in 0..STRIPS) {
        val below = i + STRIPS + 1
        net[2 * i] = w * i / STRIPS
        net[2 * i + 1] = airTop
        net[2 * below] = net[2 * i]
        net[2 * below + 1] = h
      }
      air = bitmap
    }
    val r = SUN * dp
    sunPaint.shader = RadialGradient(
      0f, 0f, r,
      intArrayOf(Color.WHITE, Color.WHITE, 0x80E8F0FF.toInt(), 0x2EAAC4FF, 0x00AAC4FF),
      floatArrayOf(0f, .055f, .12f, .36f, 1f), Shader.TileMode.CLAMP,
    )
  }

  /** What is drawn from now on ends at the edge. */
  fun cut(canvas: Canvas) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) canvas.clipOutPath(planet)
    else @Suppress("DEPRECATION") canvas.clipPath(planet, Region.Op.DIFFERENCE)
  }

  /** The end of the light, with the sun, lies this far to each side of its place, between these heights. */
  val reach get() = maxOf(SOFT * bend, SUN * dp) + w / STRIPS
  val top get() = airTop
  val foot get() = h + SUN * dp

  /** `p`: how far through, 0 to 1. `power`: the light's strength. `sun`: the sun's, 0 = none. */
  fun draw(canvas: Canvas, p: Float, power: Float, sun: Float) {
    light(canvas, p, power)
    sun(canvas, p, sun)
  }

  fun light(canvas: Canvas, p: Float, power: Float) {
    if (w <= 0f) return
    val x = p * w
    air?.let { a ->
      canvas.drawRect(0f, airTop, w, h, airPaint)
      if (p > 0f && power > 0f) {
        val soft = SOFT * bend
        for (i in 0..STRIPS) {
          val k = if (p < 1f) ((x + soft - net[2 * i]) / (2 * soft)).coerceIn(0f, 1f) else 1f
          val tint = ((k * power * 255).roundToInt() shl 24) or 0xFFFFFF
          tints[i] = tint
          tints[i + STRIPS + 1] = tint
        }
        canvas.save()
        canvas.clipRect(0f, airTop, minOf(w, x + soft + w / STRIPS), h)
        canvas.drawBitmapMesh(a, STRIPS, 1, net, 0, tints, 0, litPaint)
        canvas.restore()
      }
    }
    canvas.drawPath(edge, restPaint.apply { strokeWidth = 1.4f * dp })
    if (p > 0f && power > 0f) {
      canvas.save()
      canvas.clipRect(0f, 0f, x, h + dp * 2)
      linePaint.strokeWidth = 2.4f * dp
      linePaint.alpha = (power * 255).toInt()
      canvas.drawPath(edge, linePaint)
      canvas.restore()
    }
  }

  fun sun(canvas: Canvas, p: Float, sun: Float) {
    if (w <= 0f || sun <= 0f) return
    val k = 2 * p - 1
    sunPaint.alpha = (sun * 255).toInt()
    canvas.save()
    canvas.translate(p * w, h - bend + bend * k * k)
    canvas.drawCircle(0f, 0f, SUN * dp, sunPaint)
    canvas.restore()
  }

  companion object {
    private const val BAKED_BEND = 25f
    private const val SUN = 34f
    private const val STRIPS = 192
    private const val SOFT = 2.1f // the light ends round the sun, over so many bends each way
  }
}

package com.auroratv.ui.view

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.PorterDuff
import android.graphics.PorterDuffColorFilter
import android.graphics.RectF
import android.graphics.Shader
import android.view.ViewGroup
import com.auroratv.R
import com.auroratv.ui.UiTheme
import com.auroratv.ui.anim.AuroraClock
import com.auroratv.ui.anim.AuroraDriver
import com.auroratv.ui.anim.AuroraTiming
import com.auroratv.ui.anim.alpha8
import com.auroratv.ui.anim.mix
import com.auroratv.ui.image.AuroraBitmaps
import com.auroratv.ui.rail.RailLink
import com.auroratv.ui.rail.RailMath
import com.facebook.react.uimanager.PixelUtil
import com.facebook.react.views.view.ReactViewGroup

/**
 * "AuroraRailPanel": the nav rail's drawing and its slide, under its React children. NavRail.tsx
 * mounts it twice and keeps the key logic.
 *
 * `strip`: the collapsed rail, always mounted. It draws a scrim and owns the slide, driven by `open`
 * and `closing`; it fades out as the panel comes in.
 *
 * `panel`: the open rail, made while the remote rests. It follows the strip's slide through the
 * [RailLink] and draws the body, two drifting glows, and a feather at its right edge. Shut, it waits
 * beyond the left edge, already drawn, and nothing in it can take the focus; `open` lets the focus in
 * and gives it to the row number `first`.
 */
class AuroraRailPanelView(context: Context) : ReactViewGroup(context), RailLink.Listener {

  var part = PART_STRIP
  var linkProp = ""
  var open = false
  var closing = false
  var lite = false
  /** panel: the row that has the focus as it opens. */
  var first = -1

  private var linkKey = ""
  private var link: RailLink? = null

  // ---- the slide (strip: owner; panel: follower) -------------------------------------------
  private var slide = 0.0
  private var phase = SHUT
  private var timing: AuroraTiming? = null
  private val slideDriver = object : AuroraDriver {
    override fun step(frameTimeNanos: Long): Boolean {
      val d = timing ?: return true
      slide = d.step(frameTimeNanos, slide)
      applySlide()
      link?.publish(slide)
      if (d.finished) {
        timing = null
        if (phase == CLOSING) emit("topSlideEnd") { putBoolean("open", false) }
      }
      return d.finished
    }
  }

  // ---- the glows' drift (panel) --------------------------------------------------------------------
  private class Loop(val frames: DoubleArray) {
    var value = 0.0
    var timing: AuroraTiming? = null
    private var rising = true

    /** On from where it stands. */
    fun go() {
      timing = AuroraTiming(frames, if (rising) 1.0 else 0.0)
    }

    /** 0 → 1 → 0, for ever. */
    fun step(frameTimeNanos: Long) {
      val d = timing ?: return
      value = d.step(frameTimeNanos, value)
      if (d.finished) {
        rising = !rising
        go()
      }
    }
  }

  private var huesStarted = false
  private var loopA: Loop? = null
  private var loopB: Loop? = null
  private val hueDriver = object : AuroraDriver {
    override fun step(frameTimeNanos: Long): Boolean {
      val a = loopA ?: return true
      val b = loopB ?: return true
      a.step(frameTimeNanos)
      b.step(frameTimeNanos)
      invalidate()
      return false
    }
  }

  // ---- drawing -----------------------------------------------------------------------------
  private val rect = RectF()
  private val fillPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }
  private val gradientPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }
  private val edgePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }
  private val rowPaint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)
  private val glowPaintA = glowPaint(UiTheme.railHueA)
  private val glowPaintB = glowPaint(UiTheme.railHueB)
  private fun glowPaint(tint: Int) = Paint(Paint.FILTER_BITMAP_FLAG or Paint.DITHER_FLAG).apply {
    colorFilter = PorterDuffColorFilter(tint, PorterDuff.Mode.SRC_IN)
  }
  private var row: Bitmap? = null
  private var rowW = 0
  private var bodyShaderW = 0
  private var bodyShaderH = 0
  private var edgeShaderW = 0

  // ---- props ---------------------------------------------------------------------------------------

  fun applyProps() {
    if (linkProp != linkKey) {
      dropLink()
      linkKey = linkProp
      if (linkKey.isNotEmpty()) {
        val l = RailLink.links.acquire(linkKey)
        link = l
        if (part == PART_PANEL) {
          l.add(this)
          slide = l.slide
        } else {
          l.publish(slide)
        }
      }
    }
    if (part == PART_STRIP) applyOpen() else applyPanel()
    applySlide()
  }

  private var letsIn = true

  private fun applyPanel() {
    if (open) startHues() else stopHues()
    val opens = open && !closing
    if (opens == letsIn) return
    letsIn = opens
    descendantFocusability = if (opens) FOCUS_BEFORE_DESCENDANTS else FOCUS_BLOCK_DESCENDANTS
    importantForAccessibility = if (opens) IMPORTANT_FOR_ACCESSIBILITY_AUTO else IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
    if (opens) row(this, first, IntArray(1))?.takeFocus()
    // (gone without giving the focus back: Android finds the page a new one)
    else if (hasFocus()) clearFocus()
  }

  /** The focusable number `n` under `v`, in the order they are read. */
  private fun row(v: ViewGroup, n: Int, seen: IntArray): AuroraFocusableView? {
    for (i in 0 until v.childCount) {
      val c = v.getChildAt(i)
      if (c is AuroraFocusableView) {
        if (seen[0]++ == n) return c
      } else if (c is ViewGroup) row(c, n, seen)?.let { return it }
    }
    return null
  }

  private fun applyOpen() {
    when {
      !open -> {
        // shut at once (or the commit after a finished close)
        phase = SHUT
        if (timing != null || slide != 0.0) {
          timing = null
          AuroraClock.remove(slideDriver)
          slide = 0.0
          link?.publish(slide)
        }
      }
      closing -> if (phase != CLOSING) {
        phase = CLOSING
        animateTo(0.0)
      }
      else -> if (phase != OPEN) {
        phase = OPEN
        animateTo(1.0)
      }
    }
  }

  private fun animateTo(to: Double) {
    timing = AuroraTiming(UiTheme.slideFrames, to)
    AuroraClock.add(slideDriver)
  }

  private fun startHues() {
    if (huesStarted) return
    huesStarted = true
    if (lite) return
    loopA = Loop(HUE_A_FRAMES)
    loopB = Loop(HUE_B_FRAMES)
    moveHues(windowVisibility == VISIBLE)
  }

  /** The glows move while the window is seen: not behind the screensaver, nor with another app on the
   *  screen (the menu left open would wake the UI thread at every frame, for hours). */
  private fun moveHues(seen: Boolean) {
    if (!huesStarted) return // (shut)
    val a = loopA ?: return
    val b = loopB ?: return
    if (!seen) return AuroraClock.remove(hueDriver)
    a.go()
    b.go()
    AuroraClock.add(hueDriver)
  }

  private fun stopHues() {
    if (!huesStarted) return
    huesStarted = false
    AuroraClock.remove(hueDriver)
  }

  override fun onWindowVisibilityChanged(visibility: Int) {
    super.onWindowVisibilityChanged(visibility)
    moveHues(visibility == VISIBLE)
  }

  private fun dropLink() {
    link?.remove(this)
    if (linkKey.isNotEmpty()) RailLink.links.release(linkKey)
    link = null
    linkKey = ""
  }

  override fun onRailSlide(slide: Double) {
    this.slide = slide
    applySlide()
  }

  private fun applySlide() {
    if (part == PART_STRIP) {
      val a = mix(slide, 1.0, 0.0).toFloat()
      if (alpha != a) alpha = a
    } else {
      translationX = PixelUtil.toPixelFromDIP(mix(slide, -(UiTheme.railOpen + UiTheme.railFeather), 0.0).toFloat())
      invalidate()
    }
  }

  // ---- drawing — under the React children ----------------------------------------------------------

  override fun dispatchDraw(canvas: Canvas) {
    val w = width
    val h = height
    if (w > 0 && h > 0) {
      if (part == PART_STRIP) drawStrip(canvas, w, h) else drawPanel(canvas, w, h)
    }
    super.dispatchDraw(canvas)
  }

  private fun drawStrip(canvas: Canvas, w: Int, h: Int) {
    val c = UiTheme.railScrim
    val bmp = gradientRow(w, intArrayOf(UiTheme.fade(c, 0.9), UiTheme.fade(c, 0.0)), floatArrayOf(0f, 1f)) ?: return
    rect.set(0f, 0f, w.toFloat(), h.toFloat())
    canvas.drawBitmap(bmp, null, rect, rowPaint)
  }

  private fun drawPanel(canvas: Canvas, w: Int, h: Int) {
    val density = PixelUtil.toPixelFromDIP(1f).toDouble()
    val body = UiTheme.railBody
    val bodyW = minOf(w, RailMath.px(UiTheme.railOpen, density))
    val hf = h.toFloat()

    // the body twice: opaque, then again at `slide` with the glows inside it
    if (bodyShaderW != bodyW || bodyShaderH != h) {
      bodyShaderW = bodyW
      bodyShaderH = h
      val line = RailMath.gradientLine(165.0, bodyW.toFloat(), hf)
      gradientPaint.shader =
        LinearGradient(
          line[0], line[1], line[2], line[3],
          intArrayOf(UiTheme.fade(UiTheme.railHueA, 0.2), UiTheme.fade(body, 0.0), UiTheme.fade(UiTheme.railHueB, 0.12)),
          floatArrayOf(0f, 0.46f, 1f), Shader.TileMode.CLAMP,
        )
    }
    val save = canvas.save()
    canvas.clipRect(0f, 0f, bodyW.toFloat(), hf)
    fillPaint.color = body
    canvas.drawRect(0f, 0f, bodyW.toFloat(), hf, fillPaint)
    gradientPaint.alpha = 255
    canvas.drawRect(0f, 0f, bodyW.toFloat(), hf, gradientPaint)

    val over = alpha8(slide)
    if (over > 0) {
      fillPaint.alpha = over
      canvas.drawRect(0f, 0f, bodyW.toFloat(), hf, fillPaint)
      gradientPaint.alpha = over
      canvas.drawRect(0f, 0f, bodyW.toFloat(), hf, gradientPaint)
      drawHues(canvas, bodyW, h, density, over)
    }
    canvas.restoreToCount(save)

    val featherW = w - bodyW
    if (featherW > 0) {
      val bmp = gradientRow(
        featherW,
        intArrayOf(UiTheme.fade(body, 1.0), UiTheme.fade(body, 0.55), UiTheme.fade(body, 0.0)), floatArrayOf(0f, 0.45f, 1f),
      ) ?: return
      rect.set(bodyW.toFloat(), 0f, w.toFloat(), hf)
      canvas.drawBitmap(bmp, null, rect, rowPaint)
    }
  }

  /** The two glows, then a ramp over the body's right half so they never reach the page. */
  private fun drawHues(canvas: Canvas, bodyW: Int, h: Int, density: Double, over: Int) {
    AuroraBitmaps.raw(context, R.drawable.aurora_glow)?.let { glow ->
      val a = loopA?.value ?: 0.0
      val b = loopB?.value ?: 0.0
      rect.box(density, left = -170.0, top = -150.0, size = 440.0)
      drawGlow(canvas, glow, glowPaintA, mix(a, 0.26, 0.46), mix(a, -14.0, 26.0), mix(b, -10.0, 34.0), mix(a, 1.0, 1.14))
      rect.box(density, left = -150.0, top = h / density + 190.0 - 460.0, size = 460.0)
      drawGlow(canvas, glow, glowPaintB, mix(b, 0.18, 0.36), mix(b, 22.0, -18.0), mix(a, 16.0, -30.0), mix(b, 1.08, 0.96))
    }
    val edgeLeft = RailMath.px(UiTheme.railOpen / 2, density)
    val edgeW = bodyW - edgeLeft
    if (edgeW > 0) {
      if (edgeShaderW != edgeW) {
        edgeShaderW = edgeW
        val body = UiTheme.railBody
        edgePaint.shader = LinearGradient(0f, 0f, edgeW.toFloat(), 0f, UiTheme.fade(body, 0.0), body, Shader.TileMode.CLAMP)
      }
      edgePaint.alpha = over
      val save = canvas.save()
      canvas.translate(edgeLeft.toFloat(), 0f)
      canvas.drawRect(0f, 0f, edgeW.toFloat(), h.toFloat(), edgePaint)
      canvas.restoreToCount(save)
    }
  }

  /** A glow's box, in dp, on the pixel grid. */
  private fun RectF.box(density: Double, left: Double, top: Double, size: Double) = set(
    RailMath.px(left, density).toFloat(), RailMath.px(top, density).toFloat(),
    RailMath.px(left + size, density).toFloat(), RailMath.px(top + size, density).toFloat(),
  )

  /** The glow in [rect], moved by `tx`, `ty` (dp) and scaled about its centre. */
  private fun drawGlow(canvas: Canvas, glow: Bitmap, paint: Paint, opacity: Double, tx: Double, ty: Double, scale: Double) {
    val alpha = alpha8(slide, alpha8(opacity))
    if (alpha <= 0) return
    paint.alpha = alpha
    val save = canvas.save()
    canvas.translate(PixelUtil.toPixelFromDIP(tx.toFloat()), PixelUtil.toPixelFromDIP(ty.toFloat()))
    canvas.scale(scale.toFloat(), scale.toFloat(), rect.centerX(), rect.centerY())
    canvas.drawBitmap(glow, null, rect, paint)
    canvas.restoreToCount(save)
  }

  /** One row of a horizontal gradient, to be stretched down the view. */
  private fun gradientRow(w: Int, colors: IntArray, stops: FloatArray): Bitmap? {
    row?.let { if (rowW == w && !it.isRecycled) return it }
    return try {
      val bmp = Bitmap.createBitmap(w, 1, Bitmap.Config.ARGB_8888)
      val p = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.FILL
        shader = LinearGradient(0f, 0f, w.toFloat(), 0f, colors, stops, Shader.TileMode.CLAMP)
      }
      Canvas(bmp).drawRect(0f, 0f, w.toFloat(), 1f, p)
      row = bmp
      rowW = w
      bmp
    } catch (_: Throwable) {
      null
    }
  }

  // ---- lifecycle -----------------------------------------------------------------------------------

  /** Fabric view recycling: nothing of the old node may survive. */
  fun resetForRecycle() {
    release()
    part = PART_STRIP; linkProp = ""; open = false; closing = false; lite = false; first = -1; letsIn = true
    slide = 0.0
    phase = SHUT
    huesStarted = false
    alpha = 1f
    translationX = 0f
    row = null
    rowW = 0
    bodyShaderW = 0
    bodyShaderH = 0
    edgeShaderW = 0
  }

  fun onDropped() = release()

  private fun release() {
    timing = null
    AuroraClock.remove(slideDriver)
    loopA = null
    loopB = null
    AuroraClock.remove(hueDriver)
    // a strip that goes away takes its panel's slide with it (the rail is gone)
    if (part == PART_STRIP && slide != 0.0) {
      slide = 0.0
      link?.publish(0.0)
    }
    dropLink()
  }

  companion object {
    const val PART_STRIP = "strip"
    const val PART_PANEL = "panel"

    private val HUE_A_FRAMES by lazy { AuroraTiming.sample(8000.0, RailMath::sinInOut) }
    private val HUE_B_FRAMES by lazy { AuroraTiming.sample(10500.0, RailMath::sinInOut) }

    private const val SHUT = 0
    private const val OPEN = 1
    private const val CLOSING = 2
  }
}

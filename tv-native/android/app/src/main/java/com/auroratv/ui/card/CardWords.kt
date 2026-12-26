package com.auroratv.ui.card

import android.graphics.Canvas
import android.graphics.LinearGradient
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RadialGradient
import android.graphics.RectF
import android.graphics.RenderNode
import android.graphics.Shader
import android.os.Build
import android.text.Layout
import android.text.StaticLayout
import android.text.TextDirectionHeuristics
import android.text.TextPaint
import android.text.TextUtils
import androidx.annotation.RequiresApi
import com.auroratv.ui.UiTheme
import com.facebook.react.uimanager.PixelUtil

/**
 * What a card shows over its picture. `pct`: 0 to 100, -1 = no bar. `tile`: the words of a card without a picture.
 * `going`: what somebody is in the middle of: a point of light where they are, and its name may take two lines.
 * `mine`: a word over the name, for the episode they are at. `here`: its file is on the server, a play mark says so,
 * before an episode's last line, and in the corner of a poster.
 */
data class CardContent(val title: String = "", val sub: String = "", val pct: Int = -1, val tile: String = "", val going: Boolean = false, val mine: String = "", val here: Boolean = false) {
  /** Something lies on the picture's foot. */
  val foot get() = title.isNotEmpty() || sub.isNotEmpty() || pct >= 0 || tile.isNotEmpty() || mine.isNotEmpty()
  val any get() = foot || here
}

/**
 * Draws a card's words and its bar. Recorded once per content into a RenderNode every card that
 * shows the same draws, so a moving shelf replays pictures and never lays out text. UI thread only.
 */
object CardWords {
  private val title by lazy { paint(700, UiTheme.ink) }
  // on a poster: narrower, so a name's longest word stands whole
  private val name by lazy { paint(700, UiTheme.ink) }
  private val sub by lazy { paint(600, UiTheme.inkDim) }
  private val tile by lazy { paint(700, UiTheme.inkDim) }
  private val mine by lazy { paint(700, UiTheme.ink) }
  private val mark = Paint(Paint.ANTI_ALIAS_FLAG)
  private val track = Paint(Paint.ANTI_ALIAS_FLAG)
  private val light = Paint(Paint.ANTI_ALIAS_FLAG)
  private val point = Paint(Paint.ANTI_ALIAS_FLAG)
  private val box = RectF()

  private fun dp(v: Float) = PixelUtil.toPixelFromDIP(v)

  private fun paint(weight: Int, ink: Int) = TextPaint(Paint.ANTI_ALIAS_FLAG or Paint.SUBPIXEL_TEXT_FLAG).apply {
    color = ink
    typeface = UiTheme.face(weight)
  }

  /** The letters' sizes, as large as the TV's text size says now: it may change while Aurora runs. */
  private fun size() {
    title.textSize = PixelUtil.toPixelFromSP(16f)
    name.textSize = PixelUtil.toPixelFromSP(15f)
    sub.textSize = PixelUtil.toPixelFromSP(14f)
    tile.textSize = PixelUtil.toPixelFromSP(14f)
    mine.textSize = PixelUtil.toPixelFromSP(14f)
    mine.setShadowLayer(dp(5f), 0f, 0f, 0xCC07070D.toInt()) // (it lies highest, where a pale picture is hardly shaded)
  }

  private fun lay(text: String, paint: TextPaint, width: Int, lines: Int, centre: Boolean): StaticLayout {
    // every title starts at the left like the rest of the screen, a Hebrew one too
    val rtl = TextDirectionHeuristics.FIRSTSTRONG_LTR.isRtl(text, 0, text.length)
    val align = if (centre) Layout.Alignment.ALIGN_CENTER else if (rtl) Layout.Alignment.ALIGN_OPPOSITE else Layout.Alignment.ALIGN_NORMAL
    return StaticLayout.Builder.obtain(text, 0, text.length, paint, width)
      .setAlignment(align)
      .setTextDirection(TextDirectionHeuristics.FIRSTSTRONG_LTR)
      .setIncludePad(false)
      .setMaxLines(lines)
      .setEllipsize(TextUtils.TruncateAt.END)
      .build()
  }

  private fun pad(poster: Boolean) = dp(if (poster) 9f else 11f)

  /** Its name stands on two lines of a landscape card. */
  fun isTall(c: CardContent, w: Int): Boolean {
    if (!c.going) return false
    size()
    return title.measureText(c.title) > w - 2 * pad(false)
  }

  fun draw(canvas: Canvas, c: CardContent, w: Int, h: Int) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q || !canvas.isHardwareAccelerated) return paintTo(canvas, c, w, h)
    val key = "$w|$h|${PixelUtil.getDisplayMetricDensity()}|${PixelUtil.toPixelFromSP(1f)}|$c"
    // (a cached node comes back EMPTY when no parent drew it for a while: recorded again)
    val node = Nodes.map[key]?.takeIf { it.hasDisplayList() } ?: Nodes.record(key, w, h) { paintTo(it, c, w, h) }
    canvas.drawRenderNode(node)
  }

  private fun paintTo(canvas: Canvas, c: CardContent, w: Int, h: Int) {
    val poster = h > w
    val pad = pad(poster)
    val room = (w - 2 * pad).toInt()
    if (room <= 0) return
    size()
    var foot = h - dp(10f)
    if (c.pct >= 0) {
      box.set(pad, foot - dp(4f), w - pad, foot)
      bar(canvas, c.pct / 100f)
      if (c.going) light(canvas, box.left + box.width() * c.pct / 100f, box.centerY())
      foot = box.top - dp(8f)
    }
    if (c.here && poster) corner(canvas)
    val before = c.here && !poster
    val side = if (before) sub.textSize * 0.8f else 0f
    if (before) plays(canvas, pad, foot - sub.fontSpacing / 2, side, UiTheme.ink)
    if (c.tile.isNotEmpty()) {
      // no picture: the words have all of the card above the bar
      val top = h - foot
      val l = lay(c.tile, tile, room, maxOf(1, ((foot - top) / tile.fontSpacing).toInt()), centre = true)
      canvas.save()
      canvas.translate(pad, (h - l.height) / 2f)
      l.draw(canvas)
      canvas.restore()
      return
    }
    // (who a title is from may take two lines, each of which ends by itself: a poster is too narrow for both on one)
    var taken = if (before) (side + dp(5f)).toInt() else 0 // (the lowest line begins after the mark)
    for ((text, paint) in c.sub.split('\n').asReversed().map { it to sub } + (c.title to if (poster) name else title) + (c.mine to mine)) {
      if (text.isEmpty()) continue
      if (paint === mine) paint.shader = alongTrack(mine.measureText(text))
      val l = lay(text, paint, room - taken, if (paint === name) 3 else if (c.going && paint === title) 2 else 1, centre = false)
      foot -= l.height
      canvas.save()
      canvas.translate(pad + taken, foot)
      l.draw(canvas)
      canvas.restore()
      foot -= dp(1f)
      taken = 0
    }
  }

  /** The line's own light, its whole length over `width`. */
  private fun alongTrack(width: Float) = LinearGradient(0f, 0f, maxOf(1f, width), 0f, UiTheme.track, UiTheme.trackStops, Shader.TileMode.CLAMP)

  /** It is here, a press plays it: the website's play mark (icons.play), its left edge at `x`, its middle at `y`. */
  private val playMark by lazy {
    Path().apply {
      moveTo(0f, -6.7f); cubicTo(0f, -8f, 1.4f, -8.8f, 2.5f, -8.1f); lineTo(12.6f, -1.6f)
      cubicTo(13.8f, -0.8f, 13.8f, 0.8f, 12.6f, 1.6f); lineTo(2.5f, 8.1f); cubicTo(1.4f, 8.8f, 0f, 8f, 0f, 6.7f); close()
    }
  }
  /** The same in a poster's corner, dark on a green disc: it starts at once. */
  private fun corner(canvas: Canvas) {
    val r = dp(12f)
    val at = dp(8f) + r
    mark.color = GREEN
    mark.setShadowLayer(dp(5f), 0f, dp(1f), 0x80000000.toInt())
    canvas.drawCircle(at, at, r, mark)
    mark.clearShadowLayer()
    plays(canvas, at - dp(3.6f), at, dp(9.6f), 0xFF062417.toInt())
  }
  private val GREEN = 0xFF6FF0B4.toInt()

  private fun plays(canvas: Canvas, x: Float, y: Float, side: Float, ink: Int) {
    mark.color = ink
    canvas.save()
    canvas.translate(x, y)
    canvas.scale(side / 16.5f, side / 16.5f)
    canvas.drawPath(playMark, mark)
    canvas.restore()
  }

  /** The light along the whole bar, shown up to `p`: the same place always has the same colour. */
  private fun bar(canvas: Canvas, p: Float) {
    val r = box.height() / 2
    track.color = 0x4DFFFFFF
    canvas.drawRoundRect(box, r, r, track)
    if (p <= 0f) return
    light.shader = (light.shader ?: LinearGradient(0f, 0f, 1f, 0f, UiTheme.track, UiTheme.trackStops, Shader.TileMode.CLAMP)).apply {
      setLocalMatrix(Matrix().apply { setScale(box.width(), 1f); postTranslate(box.left, 0f) })
    }
    canvas.drawRoundRect(box.left, box.top, box.left + maxOf(box.height(), box.width() * p), box.bottom, r, r, light)
  }

  /** A point of light on the line: where they are. */
  private fun light(canvas: Canvas, x: Float, y: Float) {
    val r = dp(15f)
    point.shader = (point.shader ?: RadialGradient(0f, 0f, r, GLOW, GLOW_AT, Shader.TileMode.CLAMP)).apply {
      setLocalMatrix(Matrix().apply { setTranslate(x, y) })
    }
    canvas.drawCircle(x, y, r, point)
  }
  private val GLOW = intArrayOf(-1, -1, 0x8CD6E6FF.toInt(), 0x3396BEFF, 0x0096BEFF)
  private val GLOW_AT = floatArrayOf(0f, 0.16f, 0.26f, 0.5f, 0.8f)

  /** The least recently drawn goes first. */
  @RequiresApi(Build.VERSION_CODES.Q)
  private object Nodes {
    private const val MAX = 96
    val map = object : LinkedHashMap<String, RenderNode>(MAX, 0.75f, true) {
      override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, RenderNode>?): Boolean = size > MAX
    }

    fun record(key: String, w: Int, h: Int, draw: (Canvas) -> Unit): RenderNode {
      val node = RenderNode("AuroraCardWords")
      node.setPosition(0, 0, w, h)
      val rc = node.beginRecording(w, h)
      try {
        draw(rc)
      } finally {
        node.endRecording()
      }
      map[key] = node
      return node
    }
  }
}

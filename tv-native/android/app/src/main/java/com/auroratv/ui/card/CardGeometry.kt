package com.auroratv.ui.card

import kotlin.math.max

/**
 * Where Yoga would put the boxes of a card's words, pills and progress bar, in the card's padding box.
 *
 * Yoga rounds a node's position relative to its parent half up, and its size is round(absolute
 * right) − round(absolute left); what is drawn is the sum of the rounded positions along the chain.
 */
object CardGeometry {

  /** Yoga's roundValueToPixelGrid, in PIXELS. */
  fun roundPx(dp: Double, scale: Double): Double {
    var scaled = dp * scale
    var fract = scaled % 1.0
    if (fract < 0) fract += 1.0
    scaled =
      when {
        inexact(fract, 0.0) -> scaled - fract
        inexact(fract, 1.0) -> scaled - fract + 1.0
        else -> scaled - fract + (if (fract > 0.5 || inexact(fract, 0.5)) 1.0 else 0.0)
      }
    return scaled
  }

  private fun inexact(a: Double, b: Double) = Math.abs(a - b) < 0.0001

  /** One laid-out node: drawn at (x, y) px in the padding box, w × h px. */
  data class Box(val x: Int, val y: Int, val w: Int, val h: Int)

  /**
   * A node at (relX, relY) dp inside a parent whose UNROUNDED absolute origin is (absX, absY)
   * dp and whose DRAWN origin is (drawX, drawY) px, `w` × `h` dp.
   */
  class Node(val absX: Double, val absY: Double, val box: Box)

  fun place(parent: Node?, relX: Double, relY: Double, w: Double, h: Double, s: Double): Node {
    val pAbsX = parent?.absX ?: 0.0
    val pAbsY = parent?.absY ?: 0.0
    val ax = pAbsX + relX
    val ay = pAbsY + relY
    val x = roundPx(relX, s).toInt() + (parent?.box?.x ?: 0)
    val y = roundPx(relY, s).toInt() + (parent?.box?.y ?: 0)
    val pw = (roundPx(ax + w, s) - roundPx(ax, s)).toInt()
    val ph = (roundPx(ay + h, s) - roundPx(ay, s)).toInt()
    return Node(ax, ay, Box(x, y, pw, ph))
  }

  /** The padding box itself (the art view): w × h px at density s. */
  fun root(wPx: Int, hPx: Int): Node = Node(0.0, 0.0, Box(0, 0, wPx, hPx))

  /** A measured Text: its height in px (Layout.getLineBottom) and its top margin in dp. */
  class Line(val hPx: Int, val marginTopDp: Double)

  /**
   * An absolute column with `left`, `right` and `bottom`, its lines stretched to its width and
   * stacked with their margins. Returns [column, line 0, line 1, …].
   */
  fun stack(root: Node, rootWdp: Double, rootHdp: Double, left: Double, right: Double, bottom: Double, lines: List<Line>, s: Double): List<Node> {
    val w = rootWdp - left - right
    var h = 0.0
    for (l in lines) h += l.marginTopDp + l.hPx / s
    val label = place(root, left, rootHdp - bottom - h, w, h, s)
    val out = ArrayList<Node>(lines.size + 1)
    out.add(label)
    var y = 0.0
    for (l in lines) {
      y += l.marginTopDp
      out.add(place(label, 0.0, y, w, l.hPx / s, s))
      y += l.hPx / s
    }
    return out
  }

  /**
   * An absolute box with `top` and `left` (or `right`), sized by its content plus padding and border.
   * Returns [pill, content]. dp.
   */
  fun pill(
    root: Node, rootWdp: Double, top: Double, left: Double?, right: Double?,
    contentWdp: Double, contentHdp: Double,
    pt: Double, pr: Double, pb: Double, pl: Double, bw: Double, s: Double,
  ): List<Node> {
    val w = contentWdp + pl + pr + 2 * bw
    val h = contentHdp + pt + pb + 2 * bw
    val x = left ?: (rootWdp - (right ?: 0.0) - w)
    val p = place(root, x, top, w, h, s)
    val c = place(p, bw + pl, bw + pt, contentWdp, contentHdp, s)
    return listOf(p, c)
  }

  /** The bar: its track, the fill (`pct` % of it) and the bead at the fill's end. Returns [track, fill, bead]. */
  fun progress(
    root: Node, rootWdp: Double, rootHdp: Double, left: Double, right: Double, bottom: Double, height: Double,
    pct: Int, headRight: Double, headTop: Double, headW: Double, headH: Double, s: Double,
  ): List<Node> {
    val tw = rootWdp - left - right
    val track = place(root, left, rootHdp - bottom - height, tw, height, s)
    val fw = tw * pct / 100.0
    val fill = place(track, 0.0, 0.0, fw, height, s)
    val head = place(fill, fw - headRight - headW, headTop, headW, headH, s)
    return listOf(track, fill, head)
  }

  /** A Text centred in a padded box at (bx, by). Returns [box, text]. */
  fun centred(root: Node, bx: Double, by: Double, bwDp: Double, bhDp: Double, pad: Double, textWpx: Int, textHpx: Int, s: Double): List<Node> {
    val box = place(root, bx, by, bwDp, bhDp, s)
    val tw = textWpx / s
    val th = textHpx / s
    val innerW = bwDp - 2 * pad
    val innerH = bhDp - 2 * pad
    val t = place(box, pad + (innerW - tw) / 2.0, pad + (innerH - th) / 2.0, tw, th, s)
    return listOf(box, t)
  }

  /** The widest a Text may measure inside an AT_MOST box (Yoga hands the measure func px). */
  fun atMostPx(availDp: Double, s: Double): Float = (max(0.0, availDp) * s).toFloat()
}

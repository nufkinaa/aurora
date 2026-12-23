package com.auroratv.ui.view

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.PointF
import android.graphics.PorterDuff
import android.graphics.PorterDuffXfermode
import android.graphics.Rect
import android.graphics.RectF
import android.graphics.Region
import android.graphics.drawable.Animatable
import android.graphics.drawable.Drawable
import android.net.Uri
import android.os.Build
import android.os.SystemClock
import android.view.View
import com.auroratv.R
import com.auroratv.ui.UiTheme
import com.auroratv.ui.anim.AuroraClock
import com.auroratv.ui.anim.AuroraDriver
import com.auroratv.ui.anim.AuroraTiming
import com.auroratv.ui.anim.alpha8
import com.auroratv.ui.anim.mix
import com.auroratv.ui.home.ColumnLink
import com.auroratv.ui.home.FilmLight
import com.auroratv.ui.home.Horizon
import com.auroratv.ui.image.AuroraBitmaps
import com.auroratv.ui.image.AuroraImages
import com.auroratv.ui.image.HeroLight
import com.auroratv.ui.image.PictureSense
import com.facebook.drawee.backends.pipeline.Fresco
import com.facebook.drawee.controller.BaseControllerListener
import com.facebook.drawee.drawable.ScalingUtils
import com.facebook.drawee.generic.GenericDraweeHierarchy
import com.facebook.drawee.view.DraweeHolder
import com.facebook.react.uimanager.PixelUtil
import com.facebook.react.views.view.ReactViewGroup
import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.roundToInt

/**
 * "AuroraHeroArt": the picture that carries Home and a title's page, and the horizon where it ends.
 * Bottom to top: the picture (the last one stays until the next has loaded, then they cross-fade),
 * the React children (on the TV a trailer beside the words, with the picture over it until it moves; a phone's own
 * shades), the shade the words lie on, beside the words the picture's own light
 * ([HeroLight]), all cut along the planet's edge; then the light over it ([Horizon]), which slides from
 * the last title's place to this one's. While a film runs in the picture the light is the film's: it goes
 * along the horizon with it ([FilmLight]), and out when the picture is back.
 *
 * The art goes with the AuroraSlideColumn that shares `link`, and fades as it leaves.
 * Pictures go through the request React Native's own `<Image>` would build ([AuroraImages]).
 */
class AuroraHeroArtView(context: Context) : ReactViewGroup(context), ColumnLink.Listener {

  // ---- props ---------------------------------------------------------------------------------
  var uri = ""
  var headersJson = ""
  var fallbackUri = ""
  var fallbackHeadersJson = ""
  var fallbackBlur = 0f
  var progress = 0.0
  var power = 1.0
  var bend = 0.0
  var stands = 1.0
  var moving = false
  var fadeOutAt = 0.0
  var fadeInAt = 0.0
  var linkProp = ""

  // ---- the pictures: the one shown, and the one that comes ------------------------------------
  private class Slot(val holder: DraweeHolder<GenericDraweeHierarchy>) {
    var there = false // its picture has come
    var light: Bitmap? = null
    var lit = 0.0
    fun clear() {
      holder.controller = null
      there = false
      light = null
      lit = 0.0
    }
  }
  private val slots = Array(2) {
    Slot(DraweeHolder.create(AuroraImages.hierarchy(context, ScalingUtils.ScaleType.FOCUS_CROP, 0), context))
  }
  private var top = 0          // the newer one
  private var topAlpha = 1.0   // 0 while it loads
  private var still = 1.0      // how much of the picture lies over a film in here
  private var applied: String? = null
  private var generation = 0
  private var aim: ((then: () -> Unit) -> Unit)? = null
  private var stood: String? = null // what was asked for in the picture's place, because it did not come
  private var bare = false          // there is no picture: the sky alone
  private var asked = 0             // how often again, since there was none
  private val again = Runnable { show() }

  // ---- the light ------------------------------------------------------------------------------
  private val horizon = Horizon()
  private var lit = 0.0
  private var glow = 0.0
  private var sun = 0.0
  private var placed = false
  private val filmLight = FilmLight()
  private var filmGlow = 0.0
  private var filmed = false // a film was what is looked at
  private var waits = false // for the light to have come a point further
  private val onward = Runnable {
    waits = false
    goOn()
  }

  /**
   * The end of the film's light, and the sun on it: all that changes on the screen while a film runs. A view of
   * its own (in the picture's overlay), so that only this piece is drawn again: anything React Native's views draw
   * anew has the whole window drawn anew, which takes the Mi TV longer than a frame.
   */
  private inner class Tip : View(context) {
    override fun onDraw(canvas: Canvas) {
      if (filmGlow <= 0) return
      canvas.translate(-left.toFloat(), -top.toFloat())
      val now = SystemClock.uptimeMillis()
      val p = filmLight.share(now).toFloat()
      horizon.light(canvas, p, filmGlow.toFloat())
      horizon.sun(canvas, p, filmGlow.toFloat())
      // again when it has come a point further: some fifteen times a second, not in every frame
      val ms = filmLight.wait(1.0 / this@AuroraHeroArtView.width, now)
      if (waits || ms < 0) return
      waits = true
      this@AuroraHeroArtView.postOnAnimationDelayed(onward, maxOf(0L, ms - PART_OF_A_FRAME))
    }
  }
  private var tip: Tip? = null

  /** The light has come further. The rest of the horizon follows in steps. */
  private fun goOn(again: Boolean = false) {
    val t = tip ?: Tip().also { tip = it; overlay.add(it) }
    val x = filmLight.share(SystemClock.uptimeMillis()) * width
    t.invalidate() // (moving it alone would show what was drawn before, in another place)
    if (!again && x + horizon.reach <= t.right) return
    val from = floor(x - horizon.reach).toInt()
    t.layout(from, horizon.top.toInt(), ceil(x + horizon.reach).toInt() + STEP, ceil(horizon.foot).toInt())
    invalidate()
  }

  private var linkKey = ""
  private var link: ColumnLink? = null
  private var offset = 0.0
  private var attachedToWindow = false
  private val art = Rect()
  private val spot = IntArray(2)
  private val shade = RectF()
  private val beside = RectF()
  private val shadePaint = Paint(AuroraImages.BITMAP_PAINT)
  // light on light: the stars go on shining through it
  private val lightPaint = Paint(Paint.FILTER_BITMAP_FLAG).apply { xfermode = PorterDuffXfermode(PorterDuff.Mode.SCREEN) }

  private inner class Move(private val frames: DoubleArray, private val to: Double, val get: () -> Double, val set: (Double) -> Unit) : AuroraDriver {
    private val t = AuroraTiming(frames, to)
    override fun step(frameTimeNanos: Long): Boolean {
      set(t.step(frameTimeNanos, get()))
      invalidate()
      return t.finished
    }
  }
  private val moves = HashMap<String, Move>()
  private fun move(name: String, frames: DoubleArray, to: Double, get: () -> Double, set: (Double) -> Unit) {
    moves.remove(name)?.let { AuroraClock.remove(it) }
    if (get() == to) return
    Move(frames, to, get, set).also { moves[name] = it; AuroraClock.add(it) }
  }
  private fun still() {
    for (m in moves.values) AuroraClock.remove(m)
    moves.clear()
  }

  init {
    isFocusable = false
    isClickable = false
    for (s in slots) s.holder.topLevelDrawable?.callback = this
  }

  fun applyProps() {
    // (a title's page learns of a better second choice while its picture is on the way, or there already:
    // that one is not begun again for it)
    val key = if (uri.isEmpty()) "$fallbackUri\n$fallbackHeadersJson" else "$uri\n$headersJson"
    if (key != applied || (stood != null && stood != fallbackUri)) {
      applied = key
      asked = 0
      bare = false
      show()
      filmOut()
    }
    if (filmed && !moving) filmOut()
    filmed = moving
    val hasSun = progress > 0.0 && progress < 1.0
    if (!placed) {
      // the first title's light is there; it does not travel in from the edge
      placed = true
      lit = progress
      glow = power
      sun = if (hasSun) 1.0 else 0.0
    } else {
      move("lit", UiTheme.horizonFrames, progress, { lit }, { lit = it })
      move("glow", UiTheme.horizonFrames, power, { glow }, { glow = it })
      move("sun", UiTheme.slideFrames, if (hasSun) 1.0 else 0.0, { sun }, { sun = it })
    }
    move("still", UiTheme.horizonFrames, if (moving) 0.0 else 1.0, { still }, { still = it })
    if (linkProp != linkKey) {
      dropLink()
      linkKey = linkProp
      if (linkKey.isNotEmpty()) {
        link = ColumnLink.links.acquire(linkKey).also {
          it.add(this)
          offset = it.offset
        }
      }
    }
    applyFade()
    place(width, height)
    invalidate()
  }

  /** Where the film is (src/components/HeroTrailer.tsx says it now and then). */
  fun onFilm(film: Int, at: Double, of: Double, runs: Boolean) {
    val another = filmLight.word(film, at, of, runs, SystemClock.uptimeMillis())
    if (!filmLight.lit) return
    if (another) filmGlow = 0.0
    goOn(another)
    filmFade()
  }

  private fun filmOut() {
    if (!filmLight.lit) return
    filmLight.out(SystemClock.uptimeMillis())
    filmFade()
  }

  private fun filmFade() {
    move("film", UiTheme.horizonFrames, if (filmLight.lit) 1.0 else 0.0, { filmGlow }) {
      filmGlow = it
      tip?.invalidate()
    }
  }

  private fun show() {
    val gen = ++generation
    removeCallbacks(again)
    aim = null
    stood = null
    // Two titles stepped over before either loaded: the slot that was still empty is used again.
    if (topAlpha > 0.0) {
      top = 1 - top
      topAlpha = 0.0
    }
    moves.remove("art")?.let { AuroraClock.remove(it) }
    moves.remove("light")?.let { AuroraClock.remove(it) }
    slots[top].there = false
    slots[top].light = null
    slots[top].lit = 0.0
    submit(gen, uri.ifEmpty { fallbackUri }, if (uri.isEmpty()) fallbackHeadersJson else headersJson, if (uri.isEmpty()) fallbackBlur else 0f)
  }

  private fun submit(gen: Int, address: String, headers: String, blurDp: Float) {
    val holder = slots[top].holder
    if (address.isEmpty()) {
      holder.controller = null
      return none()
    }
    val at = AuroraImages.uriOf(context, address)
    val req = AuroraImages.request(at, AuroraImages.headersOf(headers), null, blurDp)
    val slot = top
    holder.controller =
      Fresco.newDraweeControllerBuilder()
        .setImageRequest(req)
        .setControllerListener(object : BaseControllerListener<Any>() {
          override fun onFinalImageSet(id: String?, imageInfo: Any?, animatable: Animatable?) {
            if (gen != generation) return
            if (bare && topAlpha >= 1.0) topAlpha = 0.0
            bare = false
            removeCallbacks(again)
            slots[slot].there = true
            if (aim != null) return // (the page is back on the screen: this picture has been looked at)
            if (stands < 1) shine(gen, slot, at, headers)
            aim = { then -> aimAt(gen, slot, at, headers, blurDp, then) }
            if (height > 0) aim?.invoke(::appear) // (else it was in memory, and the page is not laid out yet: onSizeChanged)
          }

          override fun onFailure(id: String?, throwable: Throwable?) {
            if (gen != generation) return
            stood = fallbackUri
            if (address != fallbackUri && fallbackUri.isNotEmpty()) {
              post { if (gen == generation) submit(gen, fallbackUri, fallbackHeadersJson, fallbackBlur) }
            } else {
              none()
              removeCallbacks(again)
              if (asked < AGAIN_MS.size) postDelayed(again, AGAIN_MS[asked++])
            }
          }
        })
        .build()
  }

  /** The new picture comes over the last one, which is let go of when it is no longer seen. */
  private fun appear() = move("art", UiTheme.horizonFrames, 1.0, { topAlpha }, {
    topAlpha = it
    if (it >= 1.0) slots[1 - top].clear()
  })

  /** This title has no picture, or none came: the last one's does not stand under its name. */
  private fun none() {
    bare = true
    appear()
  }

  /** The picture's light behind the words: it comes a moment after the picture, once its colours are read. */
  private fun shine(gen: Int, slot: Int, at: Uri, headers: String) {
    val from = 1 - stands
    PictureSense.read(
      context, at, AuroraImages.headersOf(headers), 72,
      { px, w, h ->
        val light = Bitmap.createBitmap(HeroLight.of(px, w, h, from, COMES_IN), HeroLight.W, HeroLight.H, Bitmap.Config.ARGB_8888)
        post {
          if (gen == generation) {
            val s = slots[slot]
            s.light = light
            move("light", UiTheme.horizonFrames, 1.0, { s.lit }, { s.lit = it })
          }
        }
      },
      {},
    )
  }

  /** A window taller than wide shows a piece of the picture: the piece with what it is of. */
  private fun aimAt(gen: Int, slot: Int, at: Uri, headers: String, blurDp: Float, then: () -> Unit) {
    fun look(x: Float, y: Float) {
      slots[slot].holder.hierarchy?.setActualImageFocusPoint(PointF(x, y))
      then()
    }
    val seen = if (height > 0) width * 9.0 / (height * 16.0) else 1.0
    if (seen >= NARROW || blurDp > 0f) return look(.5f, .5f)
    PictureSense.read(
      context, at, AuroraImages.headersOf(headers), PictureSense.AIM_W,
      { px, w, h ->
        val x = PictureSense.aim(px, w, h, seen).toFloat()
        post { if (gen == generation) look(x, 0f) }
      },
      { post { if (gen == generation) then() } },
    )
  }

  private fun dropLink() {
    link?.remove(this)
    if (linkKey.isNotEmpty()) ColumnLink.links.release(linkKey)
    link = null
    linkKey = ""
  }

  // ---- the column ----------------------------------------------------------------------------------

  override fun onColumnOffset(offset: Double) {
    this.offset = offset
    // (a view that fades cannot show a film: the picture is back before the column has moved a finger's width)
    if (offset < -1 && still < 1.0) {
      moves.remove("still")?.let { AuroraClock.remove(it) }
      still = 1.0
      invalidate()
    }
    if (offset < -1) filmOut()
    applyFade()
  }

  /** The art is whole down to `fadeInAt`, gone at `fadeOutAt` (both <= 0; both 0 = it never fades). */
  private fun applyFade() {
    val a = if (fadeOutAt < fadeInAt) mix((offset - fadeOutAt) / (fadeInAt - fadeOutAt), 0.0, 1.0).toFloat() else 1f
    if (alpha != a) alpha = a
    val y = if (fadeOutAt < fadeInAt) PixelUtil.toPixelFromDIP(offset.toFloat()) else 0f
    if (translationY != y) translationY = y
  }

  // ---- drawing -------------------------------------------------------------------------------------

  override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
    super.onSizeChanged(w, h, oldw, oldh)
    place(w, h)
    if (filmGlow > 0) post { goOn(true) }
    aim?.invoke(::appear) // (the picture was there first, or the phone was turned)
  }

  /** The picture fills its part of the width; what does not fit is cut mostly from its foot, not from heads. */
  private fun place(w: Int, h: Int) {
    val whole = maxOf(h.toDouble(), w * stands * 9 / 16)
    val tall = whole.roundToInt()
    val wide = if (stands < 1) minOf(w, (whole * 16 / 9).roundToInt()) else w
    val up = ((whole - h) * HEADROOM).roundToInt()
    art.set(w - wide, -up, w, tall - up)
    // (a hair further than the picture: a film in its place is laid out by others, and rounds as they do)
    if (stands < 1) shade.set(art.left - 2f, art.top.toFloat(), art.right.toFloat(), art.bottom.toFloat()) else shade.set(0f, 0f, w.toFloat(), h.toFloat())
    beside.set(0f, 0f, (w * HeroLight.OVER).toFloat(), h.toFloat())
  }

  override fun dispatchDraw(canvas: Canvas) {
    if (width <= 0 || height <= 0) return super.dispatchDraw(canvas)
    // no bend: only the picture, for a page that moves inside another one's edge
    if (bend <= 0.0) return pictures(canvas)
    val density = PixelUtil.toPixelFromDIP(1f)
    horizon.layout(
      width.toFloat(), height.toFloat(), (bend * density).toFloat(), density,
      AuroraBitmaps.raw(context, R.drawable.aurora_horizon_air), UiTheme.track, UiTheme.trackStops,
    )
    canvas.save()
    horizon.cut(canvas)
    pictures(canvas)
    canvas.restore()
    val t = tip
    if (t == null || filmGlow <= 0) return horizon.draw(canvas, lit.toFloat(), glow.toFloat(), sun.toFloat())
    canvas.save()
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) canvas.clipOutRect(t.left, t.top, t.right, t.bottom)
    else @Suppress("DEPRECATION") canvas.clipRect(t.left.toFloat(), t.top.toFloat(), t.right.toFloat(), t.bottom.toFloat(), Region.Op.DIFFERENCE)
    horizon.light(canvas, filmLight.share(SystemClock.uptimeMillis()).toFloat(), filmGlow.toFloat())
    canvas.restore()
  }

  /** A film lies in here: only where the picture stands beside the words (the TV). */
  private val film get() = childCount > 0 && stands < 1

  private fun pictures(canvas: Canvas) {
    picture(canvas, 1.0)
    super.dispatchDraw(canvas)
    if (film) picture(canvas, still)
    if (bare && (topAlpha >= 1.0 || !slots[1 - top].there)) return
    // (beside the words: the sky itself, which the picture's left side and its foot go over into)
    shadePaint.alpha = alpha8(if (bare) 1 - topAlpha else 1.0)
    AuroraBitmaps.raw(context, if (stands < 1) R.drawable.aurora_hero_side else R.drawable.aurora_hero_scrim)?.let { canvas.drawBitmap(it, null, shade, shadePaint) }
    if (stands < 1) {
      // (the last one goes as the new picture comes)
      if (topAlpha < 1.0) light(canvas, 1 - top, 1 - topAlpha)
      // (its light is the picture's, not the film's: it steps back)
      light(canvas, top, if (film) FILM_LIGHT + (1 - FILM_LIGHT) * still else 1.0)
    }
  }

  /** A film lies under the window and is seen through it, but not only it: the shade and the light are drawn there too. */
  override fun gatherTransparentRegion(region: Region?): Boolean {
    val opaque = super.gatherTransparentRegion(region)
    if (region != null && film) {
      getLocationInWindow(spot)
      // (the sun on the horizon reaches down below it)
      region.op(spot[0], spot[1], spot[0] + width, spot[1] + maxOf(height, ceil(horizon.foot).toInt()), Region.Op.DIFFERENCE)
    }
    return opaque
  }

  /** `k` of it: the last title's, and the new one's over it as far as that has come. (The last one goes where none comes.) */
  private fun picture(canvas: Canvas, k: Double) {
    if (topAlpha < 1.0) slot(canvas, 1 - top, alpha8(if (bare) k * (1 - topAlpha) else k))
    slot(canvas, top, alpha8(k * topAlpha))
  }

  private fun light(canvas: Canvas, slot: Int, k: Double) {
    val s = slots[slot]
    lightPaint.alpha = alpha8(s.lit * k)
    if (lightPaint.alpha > 0) s.light?.let { canvas.drawBitmap(it, null, beside, lightPaint) }
  }

  private fun slot(canvas: Canvas, slot: Int, alpha: Int) {
    val holder = slots[slot].holder
    if (alpha <= 0 || holder.controller == null) return
    val d = holder.topLevelDrawable ?: return
    d.bounds = art
    d.alpha = alpha
    d.draw(canvas)
  }

  // ---- draweeHolder plumbing (what DraweeView does) ------------------------------------------------

  private fun mine(d: Drawable) = slots.any { it.holder.topLevelDrawable === d }

  override fun verifyDrawable(who: Drawable): Boolean = mine(who) || super.verifyDrawable(who)

  override fun invalidateDrawable(drawable: Drawable) = if (mine(drawable)) invalidate() else super.invalidateDrawable(drawable)

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    attachedToWindow = true
    syncAttach()
  }

  override fun onDetachedFromWindow() {
    super.onDetachedFromWindow()
    attachedToWindow = false
    removeCallbacks(onward)
    waits = false
    syncAttach()
  }

  override fun onStartTemporaryDetach() {
    super.onStartTemporaryDetach()
    attachedToWindow = false
    syncAttach()
  }

  override fun onFinishTemporaryDetach() {
    super.onFinishTemporaryDetach()
    attachedToWindow = true
    syncAttach()
  }

  override fun onVisibilityChanged(changedView: View, visibility: Int) {
    super.onVisibilityChanged(changedView, visibility)
    syncAttach()
  }

  private fun syncAttach() {
    for (s in slots) if (attachedToWindow && isShown) s.holder.onAttach() else s.holder.onDetach()
  }

  // ---- lifecycle -----------------------------------------------------------------------------------

  /** Fabric view recycling: nothing of the old node may survive. */
  fun resetForRecycle() {
    release()
    uri = ""; headersJson = ""; fallbackUri = ""; fallbackHeadersJson = ""; fallbackBlur = 0f
    progress = 0.0; power = 1.0; bend = 0.0; stands = 1.0; moving = false; fadeOutAt = 0.0; fadeInAt = 0.0; linkProp = ""
    applied = null
    aim = null
    stood = null
    bare = false
    asked = 0
    top = 0
    topAlpha = 1.0
    still = 1.0
    placed = false
    filmed = false
    offset = 0.0
    alpha = 1f
    translationY = 0f
  }

  fun onDropped() = release()

  private fun release() {
    generation++
    removeCallbacks(again)
    still()
    removeCallbacks(onward)
    waits = false
    filmLight.clear()
    filmGlow = 0.0
    tip?.invalidate()
    dropLink()
    for (s in slots) s.clear()
  }

  companion object {
    private const val HEADROOM = .22f // (components/HomeHero.tsx, `standsAt`, puts a film in the same place)
    private const val FILM_LIGHT = .35
    private const val PART_OF_A_FRAME = 10 // (ms: the wait ends at the next frame)
    private const val STEP = 128 // px
    private const val NARROW = .72 // (of the picture's width)
    /** Over how much of its width the picture comes in (tools/gen_night.py, aurora_hero_side). */
    private const val COMES_IN = .42
    /** None of a title's pictures came (the server is away): when they are asked for again. */
    private val AGAIN_MS = longArrayOf(10_000L, 30_000L, 120_000L)
  }
}

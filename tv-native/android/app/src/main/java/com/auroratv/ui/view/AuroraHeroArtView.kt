package com.auroratv.ui.view

import android.content.Context
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.RectF
import android.graphics.drawable.Drawable
import android.view.View
import com.auroratv.R
import com.auroratv.ui.UiTheme
import com.auroratv.ui.anim.AuroraClock
import com.auroratv.ui.anim.AuroraDriver
import com.auroratv.ui.anim.AuroraTiming
import com.auroratv.ui.anim.alpha8
import com.auroratv.ui.anim.mix
import com.auroratv.ui.home.ColumnLink
import com.auroratv.ui.image.AuroraBitmaps
import com.auroratv.ui.image.AuroraImages
import com.facebook.drawee.backends.pipeline.Fresco
import com.facebook.drawee.drawable.ScalingUtils
import com.facebook.drawee.generic.GenericDraweeHierarchy
import com.facebook.drawee.view.DraweeHolder
import com.facebook.react.views.view.ReactViewGroup

/**
 * "AuroraHeroArt": Home's billboard behind the words. Bottom to top: the REST picture, the SCROLLED
 * one (it fades in when focus goes down to the shelves), the React children (the trailer), the dim
 * and the scrim. Whether focus is in the hero, and how far the column has slid, come from the
 * AuroraSlideColumn that shares `link`, on the UI thread.
 *
 * Pictures go through the request React Native's own `<Image>` would build ([AuroraImages]).
 */
class AuroraHeroArtView(context: Context) : ReactViewGroup(context), ColumnLink.Listener {

  // ---- props ---------------------------------------------------------------------------------
  var restUri = ""
  var restHeadersJson = ""
  var restBlur = 0f
  var scrolledUri = ""
  var scrolledHeadersJson = ""
  var scrolledBlur = 0f
  var restDim = 0.0
  var scrolledDim = 0.0
  var fadeOutAt = 0.0
  var fadeInAt = 0.0
  var linkProp = ""

  // ---- applied -----------------------------------------------------------------------------
  private var appliedRest: String? = null
  private var appliedScrolled: String? = null
  private var linkKey = ""
  private var link: ColumnLink? = null

  private val restHolder: DraweeHolder<GenericDraweeHierarchy> =
    DraweeHolder.create(AuroraImages.hierarchy(context, ScalingUtils.ScaleType.CENTER_CROP, UiTheme.heroFadeMs), context)
  private val scrolledHolder: DraweeHolder<GenericDraweeHierarchy> =
    DraweeHolder.create(AuroraImages.hierarchy(context, ScalingUtils.ScaleType.CENTER_CROP, 0), context)

  // ---- atTop: 1 with focus in the hero, 0 with focus in the shelves ---------------------------
  private var atTop = 1.0
  private var atTopTarget = true
  private var timing: AuroraTiming? = null
  private val driver = object : AuroraDriver {
    override fun step(frameTimeNanos: Long): Boolean {
      val d = timing ?: return true
      atTop = d.step(frameTimeNanos, atTop)
      invalidate()
      if (d.finished) timing = null
      return d.finished
    }
  }

  private var offset = 0.0
  private val rect = RectF()
  private val dimPaint = Paint().apply { color = 0xFF000000.toInt() }
  private var attachedToWindow = false

  init {
    isFocusable = false
    isClickable = false
    restHolder.topLevelDrawable?.callback = this
    scrolledHolder.topLevelDrawable?.callback = this
  }

  // ---- props ---------------------------------------------------------------------------------------

  fun applyProps() {
    val rest = "$restUri\n$restHeadersJson\n$restBlur"
    if (rest != appliedRest) {
      appliedRest = rest
      submit(restHolder, restUri, restHeadersJson, restBlur)
    }
    val scrolled = "$scrolledUri\n$scrolledHeadersJson\n$scrolledBlur"
    if (scrolled != appliedScrolled) {
      appliedScrolled = scrolled
      submit(scrolledHolder, scrolledUri, scrolledHeadersJson, scrolledBlur)
    }
    if (linkProp != linkKey) {
      dropLink()
      linkKey = linkProp
      if (linkKey.isNotEmpty()) {
        link = ColumnLink.links.acquire(linkKey).also {
          it.add(this)
          offset = it.offset
          placeTop(it.atTop)
        }
      }
    }
    applyFade()
    invalidate()
  }

  private fun submit(holder: DraweeHolder<GenericDraweeHierarchy>, uri: String, headersJson: String, blurDp: Float) {
    if (uri.isEmpty()) {
      holder.controller = null
      return
    }
    val req = AuroraImages.request(AuroraImages.uriOf(context, uri), AuroraImages.headersOf(headersJson), null, blurDp)
    holder.controller =
      Fresco.newDraweeControllerBuilder()
        .setImageRequest(req)
        .setAutoPlayAnimations(true)
        .setOldController(holder.controller)
        .build()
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
    applyFade()
  }

  override fun onColumnTop(atTop: Boolean) {
    if (atTop == atTopTarget) return
    atTopTarget = atTop
    timing = AuroraTiming(UiTheme.slideFrames, if (atTop) 1.0 else 0.0)
    AuroraClock.add(driver)
  }

  private fun placeTop(top: Boolean) {
    timing = null
    AuroraClock.remove(driver)
    atTopTarget = top
    atTop = if (top) 1.0 else 0.0
  }

  /** The art is whole down to `fadeInAt`, gone at `fadeOutAt` (both <= 0; both 0 = it never fades). */
  private fun applyFade() {
    val a = if (fadeOutAt < fadeInAt) mix((offset - fadeOutAt) / (fadeInAt - fadeOutAt), 0.0, 1.0).toFloat() else 1f
    if (alpha != a) alpha = a
  }

  // ---- drawing: art → scrolled art → children → dim → scrim ----------------------------------------

  override fun dispatchDraw(canvas: Canvas) {
    val w = width
    val h = height
    if (w > 0 && h > 0) {
      if (restUri.isNotEmpty()) {
        restHolder.topLevelDrawable?.let { d ->
          d.setBounds(0, 0, w, h)
          d.draw(canvas)
        }
      }
      if (scrolledUri.isNotEmpty()) {
        val a = alpha8(1.0 - atTop)
        if (a > 0) {
          scrolledHolder.topLevelDrawable?.let { d ->
            d.setBounds(0, 0, w, h)
            d.alpha = a
            d.draw(canvas)
          }
        }
      }
    }
    super.dispatchDraw(canvas)
    if (w > 0 && h > 0) {
      rect.set(0f, 0f, w.toFloat(), h.toFloat())
      dimPaint.alpha = alpha8(mix(atTop, scrolledDim, restDim))
      canvas.drawRect(rect, dimPaint)
      AuroraBitmaps.raw(context, R.drawable.aurora_hero_scrim)?.let { bmp ->
        canvas.drawBitmap(bmp, null, rect, AuroraImages.BITMAP_PAINT)
      }
    }
  }

  // ---- draweeHolder plumbing (what DraweeView does) ------------------------------------------------

  override fun verifyDrawable(who: Drawable): Boolean =
    who === restHolder.topLevelDrawable || who === scrolledHolder.topLevelDrawable || super.verifyDrawable(who)

  override fun invalidateDrawable(drawable: Drawable) {
    if (drawable === restHolder.topLevelDrawable || drawable === scrolledHolder.topLevelDrawable) invalidate()
    else super.invalidateDrawable(drawable)
  }

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    attachedToWindow = true
    syncAttach()
  }

  override fun onDetachedFromWindow() {
    super.onDetachedFromWindow()
    attachedToWindow = false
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
    if (attachedToWindow && isShown) {
      restHolder.onAttach()
      scrolledHolder.onAttach()
    } else {
      restHolder.onDetach()
      scrolledHolder.onDetach()
    }
  }

  // ---- lifecycle -----------------------------------------------------------------------------------

  /** Fabric view recycling: nothing of the old node may survive. */
  fun resetForRecycle() {
    release()
    restUri = ""; restHeadersJson = ""; restBlur = 0f
    scrolledUri = ""; scrolledHeadersJson = ""; scrolledBlur = 0f
    restDim = 0.0; scrolledDim = 0.0; fadeOutAt = 0.0; fadeInAt = 0.0; linkProp = ""
    appliedRest = null; appliedScrolled = null
    offset = 0.0
    atTop = 1.0
    atTopTarget = true
    alpha = 1f
  }

  fun onDropped() = release()

  private fun release() {
    timing = null
    AuroraClock.remove(driver)
    dropLink()
    restHolder.controller = null
    scrolledHolder.controller = null
  }
}

package com.auroratv.ui.view

import android.content.Context
import android.graphics.Canvas
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.RectF
import android.graphics.Shader
import android.graphics.drawable.Animatable
import android.graphics.drawable.Drawable
import android.os.Handler
import android.os.Looper
import android.view.View
import com.auroratv.R
import com.auroratv.ui.UiTheme
import com.auroratv.ui.card.CardContent
import com.auroratv.ui.card.CardImageLadder
import com.auroratv.ui.card.CardImageLadder.Show
import com.auroratv.ui.card.CardWords
import com.auroratv.ui.image.AuroraBitmaps
import com.auroratv.ui.image.AuroraImages
import com.facebook.drawee.backends.pipeline.Fresco
import com.facebook.drawee.controller.BaseControllerListener
import com.facebook.drawee.drawable.ScalingUtils
import com.facebook.drawee.generic.GenericDraweeHierarchy
import com.facebook.drawee.view.DraweeHolder
import com.facebook.imagepipeline.common.ResizeOptions
import com.facebook.imagepipeline.image.ImageInfo
import com.facebook.react.bridge.ReadableMap
import com.facebook.react.uimanager.PixelUtil

/**
 * "AuroraCard": a card's face: blur-up, picture (or a titled tile), shade, words and bar.
 *
 * Pictures go through the request React Native's own `<Image>` would build ([AuroraImages]), so
 * both share Fresco's caches. When one fails, [CardImageLadder] decides what is tried next; JS
 * hears of every load, failure and retry.
 */
class AuroraCardView(context: Context) : View(context) {

  // ---- props (set by the manager; applyProps() after each transaction) -------------------
  var uri = ""
  var headersJson = ""
  var sized = false
  var retryUri = ""
  var backupUri = ""
  var backupHeadersJson = ""
  var blurUri = ""
  /** No picture at all (Card.tsx `!src`): the tile. */
  var tile = false

  var title = ""
  var sub = ""
  var pct = -1
  var going = false
  var tileTitle = ""
  private var words = CardContent()
  private var tileWords = CardContent()

  // ---- applied state -----------------------------------------------------------------------
  private var appliedUri: String? = null
  private var appliedRetry = ""
  private var appliedBackup = ""
  private var appliedHeaders = ""
  private var appliedBackupHeaders = ""
  private var appliedSized = false
  private var appliedBlur: String? = null
  private var headers: ReadableMap? = null
  private var backupHeaders: ReadableMap? = null

  private val pictureHolder: DraweeHolder<GenericDraweeHierarchy> =
    DraweeHolder.create(AuroraImages.hierarchy(context, ScalingUtils.ScaleType.CENTER_CROP, 0), context)
  /** Made with the first blur: a picture this TV has drawn before comes without one. */
  private var blurHolder: DraweeHolder<GenericDraweeHierarchy>? = null

  private var ladder = CardImageLadder(false)
  /** Monotonic token: a Fresco callback from a superseded request is ignored. */
  private var requestSeq = 0
  /** The address whose request waits for a layout pass (resize needs the view's px size). */
  private var deferredShow: Show? = null
  private var loaded = false
  private var blurShown = false

  private val main = Handler(Looper.getMainLooper())
  private var pending: Runnable? = null

  // ---- drawing -----------------------------------------------------------------------------
  private val rect = RectF()
  private val tilePaint = Paint(Paint.ANTI_ALIAS_FLAG)
  private val rimPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE; color = UiTheme.cardRim }
  private var tileShaderW = 0
  private var tileShaderH = 0
  private var attachedToWindow = false

  init {
    isFocusable = false
    isClickable = false
    importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
    pictureHolder.topLevelDrawable?.callback = this
  }

  // ---- Props → requests ----------------------------------------------------------------------------

  fun applyProps() {
    if (headersJson != appliedHeaders) {
      appliedHeaders = headersJson
      headers = AuroraImages.headersOf(headersJson)
    }
    if (backupHeadersJson != appliedBackupHeaders) {
      appliedBackupHeaders = backupHeadersJson
      backupHeaders = AuroraImages.headersOf(backupHeadersJson)
    }
    val pictureChanged =
      uri != appliedUri || retryUri != appliedRetry || backupUri != appliedBackup || sized != appliedSized
    if (pictureChanged) {
      appliedUri = uri
      appliedRetry = retryUri
      appliedBackup = backupUri
      appliedSized = sized
      restartPicture()
    }
    if (blurUri != appliedBlur) {
      appliedBlur = blurUri
      submitBlur()
    }
    words = CardContent(title, sub, pct, going = going)
    tileWords = CardContent(tile = tileTitle)
    invalidate()
  }

  /** A new address: the ladder and the blur start over. */
  private fun restartPicture() {
    cancelPending()
    ladder = CardImageLadder(hasBackup = backupUri.isNotEmpty())
    loaded = false
    blurShown = blurUri.isNotEmpty()
    if (blurShown && blurHolder?.controller == null) submitBlur()
    submit()
  }

  private fun submitBlur() {
    if (blurUri.isEmpty() || loaded) {
      blurHolder?.controller = null
      blurShown = false
      return
    }
    val holder = blurHolder ?: DraweeHolder.create(AuroraImages.hierarchy(context, ScalingUtils.ScaleType.CENTER_CROP, 0), context).also {
      it.topLevelDrawable?.callback = this
      if (seen) it.onAttach()
      blurHolder = it
    }
    val req = AuroraImages.request(AuroraImages.uriOf(context, blurUri), null, null, BLUR_RADIUS_DP)
    holder.controller =
      Fresco.newDraweeControllerBuilder()
        .setImageRequest(req)
        .setAutoPlayAnimations(true)
        .setOldController(holder.controller)
        .build()
    blurShown = true
  }

  /** (Re)submit the picture for the ladder's current address. */
  private fun submit() {
    deferredShow = null
    if (uri.isEmpty() || tile) {
      clearPicture()
      return
    }
    when (val show = ladder.show()) {
      Show.TILE -> clearPicture()
      Show.FIRST -> request(show, uri, headers, resize = !sized)
      Show.RETRY -> request(show, retryUri.ifEmpty { uri + (if (uri.contains('?')) "&" else "?") + "r=1" }, headers, resize = !sized)
      Show.BACKUP -> request(show, backupUri, backupHeaders, resize = false)
    }
  }

  private fun request(show: Show, address: String, hdrs: ReadableMap?, resize: Boolean) {
    // a resize needs the view's size: wait for layout
    if (resize && (width <= 0 || height <= 0)) {
      deferredShow = show
      return
    }
    val resizeOptions = if (resize) ResizeOptions(width, height) else null
    val req = AuroraImages.request(AuroraImages.uriOf(context, address), hdrs, resizeOptions, 0f)
    val token = ++requestSeq
    val listener = object : BaseControllerListener<ImageInfo>() {
      override fun onFinalImageSet(id: String?, imageInfo: ImageInfo?, animatable: Animatable?) {
        if (token == requestSeq) onPictureLoaded(address)
      }

      override fun onFailure(id: String?, throwable: Throwable?) {
        if (token == requestSeq) onPictureFailed(address, throwable)
      }
    }
    pictureHolder.controller =
      Fresco.newDraweeControllerBuilder()
        .setImageRequest(req)
        .setAutoPlayAnimations(true)
        .setOldController(pictureHolder.controller)
        .setControllerListener(listener)
        .build()
  }

  /** No picture request at all (the tile, or no address): drop the controller, ignore late callbacks. */
  private fun clearPicture() {
    requestSeq++
    pictureHolder.controller = null
    invalidate()
  }

  override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
    super.onSizeChanged(w, h, oldw, oldh)
    if (w > 0 && h > 0 && deferredShow != null) submit()
  }

  // ---- Fresco callbacks → the ladder → JS ----------------------------------------------------------

  private fun onPictureLoaded(shown: String) {
    loaded = true
    blurHolder?.controller = null
    blurShown = false
    invalidate()
    emit("topImageLoaded") {
      putString("uri", uri)
      putString("shown", shown)
    }
  }

  private fun onPictureFailed(shown: String, t: Throwable?) {
    val step = ladder.fail()
    emit("topImageFailed") {
      putString("uri", uri)
      putString("shown", shown)
      putString("error", t?.message ?: "")
      putInt("tries", step.tries)
      putBoolean("tile", step.now == Show.TILE)
      putBoolean("parked", step.parked)
    }
    if (step.now == Show.TILE) clearPicture()
    cancelPending()
    val then = step.then ?: return
    val r = Runnable {
      pending = null
      ladder.apply(step)
      if (then == Show.FIRST) {
        emit("topImageRetry") {
          putString("uri", uri)
          putInt("round", step.round)
        }
      }
      submit()
      invalidate()
    }
    pending = r
    main.postDelayed(r, step.delayMs)
  }

  /** The `unpark` command: the server is back. */
  fun unpark() {
    if (!ladder.parked) return
    cancelPending()
    ladder.unpark()
    submit()
    invalidate()
  }

  private fun cancelPending() {
    pending?.let { main.removeCallbacks(it) }
    pending = null
  }

  // ---- Drawing -------------------------------------------------------------------------------------

  override fun onDraw(canvas: Canvas) {
    super.onDraw(canvas)
    val w = width
    val h = height
    if (w <= 0 || h <= 0) return
    rect.set(0f, 0f, w.toFloat(), h.toFloat())
    val radius = PixelUtil.toPixelFromDIP(UiTheme.cardRadius)
    if (tile || (uri.isNotEmpty() && ladder.show() == Show.TILE)) {
      drawTile(canvas, w, h, radius)
      drawRim(canvas, w, h, radius)
      if (tileWords.any) CardWords.draw(canvas, tileWords, w, h)
      return
    }
    val shade = if (words.any) AuroraBitmaps.raw(context, R.drawable.aurora_card_shade) else null
    RoundClip.draw(this, canvas, rect, radius) {
      if (blurShown) blurHolder?.topLevelDrawable?.let { it.setBounds(0, 0, w, h); it.draw(canvas) }
      if (loaded) pictureHolder.topLevelDrawable?.let { it.setBounds(0, 0, w, h); it.draw(canvas) }
      if (shade != null) {
        // it reaches further up behind a name of two lines
        if (h > w && words.title.isNotEmpty()) rect.top = -0.25f * h
        else if (CardWords.isTall(words, w)) rect.top = -0.55f * h
        canvas.drawBitmap(shade, null, rect, AuroraImages.BITMAP_PAINT)
        rect.top = 0f
      }
    }
    drawRim(canvas, w, h, radius)
    if (words.any) CardWords.draw(canvas, words, w, h)
  }

  /** The hairline round the picture, inside its edge. */
  private fun drawRim(canvas: Canvas, w: Int, h: Int, radius: Float) {
    val line = PixelUtil.toPixelFromDIP(1f)
    rimPaint.strokeWidth = line
    rect.set(line / 2, line / 2, w - line / 2, h - line / 2)
    canvas.drawRoundRect(rect, radius - line / 2, radius - line / 2, rimPaint)
  }

  private fun drawTile(canvas: Canvas, w: Int, h: Int, radius: Float) {
    if (tileShaderW != w || tileShaderH != h) {
      tileShaderW = w
      tileShaderH = h
      tilePaint.shader =
        LinearGradient(0f, 0f, 0.34f * w, 0.94f * h, UiTheme.cardTileFrom, UiTheme.cardTileTo, Shader.TileMode.CLAMP)
    }
    canvas.drawRoundRect(rect, radius, radius, tilePaint)
  }

  // ---- DraweeHolder plumbing (what DraweeView does) ------------------------------------------------

  override fun verifyDrawable(who: Drawable): Boolean =
    who === pictureHolder.topLevelDrawable || who === blurHolder?.topLevelDrawable || super.verifyDrawable(who)

  override fun invalidateDrawable(drawable: Drawable) {
    if (drawable === pictureHolder.topLevelDrawable || drawable === blurHolder?.topLevelDrawable) invalidate()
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

  /** In a window, and nothing round it is hidden: the pictures are held. */
  private var seen = false

  private fun syncAttach() {
    seen = attachedToWindow && isShown
    if (seen) {
      pictureHolder.onAttach()
      blurHolder?.onAttach()
    } else {
      pictureHolder.onDetach()
      blurHolder?.onDetach()
    }
  }

  // ---- Lifecycle -----------------------------------------------------------------------------------

  /** Fabric view recycling: nothing of the old node may survive. */
  fun resetForRecycle() {
    release()
    uri = ""; headersJson = ""; sized = false; retryUri = ""; backupUri = ""; backupHeadersJson = ""; blurUri = ""
    tile = false; title = ""; sub = ""; pct = -1; going = false; tileTitle = ""
    words = CardContent(); tileWords = CardContent()
    appliedUri = null; appliedRetry = ""; appliedBackup = ""; appliedHeaders = ""; appliedBackupHeaders = ""
    appliedSized = false; appliedBlur = null; headers = null; backupHeaders = null
    ladder = CardImageLadder(false)
  }

  fun onDropped() = release()

  private fun release() {
    cancelPending()
    requestSeq++
    deferredShow = null
    loaded = false
    blurShown = false
    pictureHolder.controller = null
    blurHolder?.controller = null
  }

  private companion object {
    const val BLUR_RADIUS_DP = 1f
  }
}

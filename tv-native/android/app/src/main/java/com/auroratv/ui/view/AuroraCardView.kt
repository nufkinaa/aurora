package com.auroratv.ui.view

import android.content.Context
import android.graphics.Canvas
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.RectF
import android.graphics.RenderNode
import android.graphics.Shader
import android.graphics.drawable.Animatable
import android.graphics.drawable.Drawable
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.view.View
import com.auroratv.R
import com.auroratv.ui.UiTheme
import com.auroratv.ui.card.CardContent
import com.auroratv.ui.card.CardDecor
import com.auroratv.ui.card.CardGeometry
import com.auroratv.ui.card.CardImageLadder
import com.auroratv.ui.card.CardImageLadder.Show
import com.auroratv.ui.card.CardStamps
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
 * "AuroraCard": what a card draws. Card.tsx mounts it twice inside the card's Focusable: the ART
 * layer (blur-up, picture or titled tile, shade, words, pills, bar) and the FOCUS layer (brighten,
 * shade, ✕) as the Focusable's overlay, whose alpha is the ring's.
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
  /** "none" | "poster" | "frame" — which strip to draw over the picture. */
  var shade = "none"
  var brighten = false
  /** No picture at all (Card.tsx `!src`): the tile. */
  var tile = false

  // The words, pills and bar: drawn by React Native's own views used as stamps (CardStamps), once
  // per content, into a RenderNode shared by every card that shows the same (DecorNodes).
  var decorJson = ""
  var textMode = ""
  var t1 = ""
  var t2 = ""
  var t3 = ""
  var raised = false
  var tagNew = false
  var tagKind = ""
  var pct = -1
  var frameBar = false
  var tileTitle = ""
  var xGlyph = false
  private var content = CardContent()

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
  private val blurHolder: DraweeHolder<GenericDraweeHierarchy> =
    DraweeHolder.create(AuroraImages.hierarchy(context, ScalingUtils.ScaleType.CENTER_CROP, 0), context)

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
  private val brightenPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = UiTheme.cardBrighten }
  private val tilePaint = Paint(Paint.ANTI_ALIAS_FLAG)
  private var tileShaderW = 0
  private var tileShaderH = 0
  private var attachedToWindow = false

  init {
    isFocusable = false
    isClickable = false
    importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
    pictureHolder.topLevelDrawable?.callback = this
    blurHolder.topLevelDrawable?.callback = this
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
    content = CardContent(textMode, t1, t2, t3, raised, tagNew, tagKind, pct, frameBar, tileTitle, xGlyph)
    invalidate()
  }

  /** A new address: the ladder and the blur start over. */
  private fun restartPicture() {
    cancelPending()
    ladder = CardImageLadder(hasBackup = backupUri.isNotEmpty())
    loaded = false
    blurShown = blurUri.isNotEmpty()
    if (blurShown && blurHolder.controller == null) submitBlur()
    submit()
  }

  private fun submitBlur() {
    if (blurUri.isEmpty() || loaded) {
      blurHolder.controller = null
      blurShown = false
      return
    }
    val req = AuroraImages.request(AuroraImages.uriOf(context, blurUri), null, null, BLUR_RADIUS_DP)
    blurHolder.controller =
      Fresco.newDraweeControllerBuilder()
        .setImageRequest(req)
        .setAutoPlayAnimations(true)
        .setOldController(blurHolder.controller)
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
    blurHolder.controller = null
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
    val inner = PixelUtil.toPixelFromDIP(UiTheme.cardRadius - 1f) // inside the card's 1 dp border
    // not merely "no uri": the focus layer has none, and must not paint the tile over the art
    val showTile = tile || (uri.isNotEmpty() && ladder.show() == Show.TILE)
    val decor = if (decorJson.isEmpty()) null else CardDecor.of(decorJson)
    if (showTile) {
      drawTile(canvas, w, h, radius)
      if (decor != null && content.tileTitle.isNotEmpty()) drawDecor(canvas, decor, w, h, tileOnly = true)
    } else {
      if (blurShown) {
        blurHolder.topLevelDrawable?.let { d ->
          d.setBounds(0, 0, w, h)
          RoundClip.draw(this, canvas, rect, inner) { d.draw(canvas) }
        }
      }
      if (loaded) {
        pictureHolder.topLevelDrawable?.let { d ->
          d.setBounds(0, 0, w, h)
          RoundClip.draw(this, canvas, rect, inner) { d.draw(canvas) }
        }
      }
    }
    if (brighten) canvas.drawRoundRect(rect, radius, radius, brightenPaint)
    shadeBitmap(shade)?.let { bmp ->
      RoundClip.draw(this, canvas, rect, radius) { canvas.drawBitmap(bmp, null, rect, AuroraImages.BITMAP_PAINT) }
    }
    if (decor != null && content.hasDecor) drawDecor(canvas, decor, w, h, tileOnly = false)
  }

  // ---- the words, pills and bar, in paint order -----------------------------------------------

  private fun drawDecor(canvas: Canvas, d: CardDecor, w: Int, h: Int, tileOnly: Boolean) {
    val rtl = layoutDirection == LAYOUT_DIRECTION_RTL
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && canvas.isHardwareAccelerated) {
      val key = DecorNodes.key(d, content, w, h, rtl, tileOnly)
      // A cached node can come back EMPTY: Android frees the display list of a RenderNode that no
      // parent draws any more. Such a one is recorded again.
      val node = DecorNodes.get(key)?.takeIf { it.hasDisplayList() }
        ?: DecorNodes.record(key, w, h) { c -> paintDecor(c, d, w, h, rtl, tileOnly) }
      canvas.drawRenderNode(node)
    } else {
      paintDecor(canvas, d, w, h, rtl, tileOnly)
    }
  }

  private fun paintDecor(canvas: Canvas, d: CardDecor, w: Int, h: Int, rtl: Boolean, tileOnly: Boolean) {
    val st = CardStamps.of(context, d)
    val s = PixelUtil.getDisplayMetricDensity().toDouble()
    val root = CardGeometry.root(w, h)
    val wdp = w / s
    val hdp = h / s
    val c = content
    if (tileOnly) {
      val fb = d.fallbackCentre
      val sp = st.fallbackText.spannable(c.tileTitle)
      val m = st.fallbackText.measure(sp, CardGeometry.atMostPx(wdp - fb.pl - fb.pr, s), false, rtl)
      val n = CardGeometry.centred(root, 0.0, 0.0, wdp, hdp, fb.pl, m[0], m[1], s)
      st.fallbackText.draw(canvas, sp, n[1].box, rtl)
      return
    }
    if (c.mode == "label" || c.mode == "labelEp" || c.mode == "labelMeta" || c.mode == "frame" || c.mode == "frameEp") {
      val frame = c.mode.startsWith("frame")
      val box = if (frame) d.frameLabel else if (c.raised) d.labelRaised else d.label
      val parts = ArrayList<Pair<CardStamps.TextStamp, String>>()
      when (c.mode) {
        "label" -> parts.add(st.labelText to c.t1)
        "labelEp" -> {
          parts.add(st.labelSub to c.t1)
          parts.add(st.labelText to c.t2)
        }
        "labelMeta" -> {
          parts.add(st.labelText to c.t1)
          parts.add(st.labelMeta to c.t2)
          if (c.t3.isNotEmpty()) parts.add(st.labelMeta to c.t3)
        }
        else -> {
          parts.add(st.frameTitle to c.t1)
          if (c.mode == "frameEp") parts.add(st.frameSub to c.t2)
          if (c.t3.isNotEmpty()) parts.add(st.frameMeta to c.t3)
        }
      }
      val left = box.left ?: 0.0
      val right = box.right ?: 0.0
      val widthPx = ((wdp - left - right) * s).toFloat()
      val spans = parts.map { (stamp, text) -> stamp.spannable(text) }
      val lines = parts.mapIndexed { i, (stamp, _) -> CardGeometry.Line(stamp.measure(spans[i], widthPx, true, rtl)[1], stamp.st.marginTop) }
      val nodes = CardGeometry.stack(root, wdp, hdp, left, right, box.bottom ?: 0.0, lines, s)
      parts.forEachIndexed { i, (stamp, _) -> stamp.draw(canvas, spans[i], nodes[i + 1].box, rtl) }
    }
    if (c.tagNew) {
      val b = d.newPill
      val sp = st.newText.spannable("NEW")
      val avail = (b.maxWidth ?: wdp) - b.pl - b.pr - 2 * b.borderWidth
      val m = st.newText.measure(sp, CardGeometry.atMostPx(avail, s), false, rtl)
      val n = CardGeometry.pill(root, wdp, b.top ?: 0.0, b.left ?: 0.0, null, m[0] / s, m[1] / s, b.pt, b.pr, b.pb, b.pl, b.borderWidth, s)
      st.drawBox(canvas, "new", n[0].box)
      st.newText.draw(canvas, sp, n[1].box, rtl)
    }
    if (c.tagKind == "film" || c.tagKind == "series") {
      val b = if (c.tagKind == "series") d.seriesPill else d.filmPill
      val n = CardGeometry.pill(root, wdp, b.top ?: 0.0, b.left, b.right ?: 0.0, d.iconSize, d.iconSize, b.pt, b.pr, b.pb, b.pl, b.borderWidth, s)
      st.drawBox(canvas, c.tagKind, n[0].box)
      st.drawIcon(canvas, c.tagKind, n[1].box)
    }
    // last: over the label's shadow
    if (c.pct >= 0) {
      val t = if (c.frameBar) d.progressFrame else d.progress
      val hd = d.progressHead
      val n = CardGeometry.progress(
        root, wdp, hdp, t.left ?: 0.0, t.right ?: 0.0, t.bottom ?: 0.0, t.height ?: 0.0,
        c.pct.coerceIn(0, 100), hd.right ?: 0.0, hd.top ?: 0.0, hd.width ?: 0.0, hd.height ?: 0.0, s,
      )
      st.drawProgress(canvas, c.frameBar, n.map { it.box })
    }
    if (c.xGlyph) {
      val b = d.remove
      val bw = b.width ?: 30.0
      val bh = b.height ?: 30.0
      val sp = st.removeGlyph.spannable("✕")
      val m = st.removeGlyph.measure(sp, CardGeometry.atMostPx(bw, s), false, rtl)
      val n = CardGeometry.centred(root, wdp - (b.right ?: 0.0) - bw, b.top ?: 0.0, bw, bh, 0.0, m[0], m[1], s)
      st.drawBox(canvas, "remove", n[0].box)
      st.removeGlyph.draw(canvas, sp, n[1].box, rtl)
    }
  }

  /** The recorded decors, least recently used out first. Any number of cards may draw one. */
  @androidx.annotation.RequiresApi(Build.VERSION_CODES.Q)
  private object DecorNodes {
    private const val MAX = 96
    private val map =
      object : LinkedHashMap<String, RenderNode>(MAX, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, RenderNode>?): Boolean = size > MAX
      }

    fun key(d: CardDecor, c: CardContent, w: Int, h: Int, rtl: Boolean, tileOnly: Boolean): String {
      val fs = android.content.res.Resources.getSystem().configuration.fontScale
      val part = if (tileOnly) "tile|${c.tileTitle}" else c.copy(tileTitle = "").toString()
      return "${System.identityHashCode(d)}|$w|$h|$rtl|${PixelUtil.getDisplayMetricDensity()}|$fs|$part"
    }

    fun get(key: String): RenderNode? = map[key]

    fun record(key: String, w: Int, h: Int, draw: (Canvas) -> Unit): RenderNode {
      val node = RenderNode("AuroraCardDecor")
      node.setPosition(0, 0, w, h)
      node.clipToBounds = false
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

  private fun drawTile(canvas: Canvas, w: Int, h: Int, radius: Float) {
    if (tileShaderW != w || tileShaderH != h) {
      tileShaderW = w
      tileShaderH = h
      tilePaint.shader =
        LinearGradient(0f, 0f, 0.34f * w, 0.94f * h, UiTheme.cardTileFrom, UiTheme.cardTileTo, Shader.TileMode.CLAMP)
    }
    canvas.drawRoundRect(rect, radius, radius, tilePaint)
  }

  private fun shadeBitmap(kind: String) =
    when (kind) {
      "poster" -> AuroraBitmaps.raw(context, R.drawable.aurora_card_shade_v)
      "frame" -> AuroraBitmaps.raw(context, R.drawable.aurora_card_frame_shade)
      else -> null
    }

  // ---- DraweeHolder plumbing (what DraweeView does) ------------------------------------------------

  override fun verifyDrawable(who: Drawable): Boolean =
    who === pictureHolder.topLevelDrawable || who === blurHolder.topLevelDrawable || super.verifyDrawable(who)

  override fun invalidateDrawable(drawable: Drawable) {
    if (drawable === pictureHolder.topLevelDrawable || drawable === blurHolder.topLevelDrawable) invalidate()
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
      pictureHolder.onAttach()
      blurHolder.onAttach()
    } else {
      pictureHolder.onDetach()
      blurHolder.onDetach()
    }
  }

  // ---- Lifecycle -----------------------------------------------------------------------------------

  /** Fabric view recycling: nothing of the old node may survive. */
  fun resetForRecycle() {
    release()
    uri = ""; headersJson = ""; sized = false; retryUri = ""; backupUri = ""; backupHeadersJson = ""; blurUri = ""
    shade = "none"; brighten = false; tile = false
    decorJson = ""; textMode = ""; t1 = ""; t2 = ""; t3 = ""; raised = false; tagNew = false; tagKind = ""
    pct = -1; frameBar = false; tileTitle = ""; xGlyph = false; content = CardContent()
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
    blurHolder.controller = null
  }

  private companion object {
    const val BLUR_RADIUS_DP = 1f
  }
}

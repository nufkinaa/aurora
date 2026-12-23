package com.auroratv.ui.view

import android.content.Context
import android.graphics.Canvas
import android.graphics.Rect
import android.media.AudioManager
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.view.KeyEvent
import android.view.View
import android.view.ViewGroup
import com.auroratv.ui.TvCanvas
import com.auroratv.ui.UiTheme
import com.auroratv.ui.anim.AuroraClock
import com.auroratv.ui.anim.AuroraDriver
import com.auroratv.ui.anim.AuroraSpring
import com.auroratv.ui.anim.AuroraTiming
import com.auroratv.ui.focus.AuroraRingRegistry
import com.facebook.react.R
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.ReactContext
import com.facebook.react.bridge.ReadableArray
import com.facebook.react.uimanager.BackgroundStyleApplicator
import com.facebook.react.uimanager.LengthPercentage
import com.facebook.react.uimanager.LengthPercentageType
import com.facebook.react.uimanager.PixelUtil
import com.facebook.react.uimanager.style.BorderRadiusProp
import com.facebook.react.uimanager.style.LogicalEdge
import com.facebook.react.views.view.ReactViewGroup
import java.lang.ref.WeakReference
import kotlin.math.min

/**
 * "AuroraFocusable": everything on the TV that takes focus. Around its React children, which Yoga
 * places, it draws the wash under them, the ring over them (or, for a `light` element, a gap and a
 * ring outside its box) and drives the alpha of the `focusOverlay` child. The ring's fade and the
 * scale start in the frame Android moves focus, without JS.
 *
 * The decorations are children of this view too, but not React's: AuroraFocusableManager keeps the
 * two apart by [rnOffset].
 */
class AuroraFocusableView(context: Context) : ReactViewGroup(context) {

  // ---- props (src/specs/AuroraFocusableNativeComponent.ts); applyProps() after each transaction ----
  var ringKind = "white"
  var ringWidth = 0.0
  var ringColor = 0
  var ringRadius = 0.0
  var shadowOffsetX = 0.0
  var shadowOffsetY = 0.0
  var shadowBlur = 0.0
  var shadowSpread = 0.0
  var shadowColor = 0
  var light = false
  var lightRingColor = 0
  var lightGapColor = 0
  var highlightColor: Int? = null
  var scaleTo = 1.0
  var noScale = false
  var edgeLeft = false
  var edgeRight = false
  var hasPress = true
  var hasLongPress = false
  var holdLeft = false
    set(v) {
      field = v
      nextFocusLeftId = if (v) id else View.NO_ID
    }
  var focusDisabled = false
    set(v) {
      field = v
      isFocusable = !v
      descendantFocusability = if (v) FOCUS_BLOCK_DESCENDANTS else FOCUS_BEFORE_DESCENDANTS
    }
  /** The element's own `boxShadow`, when [layers] draws it in a [ShadowLayer]. */
  var ownShadows: ReadableArray? = null

  /** Hardware layers for the shadows and for a card at rest: only when drawn 1:1. */
  val layers = TvCanvas.drawnOneToOne(context)

  // ---- decorations ----------------------------------------------------------------------------
  private var ownShadow: ShadowLayer? = null
  private var highlight: ReactViewGroup? = null
  /** The plain ring, from the screen's pool, while lit or fading. */
  private var ringUnit: SharedRing.Unit? = null
  private var gap: ReactViewGroup? = null
  private var lightRing: ReactViewGroup? = null
  private var lightShadow: ShadowLayer? = null
  /** The `focusOverlay` child, found by its nativeID. */
  private var overlay: View? = null
  /** How many of the children are React's (the manager counts). */
  var rnChildCount = 0

  // ---- animation ------------------------------------------------------------------------------
  /** Heading to lit (or there). */
  private var lit = false
  private var ringValue = 0.0
  private var springValue = 0.0
  private var timing: AuroraTiming? = null
  private var spring: AuroraSpring? = null
  private val ringDriver = object : AuroraDriver {
    override fun step(frameTimeNanos: Long): Boolean {
      val d = timing ?: return true
      ringValue = d.step(frameTimeNanos, ringValue)
      applyRing()
      if (d.finished) {
        timing = null
        if (ringValue == 0.0 && !lit) detachRing()
        syncLayer()
      }
      return d.finished
    }
  }
  private val springDriver = object : AuroraDriver {
    override fun step(frameTimeNanos: Long): Boolean {
      val d = spring ?: return true
      springValue = d.step(frameTimeNanos, springValue)
      applySpring()
      if (d.finished) {
        spring = null
        syncLayer()
      }
      return d.finished
    }
  }

  /** How far the element is down under OK, 0..1. Drawn here, so it never waits for JavaScript. */
  private var downValue = 0.0
  private var down: AuroraTiming? = null
  /** Let go before it was all the way down: a tap shorter than the way still shows. */
  private var upAfter = false
  private val downDriver = object : AuroraDriver {
    override fun step(frameTimeNanos: Long): Boolean {
      val d = down ?: return true
      downValue = d.step(frameTimeNanos, downValue)
      applySpring()
      if (!d.finished) return false
      down = null
      if (upAfter) goUp()
      return down == null
    }
  }

  // ---- press / preferred focus ----------------------------------------------------------------
  private val main = Handler(Looper.getMainLooper())
  private var pressed = false
  private var longSent = false
  private val longPressRunnable = Runnable {
    if (!pressed) return@Runnable
    longSent = true
    goUp()
    emit("topLongPress")
  }
  private var preferredArmed = false
  private var preferredDisarmed = false
  private val disarmRunnable = Runnable { preferredDisarmed = true }

  init {
    isFocusable = true
    descendantFocusability = FOCUS_BEFORE_DESCENDANTS
    // the light ring and the shadows draw outside the box
    clipChildren = false
    clipToPadding = false
  }

  // ---- props → decorations --------------------------------------------------------------------

  /** Called by the manager after every props transaction. */
  fun applyProps() {
    val os = ownShadows
    if (os != null && os.size() > 0) {
      val s = ownShadow ?: ShadowLayer(context).also {
        ownShadow = it
        super.addView(it, 0)
        setWillNotDraw(false) // draw() must run: it paints the shadow
      }
      s.set(os, BackgroundStyleApplicator.getBorderRadius(this, BorderRadiusProp.BORDER_RADIUS))
      s.show(1f)
    } else {
      ownShadow = drop(ownShadow)
    }

    val wash = highlightColor
    if (wash != null) {
      val h = highlight ?: decoration().also {
        highlight = it
        super.addView(it, if (ownShadow != null) 1 else 0)
      }
      BackgroundStyleApplicator.setBackgroundColor(h, wash)
      BackgroundStyleApplicator.setBorderRadius(h, BorderRadiusProp.BORDER_RADIUS, dp(ringRadius))
    } else {
      highlight = drop(highlight)
    }

    if (light) {
      detachRing()
      val g = gap ?: decoration().also {
        gap = it
        super.addView(it)
      }
      border(g, LIGHT_GAP, lightGapColor, ringRadius + LIGHT_GAP)
      val r = lightRing ?: decoration().also {
        if (layers) {
          lightShadow = ShadowLayer(context)
          super.addView(lightShadow)
        }
        lightRing = it
        super.addView(it)
      }
      border(r, LIGHT_RING, lightRingColor, ringRadius + LIGHT_GAP + LIGHT_RING)
      shadow(r, lightShadow, ringRadius + LIGHT_GAP + LIGHT_RING)
    } else {
      gap = drop(gap)
      lightRing = drop(lightRing)
      lightShadow = drop(lightShadow)
      if (ringKind == "none") detachRing() else ringUnit?.let { styleRing(it) }
    }
    layoutDecorations()
    applyRing()
    applySpring()
    syncLayer()
  }

  private fun <T : View> drop(v: T?): T? {
    if (v != null) super.removeView(v)
    return null
  }

  private fun decoration(): ReactViewGroup =
    ReactViewGroup(context).apply {
      isFocusable = false
      isClickable = false
      importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
      setOpacityIfPossible(ringValue.toFloat())
    }

  private fun dp(v: Double) = LengthPercentage(v.toFloat(), LengthPercentageType.POINT)

  private fun border(v: View, width: Double, color: Int, radius: Double) {
    BackgroundStyleApplicator.setBorderWidth(v, LogicalEdge.ALL, width.toFloat())
    BackgroundStyleApplicator.setBorderColor(v, LogicalEdge.ALL, color)
    BackgroundStyleApplicator.setBorderRadius(v, BorderRadiusProp.BORDER_RADIUS, dp(radius))
  }

  /** The ring's drop shadow, in its layer or (on a scaled panel) on the ring itself. */
  private fun shadow(ring: View, layer: ShadowLayer?, radius: Double) {
    val m = Arguments.createMap()
    m.putDouble("offsetX", shadowOffsetX)
    m.putDouble("offsetY", shadowOffsetY)
    m.putDouble("blurRadius", shadowBlur)
    m.putDouble("spreadDistance", shadowSpread)
    m.putInt("color", shadowColor)
    m.putBoolean("inset", false)
    val shadows = Arguments.createArray().apply { pushMap(m) }
    if (layer != null) layer.set(shadows, dp(radius)) else BackgroundStyleApplicator.setBoxShadow(ring, shadows)
  }

  /** The element's own shadow goes UNDER its background: painted here, and skipped as a child. */
  override fun draw(canvas: Canvas) {
    ownShadow?.let { super.drawChild(canvas, it, drawingTime) }
    super.draw(canvas)
  }

  override fun drawChild(canvas: Canvas, child: View, drawingTime: Long): Boolean =
    child !== ownShadow && super.drawChild(canvas, child, drawingTime)

  // ---- the React children ---------------------------------------------------------------------

  /** How many decorations sit before them. */
  fun rnOffset() = (if (ownShadow != null) 1 else 0) + (if (highlight != null) 1 else 0)

  fun removeRnChildren() {
    val off = rnOffset()
    while (rnChildCount > 0) {
      super.removeViewAt(off)
      rnChildCount--
    }
  }

  override fun onViewAdded(child: View) {
    super.onViewAdded(child)
    if (child is AuroraCardView && !isCard) {
      isCard = true
      syncLayer()
    }
    if (child.getTag(R.id.view_tag_native_id) == OVERLAY_ID) {
      overlay = child
      fade(child)
    }
  }

  override fun onViewRemoved(child: View) {
    super.onViewRemoved(child)
    if (child === overlay) overlay = null
  }

  // ---- layout of the decorations --------------------------------------------------------------

  override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) {
    super.onLayout(changed, l, t, r, b)
    layoutDecorations()
    if (tooSmall && r > l && b > t) {
      tooSmall = false
      if (!isFocused && rootView.findFocus() == null) requestFocus()
    }
  }

  /** They sit in the PADDING box, inside the element's own border, as an absolute child in Yoga does. */
  private fun layoutDecorations() {
    val w = width
    val h = height
    if (w == 0 && h == 0) return
    val l = borderPx(LogicalEdge.LEFT, LogicalEdge.START, LogicalEdge.HORIZONTAL)
    val t = borderPx(LogicalEdge.TOP, LogicalEdge.BLOCK_START, LogicalEdge.VERTICAL)
    val r = w - borderPx(LogicalEdge.RIGHT, LogicalEdge.END, LogicalEdge.HORIZONTAL)
    val b = h - borderPx(LogicalEdge.BOTTOM, LogicalEdge.BLOCK_END, LogicalEdge.VERTICAL)
    ownShadow?.place(0, 0, w, h)
    highlight?.layout(l, t, r, b)
    ringUnit?.let {
      it.ring.layout(l, t, r, b)
      it.shadow?.place(l, t, r, b)
    }
    val g = px(LIGHT_GAP)
    gap?.layout(l - g, t - g, r + g, b + g)
    val o = px(LIGHT_GAP + LIGHT_RING)
    lightRing?.layout(l - o, t - o, r + o, b + o)
    lightShadow?.place(l - o, t - o, r + o, b + o)
  }

  /** The element's own border on one edge, px. */
  private fun borderPx(vararg edges: LogicalEdge): Int {
    for (e in edges) BackgroundStyleApplicator.getBorderWidth(this, e)?.let { return px(it.toDouble()) }
    return px((BackgroundStyleApplicator.getBorderWidth(this, LogicalEdge.ALL) ?: return 0).toDouble())
  }

  /** Yoga's pixel grid: half up. */
  private fun px(dp: Double): Int = Math.floor(PixelUtil.toPixelFromDIP(dp.toFloat()).toDouble() + 0.5).toInt()

  // ---- drawing the two values -----------------------------------------------------------------

  private fun applyRing() {
    highlight?.let { fade(it) }
    ringUnit?.let {
      fade(it.ring)
      it.shadow?.show(ringValue.toFloat())
    }
    gap?.let { fade(it) }
    lightRing?.let { fade(it) }
    lightShadow?.show(ringValue.toFloat())
    overlay?.let { fade(it) }
  }

  private fun fade(v: View) {
    if (v is ReactViewGroup) v.setOpacityIfPossible(ringValue.toFloat()) else v.alpha = ringValue.toFloat()
  }

  private fun applySpring() {
    if (noScale && downValue == 0.0 && scaleX == 1f) return
    val s = (if (noScale) 1.0 else 1 + (scaleTo - 1) * springValue) * (1 - downDepth() * downValue)
    scaleX = s.toFloat()
    scaleY = s.toFloat()
  }

  /** The same few dp for a small button and for a line across the screen. */
  private fun downDepth(): Double {
    val w = PixelUtil.toDIPFromPixel(width.toFloat())
    return if (w <= 0f) 0.0 else min(DOWN_MOST, DOWN_DP / w)
  }

  private fun goDown() {
    upAfter = false
    down = AuroraTiming(UiTheme.pressFrames, 1.0)
    AuroraClock.add(downDriver)
  }

  private fun goUp() {
    upAfter = false
    if (downValue == 0.0 && down == null) return
    down = AuroraTiming(UiTheme.releaseFrames, 0.0)
    AuroraClock.add(downDriver)
  }

  // ---- a card at rest is one hardware layer ---------------------------------------------------
  // Dark and still, it draws nothing outside its box, so Android can composite one picture instead of
  // some twenty drawing steps on every frame of a slide. A lit or moving one cannot: a layer clips
  // to the box and would cut the ring's shadow.

  private var isCard = false

  /** It has just come on the screen: its layer comes later ([RestLayers]). */
  private var justCame = false

  /** Asks the view's REAL layer type: React Native resets it at the end of every props transaction. */
  private fun syncLayer() {
    if (!layers || !isCard || !isAttachedToWindow) return
    val resting = !isFocused && timing == null && spring == null && ringValue == 0.0 && springValue == 0.0
    if (resting && justCame) return
    if (resting != (layerType == LAYER_TYPE_HARDWARE)) {
      setLayerType(if (resting) LAYER_TYPE_HARDWARE else LAYER_TYPE_NONE, null)
    }
  }

  /** True = its layer was made now. */
  fun rest(): Boolean {
    justCame = false
    val was = layerType
    syncLayer()
    return was != layerType
  }

  // ---- the shared ring ------------------------------------------------------------------------

  private fun attachRing() {
    if (light || ringKind == "none" || ringUnit != null) return
    val make = { SharedRing.Unit(decoration(), if (layers) ShadowLayer(context) else null) }
    SharedRing.evictable(context)?.owner?.get()?.takeIf { it !== this }?.detachRing()
    var u = SharedRing.acquire(context, make)
    // a unit another parent still holds must never be added here (addView throws): take the next
    while (!letGo(u)) {
      SharedRing.discard(u)
      u = SharedRing.acquire(context, make)
    }
    ringUnit = u
    u.owner = WeakReference(this)
    u.shadow?.let { super.addView(it) }
    super.addView(u.ring)
    styleRing(u)
    layoutDecorations()
    applyRing()
  }

  private fun detachRing() {
    val u = ringUnit ?: return
    ringUnit = null
    u.owner = null
    // a screen in an exit transition keeps its removed children until the transition ends
    if (letGo(u)) SharedRing.release(context, u) else SharedRing.discard(u)
  }

  /** Take the unit's views off whatever holds them; true when both are free. */
  private fun letGo(u: SharedRing.Unit): Boolean {
    for (v in listOfNotNull(u.shadow, u.ring)) {
      (v.parent as? ViewGroup)?.let { p -> if (p === this) super.removeView(v) else p.removeView(v) }
    }
    return u.ring.parent == null && u.shadow?.parent == null
  }

  private fun styleRing(u: SharedRing.Unit) {
    val sig = "$ringWidth|$ringColor|$ringRadius|$shadowOffsetX|$shadowOffsetY|$shadowBlur|$shadowSpread|$shadowColor"
    if (u.signature == sig) return
    u.signature = sig
    border(u.ring, ringWidth, ringColor, ringRadius)
    shadow(u.ring, u.shadow, ringRadius)
  }

  // ---- lit / dark -----------------------------------------------------------------------------

  fun isLit() = lit

  private fun turnRing(on: Boolean) {
    lit = on
    if (on) attachRing()
    val to = if (on) 1.0 else 0.0
    timing = AuroraTiming(UiTheme.ringFrames, to)
    AuroraClock.add(ringDriver)
    spring = AuroraSpring(UiTheme.focusSpring, to)
    AuroraClock.add(springDriver)
    syncLayer()
  }

  /** Another element took the ring: fade out. */
  fun ringLostToClaim() = turnRing(false)

  /** Still focused, but a focus blip's claim faded it (AuroraRingRegistry). */
  fun relight() {
    AuroraRingRegistry.claim(this)
    turnRing(true)
  }

  // ---- focus ----------------------------------------------------------------------------------

  /** React Native's own focus events would reach JS beside ours, for nothing. */
  override fun setOnFocusChangeListener(l: OnFocusChangeListener?) {
    if (l != null && l.javaClass.name.endsWith("BaseVMFocusChangeListener")) return
    super.setOnFocusChangeListener(l)
  }

  override fun onFocusChanged(gainFocus: Boolean, direction: Int, previouslyFocusedRect: Rect?) {
    super.onFocusChanged(gainFocus, direction, previouslyFocusedRect)
    if (gainFocus) {
      AuroraRingRegistry.claim(this)
      turnRing(true)
      if (preferredArmed) {
        preferredDisarmed = true
        main.removeCallbacks(disarmRunnable)
      }
    } else {
      AuroraRingRegistry.release(this)
      turnRing(false)
      cancelPress()
    }
    emit("topFocusChange") {
      putBoolean("focused", gainFocus)
      putBoolean("edgeLeft", edgeLeft)
      putBoolean("edgeRight", edgeRight)
    }
  }

  /** When it asked for the focus, before it was on the screen. */
  private var claimAt = 0L

  /** It got the focus before it had a size. A page that was made hidden is laid out empty first, and Android
   *  takes the focus from a view without a size: it is given back with the size, if nobody else has it. */
  private var tooSmall = false

  /**
   * hasTVPreferredFocus, honoured once: disarmed by the first focus or after a moment, so a prop
   * applied again can never pull focus back (react-native-tvos#670). A page made ahead (prefetch.ts)
   * asks while another one is on the screen: it gets the focus as it comes on.
   */
  fun setPreferredFocus(wants: Boolean) {
    hasTVPreferredFocus = wants
    if (!wants || preferredArmed || preferredDisarmed) return
    preferredArmed = true
    isFocusable = !focusDisabled
    isFocusableInTouchMode = true
    claimAt = ++claims
    if (isAttachedToWindow) claim()
  }

  private fun claim() {
    val mine = claimAt
    claimAt = 0L
    // (of several that come on together, the one that asked last)
    val now = SystemClock.uptimeMillis()
    if ((mine > claimed || now - claimedAt > TOGETHER_MS) && !underMenu()) {
      claimed = mine
      claimedAt = now
      tooSmall = requestFocus() && width == 0
    }
    main.postDelayed(disarmRunnable, PREFERRED_DISARM_MS)
  }

  /** The menu is open over this element's page and has the focus: a page that fills up behind it takes nothing. */
  private fun underMenu(): Boolean {
    val menu = parents(rootView.findFocus()).firstOrNull { it is AuroraRailPanelView } ?: return false
    return parents(this).any { it === menu.parent }
  }

  private fun parents(v: View?) = generateSequence(v?.parent) { it.parent }

  // ---- the arrows ------------------------------------------------------------------------------

  /**
   * LEFT at the left edge (it opens the menu) and RIGHT at the right one (it leaves the menu, or opens the
   * page's panel) move no focus, so JS is told as the key goes down. React Native tells it as the key comes
   * up, 60 to 250 ms later, and of one held longer only as "longLeft".
   */
  private fun tellEdge(keyCode: Int) {
    val left = keyCode == KeyEvent.KEYCODE_DPAD_LEFT && edgeLeft
    if (!left && !(keyCode == KeyEvent.KEYCODE_DPAD_RIGHT && edgeRight)) return
    val next = focusSearch(if (left) FOCUS_LEFT else FOCUS_RIGHT)
    if (next != null && next !== this) return
    // (as ReactAndroidHWInputDeviceHelper does)
    (context as? ReactContext)?.emitDeviceEvent("onHWKeyEvent", Arguments.createMap().apply {
      putString("eventType", if (left) "left" else "right")
      putInt("eventKeyAction", KeyEvent.ACTION_DOWN)
    })
  }

  // ---- OK: a press on release, or a long press while held -------------------------------------

  override fun onKeyDown(keyCode: Int, event: KeyEvent): Boolean {
    if (!isConfirm(keyCode)) {
      if (event.repeatCount == 0) tellEdge(keyCode)
      return super.onKeyDown(keyCode, event)
    }
    if (event.repeatCount == 0) {
      pressed = true
      longSent = false
      if (hasPress || hasLongPress) goDown()
      main.removeCallbacks(longPressRunnable)
      if (hasLongPress) main.postDelayed(longPressRunnable, LONG_PRESS_MS)
    }
    return true
  }

  override fun onKeyUp(keyCode: Int, event: KeyEvent): Boolean {
    if (!isConfirm(keyCode)) return super.onKeyUp(keyCode, event)
    val wasPressed = pressed
    cancelPress()
    if (wasPressed && !longSent && hasPress) {
      try {
        (context.getSystemService(Context.AUDIO_SERVICE) as? AudioManager)?.playSoundEffect(AudioManager.FX_KEY_CLICK)
      } catch (_: Throwable) {}
      emit("topPress")
    }
    return true
  }

  private fun isConfirm(keyCode: Int) = keyCode == KeyEvent.KEYCODE_DPAD_CENTER || keyCode == KeyEvent.KEYCODE_ENTER

  private fun cancelPress() {
    if (pressed && !longSent) {
      if (down != null) upAfter = true else goUp()
    }
    pressed = false
    main.removeCallbacks(longPressRunnable)
  }

  // ---- lifecycle ------------------------------------------------------------------------------

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    if (layers && isCard) {
      justCame = true
      RestLayers.add(this)
    }
    if (claimAt > 0L) claim()
  }

  override fun onDetachedFromWindow() {
    super.onDetachedFromWindow()
    RestLayers.remove(this)
    AuroraRingRegistry.release(this)
    cancelPress()
    // A page that fades out is drawn without its window; there a layer is made by the processor
    // (14 ms a card on a Mi TV, all of them in the first frame of the way to the next page).
    if (layerType == LAYER_TYPE_HARDWARE) setLayerType(LAYER_TYPE_NONE, null)
  }

  fun onDropped() {
    detachRing()
    timing = null
    spring = null
    down = null
    upAfter = false
    AuroraClock.remove(downDriver)
    AuroraClock.remove(ringDriver)
    AuroraClock.remove(springDriver)
    cancelPress()
    main.removeCallbacks(disarmRunnable)
    AuroraRingRegistry.release(this)
  }

  /** Fabric is about to hand this view to another element: nothing of the old one may survive. */
  fun resetForRecycle() {
    onDropped()
    lit = false
    ringValue = 0.0
    springValue = 0.0
    downValue = 0.0
    scaleX = 1f
    scaleY = 1f
    translationY = 0f
    // ReactViewGroup.recycleView removes every child; forget ours
    ownShadow = null
    highlight = null
    gap = null
    lightRing = null
    lightShadow = null
    overlay = null
    rnChildCount = 0
    isCard = false
    if (layers) setLayerType(LAYER_TYPE_NONE, null)
    justCame = false
    claimAt = 0L
    tooSmall = false
    preferredArmed = false
    preferredDisarmed = false
    ringKind = "white"; ringWidth = 0.0; ringColor = 0; ringRadius = 0.0
    shadowOffsetX = 0.0; shadowOffsetY = 0.0; shadowBlur = 0.0; shadowSpread = 0.0; shadowColor = 0
    light = false; lightRingColor = 0; lightGapColor = 0; highlightColor = null; ownShadows = null
    scaleTo = 1.0; noScale = false; edgeLeft = false; edgeRight = false
    hasPress = true; hasLongPress = false; holdLeft = false; focusDisabled = false
  }

  private companion object {
    const val OVERLAY_ID = "aurora:overlay"
    // Focusable.tsx LIGHT_GAP, LIGHT_RING
    const val LIGHT_GAP = 3.0
    const val LIGHT_RING = 4.0
    // how far OK pushes an element in: this many dp of its width, a small one at most this share
    const val DOWN_DP = 7.0
    const val DOWN_MOST = 0.06
    // as Pressable's
    const val LONG_PRESS_MS = 500L
    const val PREFERRED_DISARM_MS = 600L
    const val TOGETHER_MS = 100L
    var claims = 0L
    var claimed = 0L
    var claimedAt = 0L
  }
}

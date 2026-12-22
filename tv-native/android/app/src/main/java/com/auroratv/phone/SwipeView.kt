package com.auroratv.phone

import android.animation.Animator
import android.animation.AnimatorListenerAdapter
import android.animation.ValueAnimator
import android.content.Context
import android.os.Build
import android.view.HapticFeedbackConstants
import android.view.MotionEvent
import android.view.VelocityTracker
import android.view.View
import android.view.ViewConfiguration
import android.view.ViewTreeObserver
import android.view.animation.PathInterpolator
import com.auroratv.ui.view.emit
import com.auroratv.ui.view.withEvents
import com.facebook.react.R
import com.facebook.react.module.annotations.ReactModule
import com.facebook.react.uimanager.PixelUtil
import com.facebook.react.uimanager.ThemedReactContext
import com.facebook.react.uimanager.annotations.ReactProp
import com.facebook.react.uimanager.events.NativeGestureUtil
import com.facebook.react.uimanager.util.ReactFindViewUtil
import com.facebook.react.views.view.ReactViewGroup
import com.facebook.react.views.view.ReactViewManager
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min

/**
 * "AuroraSwipe" (src/specs/AuroraSwipeNativeComponent.ts): the card on top follows the finger and is
 * answered by where it goes: left, right or down. All of it runs on the UI thread. Its children say
 * who they are with `nativeID`: `card`; `under`, which comes up as the card leaves; `before`, the one
 * the finger can pull back in from the left. Marks inside the card (`mark-left`, `mark-right`,
 * `mark-down`) appear as far as it is pulled that way. Off the screen = `onAway`; JS then changes
 * `card` and says who is who, and both arrive in the same frame.
 */
class SwipeView(context: Context) : ReactViewGroup(context) {
  /** the ways a card may go: any of "left right down back" */
  var ways = ""
  /** degrees it turns for each dp it is from its place */
  var turn = 0f
  /** the one beneath while the card rests on it */
  var restScale = 1f
  var restAlpha = 1f
  /** the side the next `card` comes in from ("" = it lies there already) */
  var from = ""
  var card = ""
    set(v) {
      if (field == v) return
      field = v
      fresh = true
      arrange()
    }
  /** a button's press, "way number": one made while the last card still leaves waits for the next card */
  var send = ""
    set(v) {
      if (field == v) return
      field = v
      if (stood) asked = v.substringBefore(' ')
      if (!fresh) answer()
    }
  private var asked = ""
  private var stood = false // (what `send` says when the view is made was pressed on another one)
  private fun answer() {
    if (asked.isEmpty() || leaving) return
    go(asked, 0f, SEND_MS)
    asked = ""
  }

  private val slop = ViewConfiguration.get(context).scaledTouchSlop
  private val ease = PathInterpolator(.22f, .8f, .24f, 1f)
  private val out = PathInterpolator(.3f, .3f, .6f, 1f)
  private var atX = 0f
  private var atY = 0f
  private var run: ValueAnimator? = null
  private var leaving = false
  private var fresh = false
  private var ready = "" // the way it would go if the finger let go now

  private var above: View? = null
  private var under: View? = null
  private var before: View? = null
  private val marks = HashMap<String, View>()

  private var speed: VelocityTracker? = null
  private var finger = -1
  private var startX = 0f
  private var startY = 0f
  private var dragging = false

  private fun can(way: String) = ways.contains(way)
  private fun dp(v: Float) = PixelUtil.toPixelFromDIP(v)
  private val reach get() = min(dp(110f), width * .28f)

  // ---- who is who --------------------------------------------------------------------------------

  private var waits = false
  /** Before the next frame is drawn: React has said by then who the children are. */
  fun arrange() {
    if (waits) return
    waits = true
    viewTreeObserver.addOnPreDrawListener(object : ViewTreeObserver.OnPreDrawListener {
      override fun onPreDraw(): Boolean {
        viewTreeObserver.removeOnPreDrawListener(this)
        waits = false
        look()
        return true
      }
    })
    invalidate()
  }

  private fun look() {
    above = null
    under = null
    before = null
    marks.clear()
    for (i in 0 until childCount) {
      val c = getChildAt(i)
      when (c.getTag(R.id.view_tag_native_id)) {
        "card" -> above = c
        "under" -> under = c
        "before" -> before = c
      }
    }
    above?.let { for (w in ALL) ReactFindViewUtil.findView(it, "mark-$w")?.let { m -> marks[w] = m } }
    if (fresh) {
      fresh = false
      run?.cancel()
      leaving = false
      ready = ""
      atX = 0f
      atY = 0f
      if (from.isNotEmpty() && width > 0) {
        place(from)
        glide(0f, 0f, BACK_MS, ease)
      }
    }
    put()
    stood = true
    answer()
  }

  /** Off the screen on that side. */
  private fun place(way: String) {
    atX = when (way) { "left" -> -far(); "right" -> far(); else -> 0f }
    atY = if (way == "down") height * 1.1f else 0f
  }
  private fun far() = width * (if (turn != 0f) 1.35f else 1f)

  override fun onViewAdded(child: View) {
    super.onViewAdded(child)
    arrange()
  }

  override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
    super.onSizeChanged(w, h, oldw, oldh)
    arrange()
  }

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    waits = false
    arrange()
  }

  // ---- where everything stands -------------------------------------------------------------------

  private fun put() {
    if (width == 0) return
    val back = atX > 0f && before != null && can("back")
    val part = if (turn != 0f) max(abs(atX) / reach, max(0f, atY) / dp(100f)).coerceIn(0f, 1f) else (abs(atX) / width).coerceIn(0f, 1f)
    above?.let {
      it.translationX = if (back) 0f else atX
      it.translationY = atY
      it.rotation = atX / dp(1f) * turn
      it.scaleX = if (back) 1f - (1f - restScale) * part else 1f
      it.scaleY = it.scaleX
      it.alpha = if (back) 1f - (1f - restAlpha) * part else 1f
    }
    under?.let {
      it.translationX = 0f
      it.translationY = 0f
      it.rotation = 0f
      val p = if (back) 0f else part
      it.scaleX = restScale + (1f - restScale) * p
      it.scaleY = it.scaleX
      it.alpha = restAlpha + (1f - restAlpha) * p
      it.visibility = if (back) INVISIBLE else VISIBLE
    }
    before?.let {
      it.translationX = if (back) atX - width else -width * 1.1f
      it.translationY = 0f
      it.rotation = 0f
      it.scaleX = 1f
      it.scaleY = 1f
      it.alpha = 1f
      it.visibility = if (back) VISIBLE else INVISIBLE
    }
    for ((way, m) in marks) {
      m.alpha = when (way) {
        "left" -> if (abs(atX) >= atY) -atX / reach else 0f
        "right" -> if (abs(atX) >= atY) atX / reach else 0f
        else -> if (atY > abs(atX)) atY / dp(100f) else 0f
      }.coerceIn(0f, 1f)
    }
  }

  private fun layers(on: Boolean) {
    val kind = if (on) LAYER_TYPE_HARDWARE else LAYER_TYPE_NONE
    for (v in arrayOf(above, under, before)) if (v != null && v.layerType != kind) v.setLayerType(kind, null)
  }

  private fun glide(toX: Float, toY: Float, ms: Long, how: PathInterpolator, then: (() -> Unit)? = null) {
    run?.cancel()
    layers(true)
    val fromX = atX
    val fromY = atY
    run = ValueAnimator.ofFloat(0f, 1f).apply {
      duration = ms
      interpolator = how
      addUpdateListener {
        val k = it.animatedValue as Float
        atX = fromX + (toX - fromX) * k
        atY = fromY + (toY - fromY) * k
        put()
      }
      addListener(object : AnimatorListenerAdapter() {
        private var cut = false
        override fun onAnimationCancel(animation: Animator) { cut = true }
        override fun onAnimationEnd(animation: Animator) {
          if (cut) return
          layers(false)
          then?.invoke()
        }
      })
      start()
    }
  }

  /** Away it goes; `v` is how fast the finger let go of it, px a second. */
  private fun go(way: String, v: Float, slowest: Long) {
    if (leaving || width == 0) return
    leaving = true
    val toX = when (way) { "left" -> -far(); "right" -> far(); "back" -> width.toFloat(); else -> atX }
    val toY = if (way == "down") height * 1.1f else if (turn != 0f) atY * 1.4f else 0f
    val left = max(abs(toX - atX), abs(toY - atY))
    val ms = if (v > 0f) (left / v * 1000f * 1.5f).toLong().coerceIn(FASTEST, slowest) else slowest
    glide(toX, toY, ms, if (way == "back") ease else out) { emit("topAway") { putString("way", way) } }
  }

  // ---- the finger ----------------------------------------------------------------------------------

  /** Where it would go from here. */
  private fun way(vx: Float = 0f, vy: Float = 0f): String {
    val fling = dp(FLING)
    val enough = dp(30f)
    val h = when {
      atX < 0f && can("left") -> "left"
      atX > 0f && can("right") -> "right"
      atX > 0f && can("back") && before != null -> "back"
      else -> ""
    }
    if (can("down") && atY > abs(atX) && (atY > dp(100f) || (vy > fling && atY > enough))) return "down"
    val far = if (turn != 0f) reach else width * .3f
    // (a finger that turned back takes its answer back)
    if (h.isNotEmpty() && abs(atX) >= atY && (if (abs(vx) > fling) vx * atX > 0f && abs(atX) > enough else abs(atX) > far)) return h
    return ""
  }

  override fun dispatchTouchEvent(ev: MotionEvent): Boolean {
    if (leaving) return true
    if (ev.actionMasked == MotionEvent.ACTION_DOWN) {
      run?.cancel()
      speed?.recycle()
      speed = VelocityTracker.obtain()
      finger = ev.getPointerId(0)
      startX = ev.x - atX
      startY = ev.y - atY
      dragging = false
      ready = ""
    }
    speed?.addMovement(ev)
    super.dispatchTouchEvent(ev)
    val lost = ev.actionMasked == MotionEvent.ACTION_POINTER_UP && ev.getPointerId(ev.actionIndex) == finger
    if (lost || ev.actionMasked == MotionEvent.ACTION_UP || ev.actionMasked == MotionEvent.ACTION_CANCEL) {
      speed?.computeCurrentVelocity(1000)
      val vx = speed?.getXVelocity(finger) ?: 0f
      val vy = speed?.getYVelocity(finger) ?: 0f
      speed?.recycle()
      speed = null
      val was = dragging
      if (dragging) NativeGestureUtil.notifyNativeGestureEnded(this, ev)
      dragging = false
      finger = -1
      val to = if (was && ev.actionMasked != MotionEvent.ACTION_CANCEL) way(vx, vy) else ""
      if (to.isNotEmpty()) go(to, max(abs(vx), abs(vy)), OUT_MS) else if (atX != 0f || atY != 0f) glide(0f, 0f, BACK_MS, ease)
    }
    return true
  }

  private fun begins(ev: MotionEvent): Boolean {
    val i = ev.findPointerIndex(finger)
    if (i < 0) return false
    val dx = ev.getX(i) - startX
    val dy = ev.getY(i) - startY
    return (abs(dx) > slop && abs(dx) > abs(dy)) || (can("down") && dy > slop)
  }

  override fun onInterceptTouchEvent(ev: MotionEvent): Boolean {
    if (ev.actionMasked == MotionEvent.ACTION_MOVE && !dragging && begins(ev)) {
      dragging = true
      layers(true)
      NativeGestureUtil.notifyNativeGestureStarted(this, ev)
      return true
    }
    return super.onInterceptTouchEvent(ev)
  }

  override fun onTouchEvent(ev: MotionEvent): Boolean {
    if (ev.actionMasked == MotionEvent.ACTION_MOVE) {
      if (!dragging && begins(ev)) {
        dragging = true
        layers(true)
      }
      val i = ev.findPointerIndex(finger)
      if (dragging && i >= 0) {
        val dx = ev.getX(i) - startX
        val dy = ev.getY(i) - startY
        // (a way that leads nowhere gives a little and comes back)
        atX = if ((dx < 0f && !can("left")) || (dx > 0f && !can("right") && !(can("back") && before != null))) dx * .22f else dx
        atY = if (can("down")) (if (dy < 0f) dy * .22f else dy) else 0f
        put()
        val now = way()
        if (now != ready) {
          ready = now
          if (now.isNotEmpty()) tick()
        }
      }
    }
    super.onTouchEvent(ev)
    return true
  }

  private fun tick() {
    performHapticFeedback(if (Build.VERSION.SDK_INT >= 34) HapticFeedbackConstants.GESTURE_THRESHOLD_ACTIVATE else if (Build.VERSION.SDK_INT >= 27) HapticFeedbackConstants.KEYBOARD_TAP else HapticFeedbackConstants.VIRTUAL_KEY)
  }

  private companion object {
    val ALL = arrayOf("left", "right", "down")
    const val SEND_MS = 300L
    const val BACK_MS = 300L
    const val OUT_MS = 230L
    const val FASTEST = 110L
    const val FLING = 550f // dp a second
  }
}

@ReactModule(name = SwipeViewManager.NAME)
class SwipeViewManager : ReactViewManager() {
  override fun getName() = NAME

  override fun createViewInstance(context: ThemedReactContext): ReactViewGroup = SwipeView(context)

  @ReactProp(name = "ways")
  fun setWays(view: ReactViewGroup, v: String?) { (view as SwipeView).ways = v.orEmpty() }

  @ReactProp(name = "turn", defaultFloat = 0f)
  fun setTurn(view: ReactViewGroup, v: Float) { (view as SwipeView).turn = v }

  @ReactProp(name = "restScale", defaultFloat = 1f)
  fun setRestScale(view: ReactViewGroup, v: Float) { (view as SwipeView).restScale = v }

  @ReactProp(name = "restAlpha", defaultFloat = 1f)
  fun setRestAlpha(view: ReactViewGroup, v: Float) { (view as SwipeView).restAlpha = v }

  @ReactProp(name = "from")
  fun setFrom(view: ReactViewGroup, v: String?) { (view as SwipeView).from = v.orEmpty() }

  @ReactProp(name = "card")
  fun setCard(view: ReactViewGroup, v: String?) { (view as SwipeView).card = v.orEmpty() }

  @ReactProp(name = "send")
  fun setSend(view: ReactViewGroup, v: String?) { (view as SwipeView).send = v.orEmpty() }

  override fun onAfterUpdateTransaction(view: ReactViewGroup) {
    super.onAfterUpdateTransaction(view)
    (view as SwipeView).arrange()
  }

  override fun getExportedCustomDirectEventTypeConstants(): MutableMap<String, Any> =
    super.getExportedCustomDirectEventTypeConstants().withEvents("topAway" to "onAway")

  // (one deck's view is never another's)
  override fun prepareToRecycleView(reactContext: ThemedReactContext, view: ReactViewGroup): ReactViewGroup? = null

  companion object {
    const val NAME = "AuroraSwipe"
  }
}

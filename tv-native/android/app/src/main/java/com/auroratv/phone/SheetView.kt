package com.auroratv.phone

import android.animation.Animator
import android.animation.AnimatorListenerAdapter
import android.animation.ValueAnimator
import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.view.MotionEvent
import android.view.VelocityTracker
import android.view.View
import android.view.ViewConfiguration
import android.view.animation.PathInterpolator
import com.auroratv.ui.view.emit
import com.auroratv.ui.view.withEvents
import com.facebook.react.module.annotations.ReactModule
import com.facebook.react.uimanager.PixelUtil
import com.facebook.react.uimanager.ThemedReactContext
import com.facebook.react.uimanager.annotations.ReactProp
import com.facebook.react.uimanager.events.NativeGestureUtil
import com.facebook.react.views.view.ReactViewGroup
import com.facebook.react.views.view.ReactViewManager
import kotlin.math.abs

/**
 * "AuroraSheet" (src/specs/AuroraSheetNativeComponent.ts): dims the page and moves its one child, the
 * panel, up from the foot of the screen. The panel follows a finger that pulls it down, also one that
 * started in a list inside it once that list is at its top (nested scrolling), and all of it runs on
 * the UI thread. Gone = `onGone`; the JS side then takes the window away.
 */
class SheetView(context: Context) : ReactViewGroup(context) {
  var scrim = Color.TRANSPARENT
  var open = true
    set(v) {
      if (field == v) return
      field = v
      if (!v) leave() else if (tall > 0) glide(0f, IN_MS)
    }

  private val slop = ViewConfiguration.get(context).scaledTouchSlop
  private val ease = PathInterpolator(.22f, .8f, .24f, 1f)
  private var down = 0f          // how far the panel is pulled down, px
  private var tall = 0           // the panel's height
  private var run: ValueAnimator? = null
  private var gone = false

  private var speed: VelocityTracker? = null
  private var startX = 0f
  private var startY = 0f
  private var lastY = 0f
  private var beside = false     // the touch began outside the panel
  private var dragging = false
  private var listHas = false    // a list inside follows this touch

  private val panel get() = getChildAt(0)

  private val onPanelLayout = OnLayoutChangeListener { v, _, _, _, _, _, _, _, _ ->
    val now = v.height
    if (now == tall || now == 0) return@OnLayoutChangeListener
    val was = tall
    tall = now
    when {
      gone -> Unit
      was == 0 -> { put(now.toFloat()); if (open) glide(0f, IN_MS) }
      // it grew: from where its top was, up
      now > was && !dragging -> { put(down + now - was); glide(0f, IN_MS) }
    }
  }

  override fun onViewAdded(child: View) {
    super.onViewAdded(child)
    child.addOnLayoutChangeListener(onPanelLayout)
  }

  override fun onViewRemoved(child: View) {
    super.onViewRemoved(child)
    child.removeOnLayoutChangeListener(onPanelLayout)
  }

  private fun put(v: Float) {
    down = v.coerceAtLeast(0f)
    panel?.translationY = down
    invalidate()
  }

  private fun glide(to: Float, ms: Long, then: (() -> Unit)? = null) {
    run?.cancel()
    run = ValueAnimator.ofFloat(down, to).apply {
      duration = ms
      interpolator = ease
      addUpdateListener { put(it.animatedValue as Float) }
      if (then != null) addListener(object : AnimatorListenerAdapter() {
        private var cut = false
        override fun onAnimationCancel(animation: Animator) { cut = true }
        override fun onAnimationEnd(animation: Animator) { if (!cut) then() }
      })
      start()
    }
  }

  private fun leave() {
    if (gone) return
    glide(tall.toFloat(), OUT_MS) {
      gone = true
      emit("topGone")
    }
  }

  private fun settle(v: Float) {
    val fast = v > PixelUtil.toPixelFromDIP(FLING)
    if (fast || (down > tall * .34f && v > -PixelUtil.toPixelFromDIP(FLING))) leave() else if (down > 0f) glide(0f, IN_MS)
  }

  override fun dispatchDraw(canvas: Canvas) {
    val part = if (tall > 0) (1f - down / tall).coerceIn(0f, 1f) else 0f
    if (part > 0f) canvas.drawColor(Color.argb((Color.alpha(scrim) * part).toInt(), Color.red(scrim), Color.green(scrim), Color.blue(scrim)))
    super.dispatchDraw(canvas)
  }

  // ---- the finger -----------------------------------------------------------------------------

  override fun dispatchTouchEvent(ev: MotionEvent): Boolean {
    if (gone || !open) return true
    if (ev.actionMasked == MotionEvent.ACTION_DOWN) {
      run?.cancel()
      speed?.recycle()
      speed = VelocityTracker.obtain()
      startX = ev.x
      startY = ev.y
      lastY = ev.y
      dragging = false
      listHas = false
      beside = panel?.let { ev.y < it.top + it.translationY || ev.x < it.left || ev.x > it.right } ?: true
    }
    speed?.addMovement(ev)
    super.dispatchTouchEvent(ev)
    when (ev.actionMasked) {
      MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
        speed?.computeCurrentVelocity(1000)
        val v = speed?.yVelocity ?: 0f
        speed?.recycle()
        speed = null
        if (dragging) NativeGestureUtil.notifyNativeGestureEnded(this, ev)
        dragging = false
        if (beside && ev.actionMasked == MotionEvent.ACTION_UP && abs(ev.y - startY) < slop && abs(ev.x - startX) < slop) leave()
        else if (down > 0f || !listHas) settle(if (down > 0f) v else 0f)
      }
    }
    return true
  }

  override fun onInterceptTouchEvent(ev: MotionEvent): Boolean {
    if (ev.actionMasked == MotionEvent.ACTION_MOVE && !dragging && !listHas) {
      val dy = ev.y - startY
      if (dy > slop && dy > abs(ev.x - startX)) {
        dragging = true
        lastY = ev.y
        NativeGestureUtil.notifyNativeGestureStarted(this, ev)
        return true
      }
    }
    return super.onInterceptTouchEvent(ev)
  }

  override fun onTouchEvent(ev: MotionEvent): Boolean {
    if (ev.actionMasked == MotionEvent.ACTION_MOVE) {
      // (nothing inside wanted the touch: it is still ours to pull with)
      if (!dragging && ev.y - startY > slop) {
        dragging = true
        lastY = ev.y
      }
      if (dragging) {
        put(down + ev.y - lastY)
        lastY = ev.y
      }
    }
    super.onTouchEvent(ev)
    return true
  }

  // ---- a list inside: at its top the pull is the panel's ------------------------------------------

  override fun onStartNestedScroll(child: View, target: View, axes: Int): Boolean {
    val ours = axes and View.SCROLL_AXIS_VERTICAL != 0
    if (ours) listHas = true
    return ours
  }

  override fun onNestedPreScroll(target: View, dx: Int, dy: Int, consumed: IntArray) {
    if (dy > 0 && down > 0f) {
      val used = minOf(down, dy.toFloat())
      put(down - used)
      consumed[1] = used.toInt()
    }
  }

  override fun onNestedScroll(target: View, dxConsumed: Int, dyConsumed: Int, dxUnconsumed: Int, dyUnconsumed: Int) {
    if (dyUnconsumed < 0) put(down - dyUnconsumed)
  }

  override fun onNestedPreFling(target: View, velocityX: Float, velocityY: Float): Boolean = down > 0f

  private companion object {
    const val IN_MS = 300L
    const val OUT_MS = 200L
    const val FLING = 700f // dp a second
  }
}

@ReactModule(name = SheetViewManager.NAME)
class SheetViewManager : ReactViewManager() {
  override fun getName() = NAME

  override fun createViewInstance(context: ThemedReactContext): ReactViewGroup = SheetView(context)

  @ReactProp(name = "open", defaultBoolean = true)
  fun setOpen(view: ReactViewGroup, v: Boolean) { (view as SheetView).open = v }

  @ReactProp(name = "scrim", customType = "Color")
  fun setScrim(view: ReactViewGroup, v: Int?) { (view as SheetView).scrim = v ?: Color.TRANSPARENT }

  override fun getExportedCustomDirectEventTypeConstants(): MutableMap<String, Any> =
    super.getExportedCustomDirectEventTypeConstants().withEvents("topGone" to "onGone")

  // (one sheet's view is never another's)
  override fun prepareToRecycleView(reactContext: ThemedReactContext, view: ReactViewGroup): ReactViewGroup? = null

  companion object {
    const val NAME = "AuroraSheet"
  }
}

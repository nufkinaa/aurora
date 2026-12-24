package com.auroratv

import android.app.SearchManager
import android.content.Context
import android.content.Intent
import android.graphics.Rect
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.Message
import android.os.SystemClock
import android.util.Log
import android.view.Choreographer
import android.view.InputDevice
import android.view.KeyCharacterMap
import android.view.KeyEvent
import android.view.SoundEffectConstants
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import com.auroratv.ui.TvCanvas
import com.auroratv.ui.input.KeyRepeatGate
import com.auroratv.ui.input.SecondOk
import com.auroratv.ui.view.AuroraFocusableView
import com.facebook.react.ReactActivity
import com.facebook.react.ReactActivityDelegate
import com.facebook.react.ReactApplication
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.ReactContext
import com.facebook.react.defaults.DefaultNewArchitectureEntryPoint.fabricEnabled
import com.facebook.react.defaults.DefaultReactActivityDelegate
import com.facebook.react.uimanager.DisplayMetricsHolder

class MainActivity : ReactActivity() {

  override fun getMainComponentName(): String = "AuroraTV"

  override fun createReactActivityDelegate(): ReactActivityDelegate =
      DefaultReactActivityDelegate(this, mainComponentName, fabricEnabled)

  /**
   * super.onCreate(null), never the saved state: restoring react-native-screens' fragments without
   * a React context crashes the app at every launch (their documented fix).
   */
  override fun onCreate(savedInstanceState: Bundle?) {
    // Made again (Android closed the process in the background, the TV's font or language changed): the intent is
    // the one of its very first start, and its link was opened then. A newer one comes by onNewIntent.
    if (savedInstanceState != null) intent = Intent(this, javaClass)
    searchToLink(intent)
    val was = shownWith
    val now = resources.configuration.fontScale
    shownWith = now
    super.onCreate(null)
    window.decorView.viewTreeObserver.addOnPreDrawListener {
      TvCanvas.tellReact(applicationContext)
      true
    }
    window.decorView.viewTreeObserver.addOnGlobalFocusChangeListener { _, _ -> focusAt = SystemClock.uptimeMillis() }
    // The TV's font size changed while Aurora ran: the activity is new but React lives on with text
    // measured for the old one (cut-off labels), so React starts again.
    if (was != null && was != now) {
      Log.i(TAG, "[display] font scale $was → $now: starting the app again")
      try {
        DisplayMetricsHolder.initDisplayMetrics(applicationContext)
        TvCanvas.tellReact(applicationContext)
        (application as? ReactApplication)?.reactHost?.reload("display changed")
      } catch (t: Throwable) {
        Log.w(TAG, "[display] reload failed: ${t.message}")
      }
    }
  }

  override fun attachBaseContext(base: Context) = super.attachBaseContext(TvCanvas.of(base))

  override fun onNewIntent(intent: Intent) {
    searchToLink(intent)
    // JS may not be there to hear it (closed with the process, or still at "Who's watching?"): Home asks for the
    // link the activity was opened with when it comes, and is given this one (homeScreen.ts opens none twice).
    setIntent(intent)
    super.onNewIntent(intent)
  }

  /** Whoever is sent to another app from here (a trailer in YouTube, the TV's own voice page) comes back. */
  @Suppress("OVERRIDE_DEPRECATION")
  override fun startActivityForResult(intent: Intent, requestCode: Int, options: Bundle?) =
    Viewer.beside { super.startActivityForResult(intent, requestCode, options) }

  /** A search sent by the TV's own search (res/xml/searchable.xml) reaches JS as a link (voiceKey.ts). */
  private fun searchToLink(i: Intent?) {
    if (i == null || i.action != Intent.ACTION_SEARCH) return
    val q = i.getStringExtra(SearchManager.QUERY)?.trim().orEmpty()
    i.action = Intent.ACTION_VIEW
    i.data = Uri.parse("aurora://search?q=" + Uri.encode(q.take(200)))
  }

  // ---- keys -----------------------------------------------------------------------------------

  override fun dispatchKeyEvent(event: KeyEvent): Boolean {
    val code = event.keyCode
    // the remote's voice key, while the app wants it (VoiceModule.captureKeys)
    if ((code == KeyEvent.KEYCODE_SEARCH || code == KeyEvent.KEYCODE_VOICE_ASSIST) && VoiceModule.wantsKeys()) {
      if (event.action == KeyEvent.ACTION_DOWN && event.repeatCount == 0) VoiceModule.onVoiceKey(code)
      return true
    }
    if (isDpad(code)) {
      freshPress = event.action == KeyEvent.ACTION_DOWN && event.repeatCount == 0
      if (gateKey(event)) return true
    }
    if (notMeant(event)) return true
    return super.dispatchKeyEvent(event)
  }

  // ---- a second OK is not for the page the first one opened (SecondOk has the rules) ----------

  private val secondOk = SecondOk()
  /** When what has the focus got it. */
  private var focusAt = 0L

  private fun notMeant(event: KeyEvent): Boolean {
    val down = event.action == KeyEvent.ACTION_DOWN
    if (!AuroraFocusableView.isConfirm(event.keyCode)) {
      if (down) secondOk.other()
      return false
    }
    if (!down) return event.action == KeyEvent.ACTION_UP && secondOk.up(event.eventTime)
    if (event.repeatCount > 0) return secondOk.held()
    val on = focusNow()
    return secondOk.down(on, event.eventTime, focusAt, page = (on as? AuroraFocusableView)?.isPage() == true)
  }

  /** The arrow going down now is a press, not a held key's repeat. */
  private var freshPress = false

  /**
   * An arrow found nowhere to go. React Native tells JS about a key when it comes UP (and calls it something
   * else once it repeats), because until then nobody knows whether it moves the focus. This one is known: JS hears
   * it now, and drops its release (focus.ts acceptTvEvent). Never a held key that has run to the end of a row.
   */
  fun arrowIsStuck(ctx: ReactContext, direction: Int) {
    if (!freshPress) return
    freshPress = false
    gate.stuck(focusNow())
    val type = when (direction) {
      View.FOCUS_LEFT -> "left"
      View.FOCUS_RIGHT -> "right"
      View.FOCUS_UP -> "up"
      View.FOCUS_DOWN -> "down"
      else -> return
    }
    ctx.emitDeviceEvent("onHWKeyEvent", Arguments.createMap().apply {
      putString("eventType", type)
      putInt("eventKeyAction", KeyEvent.ACTION_DOWN)
    })
  }

  private fun isDpad(code: Int) = code == KeyEvent.KEYCODE_DPAD_UP || code == KeyEvent.KEYCODE_DPAD_DOWN ||
    code == KeyEvent.KEYCODE_DPAD_LEFT || code == KeyEvent.KEYCODE_DPAD_RIGHT

  // ---- one press, one move; a held key: one move per frame at a steady rate (KeyRepeatGate has the rules) ---

  private val gate = KeyRepeatGate()
  /** The last hardware repeat of the held key: the template of the moves made here. */
  private var heldRepeat: KeyEvent? = null
  private var gateFramePosted = false
  private val gateFrame = Choreographer.FrameCallback { frameTimeNanos -> onGateFrame(frameTimeNanos) }
  private val moveHandler = Handler(Looper.getMainLooper())
  private val focusRect = Rect()

  /** True when the gate swallowed the event. */
  private fun gateKey(event: KeyEvent): Boolean {
    val down = event.action == KeyEvent.ACTION_DOWN
    if (!down && event.action != KeyEvent.ACTION_UP) return false
    val swallow = gate.onKey(event.keyCode, down, event.repeatCount, event.eventTime) == KeyRepeatGate.Verdict.CONSUME
    if (swallow && gate.repeating) {
      heldRepeat = event
      postGateFrame()
    }
    if (gate.heldCode == 0) heldRepeat = null
    return swallow
  }

  private fun focusNow(): View? = window?.decorView?.findFocus()

  private fun postGateFrame() {
    if (gateFramePosted) return
    gateFramePosted = true
    Choreographer.getInstance().postFrameCallback(gateFrame)
  }

  private fun onGateFrame(frameTimeNanos: Long) {
    gateFramePosted = false
    if (!gate.repeating) return
    val template = heldRepeat
    if (template != null && gate.onFrame(frameTimeNanos / 1_000_000L, SystemClock.uptimeMillis())) {
      // Decided on the frame, made right AFTER it: inside the frame the whole cost of the move would
      // delay that frame's own drawing. Asynchronous, so a layout barrier cannot hold it back.
      val ev = KeyEvent.changeTimeRepeat(template, SystemClock.uptimeMillis(), gate.repeatCount)
      val msg = Message.obtain(moveHandler) {
        if (gate.heldCode == ev.keyCode) gate.step(::focusNow) { if (!super.dispatchKeyEvent(ev)) moveFocus(ev.keyCode) }
      }
      msg.isAsynchronous = true
      moveHandler.sendMessageAtFrontOfQueue(msg)
    }
    postGateFrame()
  }

  /**
   * What ViewRootImpl.performFocusNavigation does with a key-down nobody consumed: the moves made
   * here never pass through the input pipeline, so they need the same focus search, rect hand-over
   * and key sound.
   */
  private fun moveFocus(keyCode: Int) {
    val direction = when (keyCode) {
      KeyEvent.KEYCODE_DPAD_LEFT -> View.FOCUS_LEFT
      KeyEvent.KEYCODE_DPAD_RIGHT -> View.FOCUS_RIGHT
      KeyEvent.KEYCODE_DPAD_UP -> View.FOCUS_UP
      KeyEvent.KEYCODE_DPAD_DOWN -> View.FOCUS_DOWN
      else -> return
    }
    val root = window?.decorView as? ViewGroup ?: return
    val focused = root.findFocus()
    if (focused == null) {
      // (Android 7 has no default focus: what ViewRootImpl did there)
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) root.restoreDefaultFocus() else root.requestFocus(direction)
      return
    }
    try {
      val next = focused.focusSearch(direction)
      if (next != null && next !== focused) {
        focused.getFocusedRect(focusRect)
        root.offsetDescendantRectToMyCoords(focused, focusRect)
        root.offsetRectIntoDescendantCoords(next, focusRect)
        if (next.requestFocus(direction, focusRect)) {
          @Suppress("DEPRECATION")
          root.playSoundEffect(SoundEffectConstants.getContantForFocusDirection(direction))
          return
        }
      }
      root.dispatchUnhandledMove(focused, direction)
    } catch (t: IllegalArgumentException) {
      // a view left the tree between the search and the hand-over
      Log.w(TAG, "[keys] move dropped: ${t.message}")
    }
  }

  private fun resetGate() {
    gate.reset()
    heldRepeat = null
  }

  /** The system's "search requested" (a search key that reached the activity another way). */
  override fun onSearchRequested(): Boolean {
    if (VoiceModule.onVoiceKey(KeyEvent.KEYCODE_SEARCH)) return true
    return super.onSearchRequested()
  }

  // ---- the phone as a remote (RemoteModule.pressKey) ------------------------------------------

  /**
   * One press from the phone, as a REAL key through [dispatchKeyEvent] (the double-press filter, the
   * gate and React Native's key events see it as a press of the remote in the hand), then the focus
   * move the input pipeline would have made. Main thread only. False for a key it does not know, or
   * while another window (a permission dialog, the installer) has the keys.
   */
  fun injectRemoteKey(code: Int): Boolean {
    val source = when (code) {
      KeyEvent.KEYCODE_DPAD_UP, KeyEvent.KEYCODE_DPAD_DOWN, KeyEvent.KEYCODE_DPAD_LEFT,
      KeyEvent.KEYCODE_DPAD_RIGHT, KeyEvent.KEYCODE_DPAD_CENTER -> InputDevice.SOURCE_DPAD
      KeyEvent.KEYCODE_BACK -> InputDevice.SOURCE_KEYBOARD
      else -> return false
    }
    if (!hasWindowFocus()) return false
    keepAwakeWhileSteered()
    val now = SystemClock.uptimeMillis()
    val down = KeyEvent(now, now, KeyEvent.ACTION_DOWN, code, 0, 0, KeyCharacterMap.VIRTUAL_KEYBOARD, 0, 0, source)
    val consumed = dispatchKeyEvent(down)
    if (!consumed && isDpad(code)) moveFocus(code)
    val upConsumed = dispatchKeyEvent(KeyEvent.changeAction(down, KeyEvent.ACTION_UP))
    if (code == KeyEvent.KEYCODE_BACK && !upConsumed) onBackPressedDispatcher.onBackPressed()
    return true
  }

  // Presses from the phone are not the system's user activity, so the screensaver would start while
  // someone browses with it: the window stays on for a while after each press instead.
  private val awakeRelease = Runnable { window?.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON) }
  private fun keepAwakeWhileSteered() {
    val w = window ?: return
    w.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
    val decor = w.decorView
    decor.removeCallbacks(awakeRelease)
    decor.postDelayed(awakeRelease, REMOTE_AWAKE_MS)
  }

  // ---- the window -----------------------------------------------------------------------------

  override fun onWindowFocusChanged(hasFocus: Boolean) {
    super.onWindowFocusChanged(hasFocus)
    // another window took the keys: the held key's release will never reach us
    if (!hasFocus) return resetGate()
    secondOk.came()
    focusAt = SystemClock.uptimeMillis()
  }

  override fun onPause() {
    super.onPause()
    resetGate()
  }

  /** (Not at onPause: a permission dialog over Aurora only pauses it.) */
  override fun onStop() {
    super.onStop()
    VoiceModule.onLeft()
  }

  companion object {
    private const val TAG = "AuroraTV"
    /** How long the screen stays on after the phone's last press. */
    private const val REMOTE_AWAKE_MS = 5 * 60 * 1000L
    /** The font scale this process last showed the app with (see onCreate). */
    private var shownWith: Float? = null
  }
}

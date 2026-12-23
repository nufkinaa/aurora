package com.auroratv

import android.app.SearchManager
import android.content.Context
import android.content.Intent
import android.graphics.Rect
import android.net.Uri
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
import com.facebook.react.ReactActivity
import com.facebook.react.ReactActivityDelegate
import com.facebook.react.ReactApplication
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

  /** A search sent by the TV's own search (res/xml/searchable.xml) reaches JS as a link (voiceKey.ts). */
  private fun searchToLink(i: Intent?) {
    if (i == null || i.action != Intent.ACTION_SEARCH) return
    val q = i.getStringExtra(SearchManager.QUERY)?.trim().orEmpty()
    i.action = Intent.ACTION_VIEW
    i.data = Uri.parse("aurora://search?q=" + Uri.encode(q.take(80)))
  }

  // ---- keys -----------------------------------------------------------------------------------

  // One press, one move: a swipe on a touchpad remote, or a bouncy key, delivers the same D-pad key
  // twice within a few dozen milliseconds. The second press inside DOUBLE_PRESS_MS is dropped, with
  // its key-up. (A held key repeats with repeatCount > 0 and is KeyRepeatGate's.)
  private var lastDpadCode = 0
  private var lastDpadAt = 0L
  private var swallowingUp = false

  override fun dispatchKeyEvent(event: KeyEvent): Boolean {
    val code = event.keyCode
    // the remote's voice key, while the app wants it (VoiceModule.captureKeys)
    if ((code == KeyEvent.KEYCODE_SEARCH || code == KeyEvent.KEYCODE_VOICE_ASSIST) && VoiceModule.wantsKeys()) {
      if (event.action == KeyEvent.ACTION_DOWN && event.repeatCount == 0) VoiceModule.onVoiceKey(code)
      return true
    }
    if (isDpad(code)) {
      val press = event.action == KeyEvent.ACTION_DOWN && event.repeatCount == 0
      if (press && code == lastDpadCode && event.eventTime - lastDpadAt < DOUBLE_PRESS_MS) {
        gateKey(event) // (the gate hears of it all the same: held on, its repeats are the gate's to pace)
        swallowingUp = true
        return true
      }
      if (gateKey(event)) {
        swallowingUp = false // (held on after all: the player hears a hold begin, and must hear it end)
        return true
      }
      if (press) {
        lastDpadCode = code
        lastDpadAt = event.eventTime
        swallowingUp = false
      } else if (event.action == KeyEvent.ACTION_UP && swallowingUp && code == lastDpadCode) {
        swallowingUp = false
        return true
      }
    }
    return super.dispatchKeyEvent(event)
  }

  private fun isDpad(code: Int) = code == KeyEvent.KEYCODE_DPAD_UP || code == KeyEvent.KEYCODE_DPAD_DOWN ||
    code == KeyEvent.KEYCODE_DPAD_LEFT || code == KeyEvent.KEYCODE_DPAD_RIGHT

  // ---- a held key: one move per frame at a steady rate (KeyRepeatGate has the rule) -----------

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
    if (gate.onKey(event.keyCode, down, event.repeatCount, event.eventTime) == KeyRepeatGate.Verdict.CONSUME) {
      heldRepeat = event
      postGateFrame()
      return true
    }
    if (gate.heldCode == 0) heldRepeat = null
    return false
  }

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
        if (gate.heldCode == ev.keyCode && !super.dispatchKeyEvent(ev)) moveFocus(ev.keyCode)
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
      root.restoreDefaultFocus()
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
    if (!hasFocus) resetGate()
  }

  override fun onPause() {
    super.onPause()
    resetGate()
  }

  companion object {
    private const val TAG = "AuroraTV"
    private const val DOUBLE_PRESS_MS = 110L
    /** How long the screen stays on after the phone's last press. */
    private const val REMOTE_AWAKE_MS = 5 * 60 * 1000L
    /** The font scale this process last showed the app with (see onCreate). */
    private var shownWith: Float? = null
  }
}

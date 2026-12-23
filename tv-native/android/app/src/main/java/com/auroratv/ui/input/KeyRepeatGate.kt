package com.auroratv.ui.input

/**
 * How fast a HELD D-pad key moves focus. Android repeats it every ~50 ms and the focus engine moves
 * on every repeat; on a weak TV a move costs more than that, so repeats queue up: the picture jumps
 * two or three cards at once and the shelf runs on after the key is let go.
 *
 * So the hardware's repeats are swallowed, and while the key is down ONE move is made on a frame, at
 * a steady rate, never faster than the remote repeats. Nothing can move after the release.
 *
 * And one press is one move: a swipe on a touchpad remote, or a bouncy key, delivers the same key twice
 * within a few dozen milliseconds. The second is dropped, with its release; held, it is a hold like
 * any other, and its release is heard.
 *
 * And a press that found nowhere to go is the app's to answer, at once: the menu opens, the page turns.
 * Held on, it does not go for a walk in what it opened.
 *
 * The policy only, without Android types (KeyRepeatGateTest); MainActivity wires it to the keys.
 */
class KeyRepeatGate {
  enum class Verdict {
    /** Let the event through untouched. */
    PASS,
    /** Swallow it: a repeat (the gate moves on the frames instead), or the second of a double press. */
    CONSUME,
  }

  /** The D-pad key being held (0 = none). */
  var heldCode = 0
    private set
  /** Repeats have started for [heldCode]: the caller is to call [onFrame] on every frame. */
  var repeating = false
    private set
  private var lastMoveAt = 0L
  private var lastRepeatAt = 0L
  private var repeatSince = false
  private var lastCode = 0
  private var lastPressAt = 0L
  private var bounced = false
  private var stuckAt: Any? = null

  /** The repeatCount the synthesized event carries (1, 2, 3, … per hold). */
  var repeatCount = 0
    private set

  /** One key event of a D-pad direction key. `eventTimeMs` is KeyEvent.getEventTime() (uptime ms). */
  fun onKey(code: Int, down: Boolean, repeatCount: Int, eventTimeMs: Long): Verdict {
    if (down) {
      if (repeatCount == 0) {
        // A new press (also: a second key pressed while one is held — it takes over).
        heldCode = code
        repeating = false
        repeatSince = false
        stuckAt = null
        lastMoveAt = eventTimeMs
        this.repeatCount = 0
        bounced = code == lastCode && eventTimeMs - lastPressAt < DOUBLE_PRESS_MS
        if (bounced) return Verdict.CONSUME
        lastCode = code
        lastPressAt = eventTimeMs
        return Verdict.PASS
      }
      if (code != heldCode) return Verdict.PASS // a press we never saw: leave it alone
      lastRepeatAt = eventTimeMs
      repeatSince = true
      repeating = true
      bounced = false
      return Verdict.CONSUME
    }
    if (code == heldCode) reset()
    if (!bounced || code != lastCode) return Verdict.PASS
    bounced = false
    return Verdict.CONSUME
  }

  /** A frame starts (`frameTimeMs` = its time, `nowMs` = uptime now). True = make one move now. */
  fun onFrame(frameTimeMs: Long, nowMs: Long): Boolean {
    if (!repeating || !repeatSince) return false
    if (nowMs - lastRepeatAt > LOST_MS) return false
    if (frameTimeMs - lastMoveAt < INTERVAL_MS - SLACK_MS) return false
    lastMoveAt = frameTimeMs
    repeatSince = false
    repeatCount++
    return true
  }

  /** The key going down found nowhere to go from [focus]. */
  fun stuck(focus: Any?) {
    stuckAt = focus
  }

  /** One [move] of a held key, unless the app has answered the press itself: the focus is gone from where it got stuck. */
  fun step(focus: () -> Any?, move: () -> Unit) {
    val from = stuckAt
    if (from != null && focus() !== from) return
    move()
    if (from != null && focus() !== from) stuckAt = null // (more cards came: the key moved it itself)
  }

  /** Forget everything (the window lost focus, the activity paused). */
  fun reset() {
    heldCode = 0
    repeating = false
    repeatSince = false
    stuckAt = null
  }

  companion object {
    // One move every 4th refresh at 60 Hz (15 a second): slow enough for the shelf's spring to stay
    // within a card or two of focus. src/rowWindow.ts reads a hold as ONE run at this pace
    // (__tests__/logic/keyrate-compat.test.ts).
    const val INTERVAL_MS = 66L
    const val SLACK_MS = 6L
    const val DOUBLE_PRESS_MS = 110L
    /** No hardware repeat for this long: the key is probably up (its key-up still in flight). */
    const val LOST_MS = 150L
  }
}

package com.auroratv.ui.input

import java.lang.ref.WeakReference

/**
 * Two quick OKs on a poster: the first opens the title's page, whose Play has the light at once, and the
 * second pressed it. That is a film nobody chose, and for a title that is not on the server a download.
 *
 * An OK belongs to what the person saw under it. So one is not heard, with its repeats and its release, when
 * the light has gone somewhere else by itself since the OK before it, and either that one was only a moment
 * ago or the light has only just come there, before an eye can have seen it. Several quick ones are all one.
 *
 * Never held back: an OK on the same button again (a jump in the film, an answer, a word), one after any
 * other key, and one that comes later. Nothing waits: an OK is heard at once or not at all.
 *
 * The policy only, without Android types (SecondOkTest); MainActivity wires it to the keys.
 */
class SecondOk {
  /** What the last OK was on, while no other key has been pressed since. */
  private var last: WeakReference<Any?>? = null
  private var downAt = 0L
  /** When it did what it does: as it came up, or as it became a long one. */
  private var didAt = 0L
  private var deaf = false

  /**
   * OK goes down on [on]; `cameAt` is when that got the light. True = not heard. [page]: it shows no light, the
   * press is the page's (a film's clean picture: OK stops it, and at once goes on again, by then from the bar).
   */
  fun down(on: Any?, at: Long, cameAt: Long, page: Boolean = false): Boolean {
    val before = last
    deaf = before != null && before.get() !== on && (at - didAt < AGAIN_MS || at - cameAt < SEEN_MS)
    downAt = at
    didAt = at
    if (!deaf) last = if (page) null else WeakReference(on)
    return deaf
  }

  /** OK repeats, held. True = not heard. */
  fun held() = deaf

  /** OK comes up. True = not heard. */
  fun up(at: Long): Boolean {
    didAt = minOf(at, downAt + HOLD_MS)
    return deaf.also { deaf = false }
  }

  /** Any other key: the light is where the person put it. */
  fun other() {
    last = null
  }

  /** The window has just got the keys: an OK may still be for what was on the screen before. */
  fun came() {
    last = WeakReference(null)
    didAt = 0L
    deaf = false
  }

  companion object {
    const val AGAIN_MS = 400L
    /** The quickest answer to something seen takes a fifth of a second, and the page is drawn a little after the light has come. */
    const val SEEN_MS = 250L
    /** AuroraFocusableView's long press. */
    const val HOLD_MS = 500L
  }
}

package com.auroratv.ui.focus

/**
 * Who is lit, and whom a claim fades: at most ONE focus ring, whatever blur events Android drops.
 *
 * The blip rule: when the focused element is removed and another takes focus by preferred focus,
 * Android's focus search can pass focus for a moment through a third one, whose claim fades the one
 * that keeps the focus. So when the lit one lets go, whoever holds focus now and is dark is lit again.
 */
class RingClaims<V : Any> {
  private var lit: V? = null

  /** `v` gained focus: the one to fade (null when nothing else was lit). */
  fun claim(v: V): V? {
    val prev = lit
    lit = v
    return if (prev != null && prev !== v) prev else null
  }

  /** `v` lost focus or went away: true when it was the lit one (then look for a blip). */
  fun release(v: V): Boolean {
    if (lit !== v) return false
    lit = null
    return true
  }

  /** After a release: the one holding focus now, when nothing is lit and it is dark. */
  fun relightTarget(focused: V?, isLit: (V) -> Boolean): V? =
    if (lit == null && focused != null && !isLit(focused)) focused else null
}

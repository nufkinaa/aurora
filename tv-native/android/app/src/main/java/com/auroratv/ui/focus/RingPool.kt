package com.auroratv.ui.focus

import java.util.ArrayDeque

/**
 * The bookkeeping of the shared focus rings (SharedRing.kt), without Android types (RingPoolTest):
 * rings handed out per screen key (the context), taken back for reuse up to [keep], for the screen
 * asked for last. A ring holds its screen (a view its context): one kept for a screen that is gone
 * would keep all of it, once more for every time the app is closed and opened again.
 *
 * [cap]: the most rings one screen may have out at once. A ring is out while lit and for its fade, so
 * a long hold has several; [evictable] names the oldest one already fading, which its owner hands
 * back early instead of another being made.
 */
class RingPool<K : Any, T : Any>(private val keep: Int = 4, val cap: Int = 4) {
  private val free = ArrayDeque<T>()
  private var freeOf: K? = null
  /** Out now, oldest first, with the screen each was taken for. */
  private val out = LinkedHashMap<T, K>()

  fun acquire(key: K, make: () -> T): T {
    if (freeOf != key) free.clear()
    freeOf = key
    val t = free.pollFirst() ?: make()
    out[t] = key
    return t
  }

  /** A ring given back twice, or one this pool never handed out, is ignored. */
  fun release(key: K, t: T) {
    if (out.remove(t) == null) return
    if (freeOf == key && free.size < keep) free.addFirst(t)
  }

  /** A ring that cannot be reused (still held by a view in an exit transition). */
  fun discard(t: T) {
    out.remove(t)
  }

  fun freeCount(key: K): Int = if (freeOf == key) free.size else 0

  /** How many rings screen [key] has out. */
  fun outCount(key: K): Int = out.values.count { it == key }

  /** When screen [key] has [cap] rings out: its oldest one that is [fading]; null otherwise. */
  fun evictable(key: K, fading: (T) -> Boolean): T? {
    if (outCount(key) < cap) return null
    for ((t, k) in out) if (k == key && fading(t)) return t
    return null
  }
}

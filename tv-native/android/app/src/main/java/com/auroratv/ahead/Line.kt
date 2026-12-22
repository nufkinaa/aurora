package com.auroratv.ahead

/**
 * How fast the line brings a film, told from how its bytes came: only the time in which something was
 * asked for counts, and a connection's first moments, which are slow on every line, do not once there
 * is more to go by.
 */
class Line {
  private class Look {
    var bytes = 0L
    var ms = 0L
    /** Too short a look says no. */
    fun fast(filmBytesPerSec: Long, percent: Long, shortest: Long, more: Long) =
        ms + more >= shortest && bytes * 100_000 >= filmBytesPerSec * percent * (ms + more)
  }
  private val all = Look()
  private val steady = Look()
  private var last = 0L // the last bytes; 0 = nothing is being asked for
  private var began = 0L

  /** `bytes` came at `now` (ms). */
  @Synchronized
  fun got(bytes: Int, now: Long) {
    if (last == 0L) began = now
    else {
      all.ms += now - last
      if (now - began > EASE_MS) steady.ms += now - maxOf(last, began + EASE_MS)
    }
    all.bytes += bytes
    if (now - began > EASE_MS) steady.bytes += bytes
    last = now
  }

  /** Everything that was asked for has come. */
  @Synchronized
  fun rest() {
    last = 0L
  }

  /** Does it bring the film this much faster than it plays (150 = 1.5 times)? */
  @Synchronized
  fun fast(filmBytesPerSec: Long, percent: Long, now: Long): Boolean {
    if (filmBytesPerSec <= 0) return false
    val silent = if (last > 0) now - last else 0L
    return if (steady.ms >= STEADY_MS) steady.fast(filmBytesPerSec, percent, STEADY_MS, silent)
    else all.fast(filmBytesPerSec, percent, LOOK_MS, silent)
  }

  /** What it brings in a quarter of a second, as far as is known. */
  @Synchronized
  fun quarter(): Long = (if (steady.ms >= STEADY_MS) steady else all).let { if (it.ms > 0) it.bytes * 250 / it.ms else 0 }

  private companion object {
    const val EASE_MS = 250L
    const val STEADY_MS = 400L
    const val LOOK_MS = 250L
  }
}

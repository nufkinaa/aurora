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

  /** How fast it brings the film, in percent of how fast the film plays; 0: too short a look to say. */
  @Synchronized
  fun percent(filmBytesPerSec: Long, now: Long): Long {
    val look = if (steady.ms >= STEADY_MS) steady else all
    val ms = look.ms + (if (last > 0) now - last else 0L)
    return if (filmBytesPerSec <= 0 || ms < LOOK_MS) 0 else look.bytes * 100_000 / (filmBytesPerSec * ms)
  }

  /** What it brings in a quarter of a second, as far as is known. */
  @Synchronized
  fun quarter(): Long = (if (steady.ms >= STEADY_MS) steady else all).let { if (it.ms > 0) it.bytes * 250 / it.ms else 0 }

  companion object {
    private const val EASE_MS = 250L
    private const val STEADY_MS = 400L
    private const val LOOK_MS = 250L

    /**
     * The film (ms) that must be here so that a start does not stop again: `full` on a line that is
     * hardly faster than the film or is not known, less the faster it is, a second at least. `least`:
     * the percent that counts as faster at all. (What the player's own rule for a fast line comes to.)
     */
    fun needed(percent: Long, least: Long, full: Long): Long =
        if (percent <= least) full else (35 * least * percent / 100 / (percent - least) * 10).coerceIn(minOf(1000L, full), full)
  }
}

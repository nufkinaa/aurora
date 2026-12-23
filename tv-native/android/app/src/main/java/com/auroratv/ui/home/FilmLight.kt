package com.auroratv.ui.home

import kotlin.math.exp
import kotlin.math.max

/**
 * How far the film in the picture is, for the light on the horizon under it. Its player sends a word now and
 * then: which film (each has a number of its own), where it is, how long it is, whether it runs. Between two
 * of them the light goes on by itself, though not for long: a film that stands says nothing (the app was left
 * for a moment, its line gave out). Where a word differs, the light is there in a moment, faster or slower,
 * and never by going back. All times in ms.
 */
class FilmLight {
  private var film = 0
  private var over = true
  private var at = 0.0
  private var of = 0.0
  private var runs = false
  private var since = 0L
  private var behind = 0.0 // the light, when the last word came
  private var place = 0.0

  /** A film runs, or stands still for a moment; false: it has ended, or gone with its title. */
  val lit get() = !over

  /** True: another film than the last, whose light begins from nothing. */
  fun word(film: Int, at: Double, of: Double, runs: Boolean, now: Long): Boolean {
    val another = film != this.film
    // (the last words of one that is over)
    if (of <= 0 || over && !another) return false
    if (another) place = at else go(now)
    this.film = film
    this.at = at
    this.of = of
    this.runs = runs
    over = false
    since = now
    behind = at - place
    return another
  }

  /** It goes out where it is. */
  fun out(now: Long) {
    go(now)
    over = true
  }

  /** 0 to 1; 1 itself is a title seen to its end, lit all over. */
  fun share(now: Long): Double {
    go(now)
    return if (of > 0) (place / of).coerceIn(0.0, .9999) else 0.0
  }

  /** After how long it has come this much (of 1) further; -1: it stands until the next word. */
  fun wait(step: Double, now: Long): Long = if (over || !runs || place >= of || now - since >= ALONE) -1 else (step * of).toLong()

  private fun go(now: Long) {
    if (over || !runs) return
    val t = (now - since).coerceIn(0, ALONE).toDouble()
    place = max(place, at + t - behind * exp(-t / MEETS))
  }

  fun clear() {
    film = 0
    over = true
    place = 0.0
    of = 0.0
  }

  private companion object {
    const val MEETS = 1200.0
    const val ALONE = 3000L // (a word comes every two seconds: components/HeroTrailer.tsx)
  }
}

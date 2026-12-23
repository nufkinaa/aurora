package com.auroratv.ui.card

/**
 * What a card tries when its picture fails: the same address once more after a breath, the backup
 * poster (if there is one), then the titled tile and three slow rounds of the whole chain. After
 * those it is parked. The server coming back ([again]) starts it over; a new picture is a new ladder.
 *
 * It only decides; AuroraCardView owns the timers and the requests.
 */
class CardImageLadder(private val hasBackup: Boolean) {
  enum class Show { FIRST, RETRY, BACKUP, TILE }

  /** One failure's outcome: show [now], then after [delayMs] move to [then] (null = parked). */
  class Step(val now: Show, val then: Show?, val delayMs: Long, val tries: Int, val round: Int, val parked: Boolean)

  private val tileAt = if (hasBackup) 3 else 2
  private var tries = 0
  private var rounds = 0
  private var parked = false

  /** Which address the card shows now. */
  fun show(): Show =
    when {
      tries >= tileAt -> Show.TILE
      tries == 2 && hasBackup -> Show.BACKUP
      tries == 1 -> Show.RETRY
      else -> Show.FIRST
    }

  /** The address that is showing failed. */
  fun fail(): Step {
    if (parked) return Step(Show.TILE, null, -1, tries, -1, true)
    val n = tries + 1
    if (n < tileAt) return if (n == 2) Step(show(), Show.BACKUP, 0, n, -1, false) else Step(show(), Show.RETRY, RETRY_MS, n, -1, false)
    tries = n
    val round = rounds++
    parked = round >= ROUND_MS.size
    return if (parked) Step(Show.TILE, null, -1, n, round, true) else Step(Show.TILE, Show.FIRST, ROUND_MS[round], n, round, false)
  }

  /** The delay of a [Step] is over: move to its `then`. */
  fun apply(step: Step) {
    tries = when (step.then) {
      Show.FIRST -> 0
      Show.RETRY -> 1
      Show.BACKUP -> 2
      Show.TILE -> tileAt
      null -> tries
    }
  }

  /** The server is back: a card that shows its tile starts over at once, parked or not. False: it shows a picture, or is asking. */
  fun again(): Boolean {
    if (show() != Show.TILE) return false
    parked = false
    rounds = 0
    tries = 0
    return true
  }

  private companion object {
    const val RETRY_MS = 1500L
    val ROUND_MS = longArrayOf(30_000L, 120_000L, 480_000L)
  }
}

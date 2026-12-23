package com.auroratv.ui.card

/**
 * What a card tries when its picture fails: the same address once more after a breath, the backup
 * poster (if there is one), then the titled tile and three slow rounds of the whole chain. After
 * those it rests. The server coming back ([again]) starts it over; a new picture is a new ladder.
 *
 * It only decides; AuroraCardView owns the timers and the requests.
 */
class CardImageLadder(private val hasBackup: Boolean) {
  enum class Show { FIRST, RETRY, BACKUP, TILE }

  /** One failure's outcome: show [now], then after [delayMs] move to [then] (null: it rests). */
  class Step(val now: Show, val then: Show?, val delayMs: Long, val tries: Int, val round: Int)

  private var tries = 0
  private var rounds = 0

  /** Which address the card shows now. */
  var show = Show.FIRST
    private set

  /** The address that is showing failed. `gone`: there is no such picture, says the server, so it is not asked for again. */
  fun fail(gone: Boolean = false): Step {
    val n = ++tries
    if (show == Show.FIRST && !gone) return Step(show, Show.RETRY, RETRY_MS, n, -1)
    if (show != Show.BACKUP && hasBackup) return Step(show, Show.BACKUP, 0, n, -1)
    show = Show.TILE
    val round = rounds++
    return if (round < ROUND_MS.size) Step(show, Show.FIRST, ROUND_MS[round], n, round) else Step(show, null, -1, n, round)
  }

  /** The delay of a [Step] is over: move to its `then`. */
  fun apply(step: Step) {
    show = step.then ?: return
    if (show == Show.FIRST) tries = 0
  }

  /** The server is back: a card that shows its tile starts over at once. False: it shows a picture, or is asking. */
  fun again(): Boolean {
    if (show != Show.TILE) return false
    show = Show.FIRST
    rounds = 0
    tries = 0
    return true
  }

  private companion object {
    const val RETRY_MS = 1500L
    val ROUND_MS = longArrayOf(30_000L, 120_000L, 480_000L)
  }
}

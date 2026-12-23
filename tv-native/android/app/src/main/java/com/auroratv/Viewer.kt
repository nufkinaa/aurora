package com.auroratv

import kotlin.concurrent.thread

/**
 * What waits for the viewer: a build to go in when they leave, a question of Android until they are back.
 *
 * Left is when nothing of Aurora can be seen any more (React Native says "background" as soon as anything lies over
 * it: Android asking whether Aurora may hear the microphone, the assistant), and not for a screen that was opened
 * from here. The activity's life is told on the main thread.
 */
internal class Viewer(
  /** They went to something else, and that stays on the screen. */
  private val left: () -> Unit,
  /** Hands the build at `path` to Android. false when `still` says at the end that it is not wanted any more. */
  private val putIn: (path: String, still: () -> Boolean) -> Boolean,
) {
  /** The activity they see. */
  private var seen: Any? = null
  @Volatile private var gone = false
  /** The build that goes in when they leave: one attempt per download. */
  @Volatile var build: String? = null
  private var question: (() -> Unit)? = null

  fun started(activity: Any) {
    seen = activity
    gone = false
  }

  fun resumed() {
    beside = false
    question?.also { question = null }?.invoke()
  }

  fun stopped(activity: Any) {
    if (seen != null && seen !== activity) return // (closed and opened again at once: the new one is here already)
    seen = null
    gone = true
    leave()
  }

  /** It is here. (They may have left while it came.) */
  fun comes(path: String) {
    build = path
    if (gone) leave()
  }

  /** Asks now, or when they are back: never over what they went to. */
  fun ask(open: () -> Unit) {
    if (gone) question = open else open()
  }

  private fun leave() {
    if (beside) return
    left()
    val path = build ?: return
    build = null
    thread {
      try {
        if (!putIn(path) { gone }) build = path // (they are back already)
      } catch (_: Exception) {}
    }
  }

  companion object {
    @Volatile private var beside = false

    /** Opens a screen they come back from: Android's settings and its installer, a trailer in the YouTube app. */
    fun beside(open: () -> Unit) {
      beside = true
      try {
        open()
      } catch (e: Exception) {
        beside = false
        throw e
      }
    }
  }
}

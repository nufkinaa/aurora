package com.auroratv.ui.anim

import android.os.Debug
import android.os.Handler
import android.os.Looper
import android.util.Log
import android.view.Choreographer
import com.facebook.react.bridge.UiThreadUtil
import com.facebook.react.modules.core.ReactChoreographer

/** One step per frame; return true when finished (the clock drops the driver). */
interface AuroraDriver {
  fun step(frameTimeNanos: Long): Boolean
}

/**
 * The frame clock of the native views' animations: every active driver is stepped once per vsync,
 * in the same ReactChoreographer phase as React Native's own native-driver animations. UI thread.
 */
object AuroraClock {
  private const val TAG = "AuroraUi"
  private val active = ArrayList<AuroraDriver>()
  private var posted = false

  // A STUFFED BUFFER QUEUE. After a stall, one finished frame can stay parked in front of
  // SurfaceFlinger until the motion ends (Android 14 never recovers by itself), so everything is
  // shown two refreshes late. The sign: this callback runs well after its vsync, frame after frame,
  // while the UI thread used no CPU in between (it was asleep behind the RenderThread, not busy).
  // The cure is what Android 16 does: produce nothing for one vsync. The drivers are stepped with
  // the frame's time, so the motion itself does not shift.
  private const val LATE_NS = 5_000_000L
  private const val WAITED_NS = 5_000_000L
  private const val LATE_FRAMES = 3
  private const val REST_NS = 500_000_000L
  private var lateRun = 0
  private var lastSkip = 0L
  private var frameStart = 0L
  private var cpuStart = 0L
  /** How long the last frame kept the UI thread without using it. */
  private var lastWaited = 0L
  private val main by lazy { Handler(Looper.getMainLooper()) }
  /** Runs right after the frame this callback belongs to. */
  private val afterFrame = Runnable {
    lastWaited = (System.nanoTime() - frameStart) - (Debug.threadCpuTimeNanos() - cpuStart)
  }

  /** True = produce nothing on this vsync. */
  private fun stuffed(frameTimeNanos: Long): Boolean {
    val now = System.nanoTime()
    lateRun = if (now - frameTimeNanos > LATE_NS && lastWaited > WAITED_NS) lateRun + 1 else 0
    if (lateRun >= LATE_FRAMES && now - lastSkip > REST_NS) {
      lastSkip = now
      lateRun = 0
      lastWaited = 0L
      return true
    }
    frameStart = now
    cpuStart = Debug.threadCpuTimeNanos()
    main.postAtFrontOfQueue(afterFrame)
    return false
  }

  private val cb = Choreographer.FrameCallback { frameTimeNanos ->
    posted = false
    if (active.isEmpty()) return@FrameCallback
    if (stuffed(frameTimeNanos)) {
      post()
      return@FrameCallback
    }
    // a driver may add another (a retarget) while we iterate
    val drivers = active.toTypedArray()
    for (d in drivers) {
      val done = try {
        d.step(frameTimeNanos)
      } catch (t: Throwable) {
        Log.w(TAG, "driver failed", t)
        true
      }
      if (done) active.remove(d)
    }
    if (active.isNotEmpty()) post()
  }

  fun add(d: AuroraDriver) {
    UiThreadUtil.assertOnUiThread()
    if (!active.contains(d)) active.add(d)
    post()
  }

  /** Something moves. */
  fun busy() = active.isNotEmpty()

  fun remove(d: AuroraDriver) {
    active.remove(d)
  }

  private fun post() {
    if (posted) return
    posted = true
    try {
      ReactChoreographer.getInstance().postFrameCallback(ReactChoreographer.CallbackType.NATIVE_ANIMATED_MODULE, cb)
    } catch (_: Throwable) {
      // no React instance yet (cannot happen for a mounted view, but never die for it)
      Choreographer.getInstance().postFrameCallback(cb)
    }
  }
}

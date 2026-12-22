package com.auroratv.ahead

import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.ReadableMap

/** "AuroraAhead" (src/playback/ahead.ts): the head start of a film, and how the last start went. */
class HeadStartModule(private val ctx: ReactApplicationContext) : ReactContextBaseJavaModule(ctx) {
  override fun getName() = "AuroraAhead"

  /**
   * `film`: url, headers, size, rate, full, parts ([from, to) pairs), skipped ([from, to)). `quiet`:
   * nobody has pressed Play yet, so not over a line that is paid by the byte.
   */
  @ReactMethod
  fun begin(film: ReadableMap, quiet: Boolean) {
    if (quiet && HeadStart.metered(ctx)) return
    val url = film.getString("url") ?: return
    val headers = film.getMap("headers")?.toHashMap()?.mapValues { it.value.toString() } ?: emptyMap()
    val parts = mutableListOf<LongArray>()
    film.getArray("parts")?.let { all ->
      for (i in 0 until all.size()) all.getArray(i)?.let { parts.add(longArrayOf(it.getDouble(0).toLong(), it.getDouble(1).toLong())) }
    }
    val skipped = film.getArray("skipped")?.let { it.getDouble(0).toLong() until it.getDouble(1).toLong() } ?: LongRange.EMPTY
    HeadStart.begin(url, headers, film.getDouble("size").toLong(), film.getDouble("rate").toLong(), film.getDouble("full").toLong(), parts, skipped)
  }

  /** The film is not going to play: what is held of it goes. */
  @ReactMethod
  fun drop(url: String) = HeadStart.drop("left", url)

  /** The start that just ended: when each thing was there (ms since 1970, 0 = it was not), and what was held. */
  @ReactMethod
  fun start(promise: Promise) {
    val t = HeadStart.times
    promise.resolve(Arguments.createMap().apply {
      putDouble("byte", t.byte.toDouble())
      putDouble("tracks", t.tracks.toDouble())
      putDouble("sound", t.sound.toDouble())
      putDouble("picture", t.picture.toDouble())
      putDouble("servedKb", (t.served / 1024).toDouble())
      putDouble("leadMs", t.lead.toDouble())
    })
  }
}

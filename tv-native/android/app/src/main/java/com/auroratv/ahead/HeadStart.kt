package com.auroratv.ahead

import android.content.Context
import android.net.ConnectivityManager
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import androidx.media3.common.C
import androidx.media3.common.MimeTypes
import androidx.media3.common.Player
import androidx.media3.common.Tracks
import androidx.media3.datasource.DataSource
import androidx.media3.datasource.DataSpec
import androidx.media3.datasource.TransferListener
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.analytics.AnalyticsListener
import androidx.media3.exoplayer.analytics.AnalyticsListener.EventTime
import androidx.media3.exoplayer.audio.AudioSink
import androidx.media3.exoplayer.mediacodec.MediaCodecUtil
import com.brentvatne.common.api.Source
import com.brentvatne.exoplayer.DataSourceUtil
import com.brentvatne.exoplayer.RNVExoplayerPlugin
import com.brentvatne.react.ReactNativeVideoManager
import com.facebook.react.modules.network.OkHttpClientProvider
import java.io.InterruptedIOException
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread
import okhttp3.Call
import okhttp3.OkHttpClient
import okhttp3.Request

/**
 * A HEAD START for the film that is about to play: the stretches ExoPlayer is going to read (the
 * server names them, src/lib/tvkeys.js) are asked for side by side, while the screen is still
 * changing its rate and before there is a player. ExoPlayer then reads them from here, joining
 * requests that are still running; past their end, or when one fails, its own requests take over.
 *
 * One film at a time, never more bytes than were asked for. Let go of when the film plays, when it
 * is left (`drop`), when memory runs low, and by itself when nobody opens it.
 */
object HeadStart : RNVExoplayerPlugin {
  private const val TAG = "AuroraHead"
  private const val KEEP_MS = 90_000L
  /** The player gives a request up right after it has read the head: no new one is opened within this. */
  private const val PAUSE_MS = 400L
  private val main = Handler(Looper.getMainLooper())

  private class Held(val url: String, val size: Long, val rate: Long) {
    val stretches = mutableListOf<Stretch>()
    /** Film before the place it starts at: the player only touches it, on its way there. */
    @Volatile var skipped: LongRange = LongRange.EMPTY
    val calls = mutableListOf<Call>()
    val since = SystemClock.elapsedRealtime()
    // the line, as seen since it last began to bring something
    @Volatile var firstAt = 0L
    @Volatile var lastAt = 0L
    @Volatile var before = 0L
    // what the player did with it
    @Volatile var openedAt = 0L
    @Volatile var served = 0L
    @Volatile var beyond = 0L
    @Volatile var plays = false
    @Volatile var type: String? = null
    @Volatile var reading: Stretch? = null

    @Synchronized fun came() = stretches.sumOf { it.came }
    @Synchronized fun running() = stretches.any { !it.ended }
    @Synchronized fun at(pos: Long) = stretches.firstOrNull { it.holds(pos) }
    @Synchronized fun letGo() {
      for (s in stretches) s.letGo()
      for (c in calls) try { c.cancel() } catch (_: Throwable) {}
    }

    /** The film plays: what it goes on reading is let go piece by piece, the rest at once. */
    @Synchronized fun playing() {
      plays = true
      var next = reading?.from ?: -1L
      for (s in stretches.sortedBy { it.from }) {
        if (s.from == next) {
          s.readOnce()
          next = s.to
        } else s.letGo()
      }
    }

    /**
     * May the film start on the small buffer (react-native-video's patch: a line plainly faster than
     * the film)? Bytes out of memory say nothing about the line, so it is told from how they came.
     * A time before the start means no.
     */
    fun tellLine() {
      if (plays) return
      val until = if (running() || beyond > 0) SystemClock.elapsedRealtime() else lastAt
      val ratio = System.getProperty("aurora.start.fastRatioPct")?.toLongOrNull() ?: 150L
      DataSourceUtil.auroraFirstTransferMs = if (Stretch.fast(came() - before + beyond, until - firstAt, rate, ratio)) openedAt else 1L
    }
  }

  @Volatile private var held: Held? = null
  private val client: OkHttpClient by lazy {
    OkHttpClientProvider.getOkHttpClient().newBuilder()
        .connectTimeout(10, TimeUnit.SECONDS)
        .readTimeout(20, TimeUnit.SECONDS) // (a disk that wakes up)
        .addNetworkInterceptor { chain ->
          // an answer that goes silent is a dead connection, as for the player's own (its patch)
          val r = chain.proceed(chain.request())
          val ms = System.getProperty("aurora.http.bodyTimeoutMs")?.toLongOrNull() ?: 8000L
          if (ms > 0) try { r.body?.source()?.timeout()?.timeout(ms, TimeUnit.MILLISECONDS) } catch (_: Throwable) {}
          r
        }
        .build()
  }

  /** The last start, for the start-up line: when each thing was there (wall clock), and what came from here. */
  class Times {
    @Volatile var byte = 0L
    @Volatile var tracks = 0L
    @Volatile var sound = 0L
    @Volatile var picture = 0L
    @Volatile var served = 0L
    @Volatile var lead = 0L
  }
  @Volatile var times = Times()
    private set

  fun install() {
    try {
      ReactNativeVideoManager.getInstance().registerPlugin(this)
    } catch (t: Throwable) {
      Log.w(TAG, "could not register with react-native-video", t)
    }
  }

  fun metered(ctx: Context): Boolean = try {
    (ctx.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager).let { it.activeNetwork != null && it.isActiveNetworkMetered }
  } catch (_: Throwable) {
    false
  }

  /** Which decoders there are: ExoPlayer asks once in the app's life, and a small TV takes its time. */
  private var decodersAsked = false
  private fun askDecoders() {
    if (decodersAsked) return
    decodersAsked = true
    thread(name = "aurora-ahead") {
      for (type in listOf(MimeTypes.VIDEO_H265, MimeTypes.VIDEO_H264, MimeTypes.AUDIO_AAC, MimeTypes.AUDIO_E_AC3, MimeTypes.AUDIO_AC3)) {
        try { MediaCodecUtil.getDecoderInfos(type, false, false) } catch (_: Throwable) {}
      }
    }
  }

  // ---- asked for ------------------------------------------------------------------------------------

  /**
   * `parts`: [from, to) each. `rate`: the film's bytes a second where it starts. Asked again for the
   * same film, only what is missing is fetched.
   */
  @Synchronized
  fun begin(url: String, headers: Map<String, String>, size: Long, rate: Long, parts: List<LongArray>, skipped: LongRange) {
    val was = held
    val h = if (was != null && was.url == url && was.size == size && was.openedAt == 0L) was else Held(url, size, rate)
    if (h !== was) {
      was?.letGo()
      held = h
    }
    h.skipped = skipped
    askDecoders()
    val idle = !h.running()
    for (p in parts) for (m in Stretch.missing(p[0], minOf(p[1], size), synchronized(h) { h.stretches.toList() })) {
      if (idle && h.firstAt > 0) {
        h.firstAt = 0
        h.before = h.came()
      }
      val s = Stretch(m[0], m[1])
      synchronized(h) { h.stretches.add(s) }
      thread(name = "aurora-ahead") { fetch(h, s, headers) }
    }
  }

  /** `url`: only that film; null: whatever is held. */
  fun drop(why: String, url: String? = null) {
    val h = held ?: return
    if (url == null || url == h.url) release(h, why)
  }

  private fun release(h: Held, why: String) {
    synchronized(this) { if (held === h) held = null }
    if (h.openedAt == 0L) Log.i(TAG, "let go, not used ($why): ${h.came() / 1024} KB")
    h.letGo()
  }

  private fun fetch(h: Held, s: Stretch, headers: Map<String, String>) {
    try {
      val asked = h.url + (if (h.url.contains('?')) "&" else "?") + "warm=1" // (nobody is watching yet)
      val req = Request.Builder().url(asked)
      for ((k, v) in headers) req.header(k, v)
      req.header("Range", "bytes=${s.from}-${s.to - 1}").header("Accept-Encoding", "identity")
      val call = client.newCall(req.build())
      synchronized(h) { h.calls.add(call) }
      if (held !== h) return
      call.execute().use { r ->
        if (r.code != 206 || r.header("Content-Range")?.substringAfter('/')?.toLongOrNull() != h.size) {
          Log.i(TAG, "not the bytes asked for: ${r.code}")
          return
        }
        r.header("Content-Type")?.let { h.type = it }
        val from = r.body?.byteStream() ?: return
        val buf = ByteArray(16 * 1024)
        while (true) {
          val n = from.read(buf)
          if (n < 0) break
          val now = SystemClock.elapsedRealtime()
          if (h.firstAt == 0L) h.firstAt = now
          h.lastAt = now
          if (!s.put(buf, n)) break
        }
      }
    } catch (_: Throwable) {
      // the player asks for itself
    } finally {
      s.end()
      if (!h.running()) main.postDelayed({ if (held === h && h.openedAt == 0L) release(h, "nobody came") }, KEEP_MS)
    }
  }

  // ---- react-native-video's plugin calls --------------------------------------------------------------

  override fun overrideMediaDataSourceFactory(source: Source, mediaDataSourceFactory: DataSource.Factory): DataSource.Factory? {
    times = Times()
    val h = held ?: return null
    if (h.openedAt > 0 || source.uri?.toString() != h.url) {
      if (h.openedAt > 0) release(h, "another way")
      return null
    }
    return DataSource.Factory { Ahead(h, mediaDataSourceFactory.createDataSource()) }
  }

  override fun onInstanceCreated(id: String, player: ExoPlayer) {
    player.addAnalyticsListener(object : AnalyticsListener {
      override fun onTracksChanged(t: EventTime, tracks: Tracks) { if (!tracks.isEmpty && times.tracks == 0L) times.tracks = wall(t.realtimeMs) }
      override fun onAudioTrackInitialized(t: EventTime, config: AudioSink.AudioTrackConfig) { if (times.sound == 0L) times.sound = wall(t.realtimeMs) }
      override fun onRenderedFirstFrame(t: EventTime, output: Any, renderTimeMs: Long) { if (times.picture == 0L) times.picture = wall(t.realtimeMs) }
      override fun onPlaybackStateChanged(t: EventTime, state: Int) { if (state == Player.STATE_READY) onPlays() }
    })
  }

  override fun onInstanceRemoved(id: String, player: ExoPlayer) {
    held?.let { if (it.openedAt > 0) release(it, "left") }
  }

  private fun wall(realtimeMs: Long) = System.currentTimeMillis() - (SystemClock.elapsedRealtime() - realtimeMs)

  private fun onPlays() {
    val t = times
    val first = DataSourceUtil.auroraFirstTransferMs
    if (t.byte == 0L && first > 1) t.byte = wall(first)
    val h = held ?: return
    if (h.plays || h.openedAt == 0L) return
    h.playing()
    Log.i(TAG, "plays: ${h.served / 1024} KB of it were here, asked for ${h.openedAt - h.since} ms before the player")
    if (h.reading == null) release(h, "read")
  }

  /** The player's way to the film: out of memory where it is here, over its own connection where it is not. */
  private class Ahead(private val h: Held, private val own: DataSource) : DataSource {
    private var spec = DataSpec(Uri.EMPTY)
    private var pos = 0L
    private var end = 0L
    private var here = false

    override fun addTransferListener(l: TransferListener) = own.addTransferListener(l)
    override fun getUri(): Uri? = if (here) spec.uri else own.uri
    override fun getResponseHeaders(): Map<String, List<String>> =
        if (here) h.type?.let { mapOf("Content-Type" to listOf(it)) } ?: emptyMap() else own.responseHeaders

    override fun open(d: DataSpec): Long {
      spec = d
      pos = d.position
      end = if (d.length != C.LENGTH_UNSET.toLong()) d.position + d.length else h.size
      if (h.openedAt == 0L) {
        h.openedAt = SystemClock.elapsedRealtime()
        times.lead = h.openedAt - h.since
      }
      here = unlessStopped { h.at(pos)?.comes(pos) == true }
      return if (here) end - pos else own.open(d)
    }

    override fun read(buffer: ByteArray, offset: Int, length: Int): Int {
      if (length == 0) return 0
      if (here) {
        if (pos >= end) return C.RESULT_END_OF_INPUT
        val n = unlessStopped {
          h.reading = h.at(pos)
          h.reading?.read(pos, buffer, offset, minOf(length.toLong(), end - pos).toInt()) ?: 0
        }
        if (n > 0) {
          pos += n
          h.served += n
          if (!h.plays) {
            times.served = h.served
            if (times.byte == 0L) times.byte = System.currentTimeMillis()
            h.tellLine()
          }
          return n
        }
        if (!h.plays && pos in h.skipped) unlessStopped { Thread.sleep(PAUSE_MS) }
        own.open(spec.subrange(pos - spec.position))
        leave()
      }
      val n = own.read(buffer, offset, length)
      if (n > 0 && !h.plays) {
        h.beyond += n
        h.tellLine()
      }
      return n
    }

    override fun close() {
      own.close()
      if (here) leave()
    }

    private fun leave() {
      here = false
      h.reading = null
      if (h.plays) release(h, "read")
    }

    private inline fun <T> unlessStopped(what: () -> T): T = try {
      what()
    } catch (_: InterruptedException) {
      throw InterruptedIOException()
    }
  }
}

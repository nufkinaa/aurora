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
  private const val LOOK_MS = 250L
  /** Read in one go, this much is the film; a head or an index is less. */
  private const val FILM = 256 * 1024L
  /** Smaller reads than this are served out of a piece this large. */
  private const val NEAR = 8 * 1024
  private val main = Handler(Looper.getMainLooper())

  private class Held(val url: String, val size: Long, val rate: Long, val fullMs: Long) {
    val stretches = mutableListOf<Stretch>()
    /** Film before the place it starts at: the player only touches it, on its way there. What it will
     *  play begins right after. */
    @Volatile var skipped: LongRange = LongRange.EMPTY
    val calls = mutableListOf<Call>()
    val since = SystemClock.elapsedRealtime()
    @Volatile var asked = since
    val line = Line()
    // what the player did with it
    @Volatile var openedAt = 0L
    @Volatile var served = 0L
    @Volatile var plays = false
    @Volatile var type: String? = null
    @Volatile var reading: Stretch? = null

    @Synchronized fun came() = stretches.sumOf { it.came }
    @Synchronized fun running() = stretches.any { !it.ended }
    @Synchronized fun at(pos: Long) = stretches.firstOrNull { it.holds(pos) }
    @Synchronized fun run(pos: Long) = Stretch.run(pos, stretches)
    /** What none of `parts` asks for any more goes (the place was a guess, and another one). The head is
     *  asked for with every place, so a guess that began there is cut after it, not kept whole. */
    @Synchronized fun only(parts: List<LongArray>) = stretches.removeAll { s ->
      val end = parts.filter { it[0] < s.to && s.from < it[1] }.maxOfOrNull { it[1] }
      if (end == null) s.letGo() else s.cut(end)
      end == null
    }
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
     * May the film start before the player's own buffer is full (react-native-video's patch allows it
     * on a line plainly faster than the film)? Bytes out of memory come at once and say nothing about
     * the line, so it is told from here: is there film enough, read or still held, for how fast it
     * came? The shortest look the patch takes means yes, a time before the start means no.
     */
    fun tell(pos: Long) {
      if (plays || rate <= 0) return
      val now = SystemClock.elapsedRealtime()
      val least = System.getProperty("aurora.start.fastRatioPct")?.toLongOrNull() ?: 150L
      val here = (run(pos)?.let { it[0] - it[1] } ?: pos) - (skipped.last + 1)
      val enough = here * 1000 / rate >= Line.needed(line.percent(rate, now), least, fullMs)
      DataSourceUtil.auroraFirstTransferMs = if (enough) maxOf(openedAt, now - LOOK_MS) else 1L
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
  class Times(val url: String = "") {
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
   * `parts`: [from, to) each. `rate`: the film's bytes a second where it starts. `fullMs`: the film
   * a start waits for on a slow line. Asked again for the same film, only what is missing is fetched.
   */
  @Synchronized
  fun begin(url: String, headers: Map<String, String>, size: Long, rate: Long, fullMs: Long, parts: List<LongArray>, skipped: LongRange) {
    val was = held
    val h = if (was != null && was.url == url && was.size == size && was.openedAt == 0L) was else Held(url, size, rate, fullMs)
    if (h !== was) {
      was?.letGo()
      held = h
    }
    h.skipped = skipped
    h.asked = SystemClock.elapsedRealtime()
    h.only(parts)
    askDecoders()
    main.postDelayed({ if (held === h && h.openedAt == 0L && SystemClock.elapsedRealtime() - h.asked >= KEEP_MS) release(h, "nobody came") }, KEEP_MS)
    for (p in parts) for (m in Stretch.missing(p[0], minOf(p[1], size), synchronized(h) { h.stretches.toList() })) {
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
          h.line.got(n, SystemClock.elapsedRealtime())
          if (!s.put(buf, n)) break
        }
      }
    } catch (_: Throwable) {
      // the player asks for itself
    } finally {
      s.end()
      if (!h.running()) h.line.rest()
    }
  }

  // ---- react-native-video's plugin calls --------------------------------------------------------------

  override fun overrideMediaDataSourceFactory(source: Source, mediaDataSourceFactory: DataSource.Factory): DataSource.Factory? {
    val url = source.uri.toString()
    times = Times(url)
    val h = held ?: return null
    if (h.openedAt > 0 || url != h.url) {
      if (h.openedAt > 0) release(h, "another way")
      return null
    }
    return DataSource.Factory { Ahead(h, mediaDataSourceFactory) }
  }

  /** What this player plays (a trailer has its own). */
  private fun urlOf(player: Player) = player.currentMediaItem?.localConfiguration?.uri?.toString()

  override fun onInstanceCreated(id: String, player: ExoPlayer) {
    player.addAnalyticsListener(object : AnalyticsListener {
      private fun start() = times.takeIf { it.url == urlOf(player) }
      override fun onTracksChanged(t: EventTime, tracks: Tracks) { start()?.let { if (!tracks.isEmpty && it.tracks == 0L) it.tracks = wall(t.realtimeMs) } }
      override fun onAudioTrackInitialized(t: EventTime, config: AudioSink.AudioTrackConfig) { start()?.let { if (it.sound == 0L) it.sound = wall(t.realtimeMs) } }
      override fun onRenderedFirstFrame(t: EventTime, output: Any, renderTimeMs: Long) { start()?.let { if (it.picture == 0L) it.picture = wall(t.realtimeMs) } }
      override fun onPlaybackStateChanged(t: EventTime, state: Int) { if (state == Player.STATE_READY) start()?.let { onPlays(it) } }
    })
  }

  override fun onInstanceRemoved(id: String, player: ExoPlayer) {
    held?.let { if (it.openedAt > 0 && it.url == urlOf(player)) release(it, "left") }
  }

  private fun wall(realtimeMs: Long) = System.currentTimeMillis() - (SystemClock.elapsedRealtime() - realtimeMs)

  private fun onPlays(t: Times) {
    val first = DataSourceUtil.auroraFirstTransferMs
    if (t.byte == 0L && first > 1) t.byte = wall(first)
    val h = held ?: return
    if (h.plays || h.openedAt == 0L || h.url != t.url) return
    h.playing()
    Log.i(TAG, "plays: ${h.served / 1024} KB of it were here, asked for ${h.openedAt - h.since} ms before the player")
    if (h.reading == null) release(h, "read")
  }

  /** The player's own connection for what follows the held bytes, opened before they run out. */
  private class Next(private val own: DataSource, private val spec: DataSpec) {
    private var open: Boolean? = null // null: being opened
    private var unwanted = false
    private val worker = thread(name = "aurora-ahead") {
      val ok = try { own.open(spec); true } catch (_: Throwable) { false }
      synchronized(this) {
        open = ok
        (this as Object).notifyAll()
        if (unwanted || !ok) try { own.close() } catch (_: Throwable) {}
      }
    }

    /** Waits for it; null: it could not be opened, or begins elsewhere (a request broke off). */
    @Synchronized
    fun take(at: Long): DataSource? {
      if (at != spec.position) {
        drop()
        return null
      }
      while (open == null) (this as Object).wait()
      return if (open == true) own else null
    }

    @Synchronized
    fun drop() {
      unwanted = true
      if (open == true) try { own.close() } catch (_: Throwable) {} else worker.interrupt()
    }
  }

  /** The player's way to the film: out of memory where it is here, over its own connection where it is not. */
  private class Ahead(private val h: Held, private val factory: DataSource.Factory) : DataSource {
    private val listeners = mutableListOf<TransferListener>()
    private var own = factory.createDataSource()
    private var next: Next? = null
    private var spec = DataSpec(Uri.EMPTY)
    private var pos = 0L
    private var end = 0L
    private var here = false
    // An index is read a few bytes at a time, tens of thousands of times: those come out of here,
    // so that not every one of them takes the locks above and has its say about the line.
    private val near = ByteArray(NEAR)
    private var nearFrom = 0L
    private var nearTo = 0L

    override fun addTransferListener(l: TransferListener) {
      listeners.add(l)
      own.addTransferListener(l)
    }
    override fun getUri(): Uri? = if (here) spec.uri else own.uri
    override fun getResponseHeaders(): Map<String, List<String>> =
        if (here) h.type?.let { mapOf("Content-Type" to listOf(it)) } ?: emptyMap() else own.responseHeaders

    override fun open(d: DataSpec): Long {
      spec = d
      pos = d.position
      nearTo = 0L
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
        if (pos in nearFrom until nearTo) return fromNear(buffer, offset, length)
        val small = length < NEAR
        val n = unlessStopped {
          h.reading = h.at(pos)
          h.reading?.read(pos, if (small) near else buffer, if (small) 0 else offset, minOf(if (small) NEAR.toLong() else length.toLong(), end - pos).toInt()) ?: 0
        }
        if (n > 0) {
          if (small) {
            nearFrom = pos
            nearTo = pos + n
          } else pos += n
          h.served += n
          if (!h.plays) {
            times.served = h.served
            if (times.byte == 0L) times.byte = System.currentTimeMillis()
            h.tell(if (small) nearTo else pos)
          }
          goOn()
          return if (small) fromNear(buffer, offset, length) else n
        }
        if (!h.plays && pos in h.skipped) unlessStopped { Thread.sleep(PAUSE_MS) }
        val open = unlessStopped { next?.take(pos) }
        next = null
        if (open != null) own = open else own.open(spec.subrange(pos - spec.position))
        leave()
      }
      val n = own.read(buffer, offset, length)
      if (n > 0 && !h.plays) {
        pos += n
        h.line.got(n, SystemClock.elapsedRealtime())
        h.tell(pos)
      }
      return n
    }

    private fun fromNear(buffer: ByteArray, offset: Int, length: Int): Int {
      val n = minOf(length.toLong(), nearTo - pos).toInt()
      System.arraycopy(near, (pos - nearFrom).toInt(), buffer, offset, n)
      pos += n
      return n
    }

    /** It reads the film, and nearly all of what was asked for has come: what follows is asked for now. */
    private fun goOn() {
      if (next != null || pos - spec.position < FILM) return
      val (to, coming) = h.run(pos) ?: return
      if (to >= end || coming > maxOf(FILM, h.line.half())) return
      val more = factory.createDataSource()
      for (l in listeners) more.addTransferListener(l)
      next = Next(more, spec.subrange(to - spec.position))
    }

    override fun close() {
      next?.drop()
      next = null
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

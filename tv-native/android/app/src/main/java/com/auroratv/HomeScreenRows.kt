package com.auroratv

import android.app.job.JobInfo
import android.app.job.JobScheduler
import android.content.ComponentName
import android.content.ContentProviderOperation
import android.content.ContentResolver
import android.content.ContentUris
import android.content.ContentValues
import android.content.Context
import android.net.Uri
import android.os.Build
import android.util.Log
import androidx.tvprovider.media.tv.Channel
import androidx.tvprovider.media.tv.ChannelLogoUtils
import androidx.tvprovider.media.tv.PreviewProgram
import androidx.tvprovider.media.tv.TvContractCompat
import androidx.tvprovider.media.tv.WatchNextProgram
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import org.json.JSONArray
import org.json.JSONObject

/**
 * The writing of Aurora's rows on the TV's home screen, in one place, for the
 * two callers that need it:
 *
 *   HomeScreenModule — the app itself, each time Home has fresh rows;
 *   HomeScreenJob    — a background job every few hours, so the row stays
 *                      fresh on a TV where Aurora has not been opened.
 *
 * Both hand over the same thing: a list of entries, each a plain map
 * (id, title, art, link, position, duration …). The app builds its list in
 * TypeScript (homeScreen.ts); the job builds it here from /api/home
 * ([entriesFromHome]) — the two mappings are the same rules, written twice,
 * and MUST stay in step: the link format and its field whitelist above all,
 * because the app parses those links to open a title.
 *
 * Everything that touches the TV provider holds [lock], so the app and the
 * job can never interleave a delete with the other's inserts.
 */
object HomeScreenRows {
  const val TAG = "AuroraHomeScreen"

  // Where the app says who it is, for the background job. This is the app's
  // PRIVATE storage (MODE_PRIVATE; the manifest has allowBackup="false") — the
  // same place AsyncStorage already keeps the very same session id. Cleared
  // when the profile leaves this TV (clear()).
  const val PREFS = "aurora_homescreen"
  const val KEY_BASE = "base"
  const val KEY_SESSION = "session"
  const val KEY_PROFILE = "profileId"
  const val KEY_TOKEN = "profileToken"
  // the picture-cache names each writer last referred to (sweepArt)
  private const val KEY_ART_NEXT = "artNext"
  private const val KEY_ART_ROW = "artRow"
  // the channel and the version of the app whose icon it has (storeLogo)
  private const val KEY_LOGO = "logo"

  const val CHANNEL_NAME = "Aurora"
  private const val JOB_ID = 48151
  private const val PERIOD_MS = 3 * 60 * 60 * 1000L
  private const val MAX_NEXT = 8
  private const val MAX_CHANNEL = 20
  // "New: …" entries — downloads that landed lately (homeScreen.ts MAX_NEW, NEW_DAYS)
  private const val MAX_NEW = 6
  private const val NEW_MS = 7 * 24 * 60 * 60 * 1000L
  private const val DAY_MS = 24 * 60 * 60 * 1000L

  private val lock = Any()

  private fun str(m: Map<String, Any?>, k: String): String? = m[k] as? String
  private fun num(m: Map<String, Any?>, k: String): Double = (m[k] as? Number)?.toDouble() ?: 0.0

  // ---------------------------------------------------------------- Watch Next

  /**
   * Replaces the launcher's "Continue watching" entries of this app.
   *
   * The pictures go through [artUri], like the row's: handed the server's own
   * address the launcher fetched it itself, with no session, and a
   * sign-in-required server answered 401 (`[auth] 401 /img/… ua=Dalvik…` in
   * the server log, and a card with no picture). [base] / [session] left out
   * fall back to what the app saved for the background job.
   */
  fun writeWatchNext(ctx: Context, items: List<Map<String, Any?>>, base: String? = null, session: String? = null): Int {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return 0
    synchronized(lock) {
      val cr = ctx.contentResolver
      val prefs = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
      val b0 = if (base.isNullOrEmpty()) prefs.getString(KEY_BASE, null) else base
      val s0 = if (session.isNullOrEmpty()) prefs.getString(KEY_SESSION, null) else session
      // pictures first, then the swap (as the row does)
      val had = artOf(ctx, KEY_ART_NEXT)
      val used = HashSet<String>()
      val arts = items.map { m -> str(m, "art")?.let { artUri(ctx, it, b0, s0, used) } }
      val tiles = ArrayList<Tile>()
      var time = System.currentTimeMillis()
      for ((i, m) in items.withIndex()) {
        val link = str(m, "link") ?: continue
        val b = WatchNextProgram.Builder()
        val episode = m["episode"] != null
        b.setType(if (episode) TvContractCompat.WatchNextPrograms.TYPE_TV_EPISODE else TvContractCompat.WatchNextPrograms.TYPE_MOVIE)
        // The launcher orders the row by this, among every app's titles: when it was watched, not when it is
        // written here. (An episode that is up next has no time, and the server's clock may run ahead.)
        val at = num(m, "at").toLong()
        val known = at in 1 until time
        time = if (known) at else time - 1000
        val after = if (known) null else items.drop(i + 1).maxOfOrNull { num(it, "at").toLong() } ?: 0
        b.setLastEngagementTimeUtcMillis(time)
        b.setTitle(str(m, "title") ?: "Aurora")
        str(m, "episodeTitle")?.let { b.setEpisodeTitle(it) }
        if (episode) {
          b.setSeasonNumber(num(m, "season").toInt())
          b.setEpisodeNumber(num(m, "episode").toInt())
        }
        str(m, "description")?.let { b.setDescription(it) }
        arts[i]?.let {
          b.setPosterArtUri(it)
          b.setPosterArtAspectRatio(TvContractCompat.PreviewPrograms.ASPECT_RATIO_16_9)
        }
        val dur = (num(m, "duration") * 1000).toInt()
        val pos = (num(m, "position") * 1000).toInt()
        // (nothing of it was seen yet: it comes next, nobody stopped in the middle of it)
        b.setWatchNextType(if (pos > 0) TvContractCompat.WatchNextPrograms.WATCH_NEXT_TYPE_CONTINUE else TvContractCompat.WatchNextPrograms.WATCH_NEXT_TYPE_NEXT)
        if (dur > 0) {
          b.setDurationMillis(dur)
          b.setLastPlaybackPositionMillis(pos.coerceIn(0, dur))
        }
        b.setIntentUri(Uri.parse(link))
        b.setInternalProviderId(str(m, "id") ?: link)
        tiles.add(Tile(b.build().toContentValues(), arts[i]?.lastPathSegment in used - had, after))
      }
      val n = swap(cr, TvContractCompat.WatchNextPrograms.CONTENT_URI, tiles)
      sweepArt(ctx, KEY_ART_NEXT, used)
      return n
    }
  }

  // ------------------------------------------------------------- into the TV

  /**
   * An entry as the TV keeps it. [again]: the launcher has to ask for its picture (artOf). [after]: when it was watched
   * is not known, so the time the TV has for it stands, as long as it is later than this one (the next entry's).
   */
  private class Tile(val values: ContentValues, val again: Boolean, val after: Long? = null)

  /**
   * Makes [table] say [tiles] and nothing else, in one go: the launcher is told once and never draws the row empty
   * or half of it, whatever becomes of the app meanwhile. An entry that says what it said is left alone, and one
   * that somebody took off on the TV's home screen stays off until more of it has been watched (so it is kept, unseen,
   * also while the list has no room for it).
   */
  private fun swap(cr: ContentResolver, table: Uri, tiles: List<Tile>): Int {
    val left = LinkedHashMap<String, Tile>()
    for (t in tiles) left.getOrPut(t.values.getAsString(ID)) { t }
    val n = left.size
    val ops = ArrayList<ContentProviderOperation>()
    cr.query(table, null, null, null, null)?.use { c ->
      while (c.moveToNext()) {
        fun has(k: String) = c.getColumnIndex(k).let { if (it < 0) null else c.getString(it) }
        val uri = ContentUris.withAppendedId(table, c.getLong(c.getColumnIndexOrThrow(TvContractCompat.PreviewPrograms._ID)))
        val id = has(ID) ?: ""
        val t = left.remove(id)
        val off = has(TvContractCompat.PreviewPrograms.COLUMN_BROWSABLE) == "0"
        if (off && (t == null || has(PLACE) == t.values.getAsString(PLACE))) continue
        if (t == null || off || t.again) {
          // (the launcher asks once for a picture, and shows what was taken off only when it is a new entry)
          ops.add(ContentProviderOperation.newDelete(uri).build())
          if (t != null) left[id] = t
        } else {
          if (t.after != null && (has(TIME)?.toLong() ?: 0) in t.after + 1..t.values.getAsLong(TIME)) t.values.remove(TIME)
          for (k in SOMETIMES) if (!t.values.containsKey(k)) t.values.putNull(k)
          if (t.values.keySet().any { has(it) != t.values.getAsString(it) }) ops.add(ContentProviderOperation.newUpdate(uri).withValues(t.values).build())
        }
      }
    }
    for (t in left.values) ops.add(ContentProviderOperation.newInsert(table).withValues(t.values).build())
    if (ops.isNotEmpty()) cr.applyBatch(TvContractCompat.AUTHORITY, ops)
    return n
  }
  private const val ID = TvContractCompat.PreviewPrograms.COLUMN_INTERNAL_PROVIDER_ID
  private const val TIME = TvContractCompat.WatchNextPrograms.COLUMN_LAST_ENGAGEMENT_TIME_UTC_MILLIS
  private const val PLACE = TvContractCompat.PreviewPrograms.COLUMN_LAST_PLAYBACK_POSITION_MILLIS
  // what an entry may have today and not tomorrow
  private val SOMETIMES = listOf(
    TvContractCompat.PreviewPrograms.COLUMN_SHORT_DESCRIPTION, TvContractCompat.PreviewPrograms.COLUMN_EPISODE_TITLE,
    TvContractCompat.PreviewPrograms.COLUMN_POSTER_ART_URI, TvContractCompat.PreviewPrograms.COLUMN_DURATION_MILLIS, PLACE,
  )

  // ------------------------------------------------------------------- the row

  // The row's icon: the app's own, drawn into a bitmap (the launcher icon is an
  // adaptive drawable, which BitmapFactory cannot decode — the first cut left
  // the row without one). Stored once for each version of the app.
  private fun storeLogo(ctx: Context, id: Long) {
    val prefs = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    val logo = "$id/${BuildConfig.VERSION_CODE}"
    if (prefs.getString(KEY_LOGO, null) == logo) return
    try {
      val d = ctx.packageManager.getApplicationIcon(ctx.packageName)
      val bmp = android.graphics.Bitmap.createBitmap(160, 160, android.graphics.Bitmap.Config.ARGB_8888)
      val canvas = android.graphics.Canvas(bmp)
      d.setBounds(0, 0, 160, 160)
      d.draw(canvas)
      if (ChannelLogoUtils.storeChannelLogo(ctx, id, bmp)) prefs.edit().putString(KEY_LOGO, logo).apply()
    } catch (e: Exception) {
      Log.w(TAG, "logo not stored: ${e.message}")
    }
  }

  private fun artDir(ctx: Context) = File(ctx.cacheDir, "homescreen")

  /**
   * The pictures [who] last referred to that are on this disk still. Those that are not leave both lists: the row
   * that is written second finds a shared one there again, fetched for the first, and has asked for it too.
   */
  private fun artOf(ctx: Context, who: String): Set<String> {
    val prefs = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    val here = artDir(ctx).list().orEmpty().toSet()
    val kept = listOf(KEY_ART_NEXT, KEY_ART_ROW).associateWith { here.intersect(prefs.getStringSet(it, null).orEmpty()) }
    val e = prefs.edit()
    for ((k, names) in kept) e.putStringSet(k, names)
    e.apply()
    return kept.getValue(who)
  }

  /**
   * A picture the launcher can actually load. The launcher fetches art itself,
   * with no session — and the server answers 401 without one (and a LAN server
   * is plain http, which the launcher refuses). So a picture that lives on the
   * Aurora server is fetched HERE, with the session, into the app's cache, and
   * handed over as a content:// address served by ArtProvider.
   * Anything else (a public catalogue poster) is passed through as it is.
   *
   * [used] collects the cache names this row refers to, so [sweepArt] knows
   * what it must keep.
   */
  private fun artUri(ctx: Context, art: String, base: String?, session: String?, used: MutableSet<String>): Uri {
    if (base.isNullOrEmpty() || !art.startsWith(base)) return Uri.parse(art)
    try {
      val dir = artDir(ctx)
      dir.mkdirs()
      val md = java.security.MessageDigest.getInstance("MD5").digest(art.toByteArray())
      val name = md.joinToString("") { "%02x".format(it) } + ".img"
      // named before the fetch: a picture that fails to refresh today keeps
      // yesterday's copy rather than losing it to the sweep
      used.add(name)
      val file = File(dir, name)
      if (!file.exists() || file.length() < 500 || System.currentTimeMillis() - file.lastModified() > 3 * DAY_MS) try {
        val sep = if (art.contains("?")) "&" else "?"
        val conn = URL(art + sep + "w=640").openConnection() as HttpURLConnection
        conn.connectTimeout = 6000
        conn.readTimeout = 10000
        if (!session.isNullOrEmpty()) conn.setRequestProperty("X-Session", session)
        try {
          if (conn.responseCode !in 200..299) throw Exception("picture answered ${conn.responseCode}")
          val tmp = File(dir, "$name.tmp")
          conn.inputStream.use { input -> tmp.outputStream().use { input.copyTo(it) } }
          tmp.renameTo(file)
        } finally {
          conn.disconnect()
        }
      } catch (e: Exception) {
        if (file.length() < 500) throw e // else: the copy that is here goes on being shown
        Log.w(TAG, "art not refreshed: ${e.message}")
      }
      // our own exported, read-only provider (ArtProvider.kt)
      return Uri.parse("content://${ctx.packageName}.art/$name")
    } catch (e: Exception) {
      Log.w(TAG, "art not cached: ${e.message}")
      return Uri.parse(art)
    }
  }

  /**
   * The cache used to grow for ever: every picture a row had ever shown stayed
   * in cache/homescreen/. After a row is written, anything it does not refer
   * to AND that is more than a day old is deleted (the day is slack for a
   * launcher still drawing the row it was given a moment ago). Never throws.
   */
  private fun sweepArt(ctx: Context, who: String, mine: Set<String>) {
    try {
      // Two writers share the folder (Continue watching, and the row) and each
      // is rebuilt on its own: what the OTHER one last referred to is kept
      // too. Both lists are saved, so this holds across the app and the job.
      val prefs = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
      prefs.edit().putStringSet(who, HashSet(mine)).apply()
      val other = if (who == KEY_ART_NEXT) KEY_ART_ROW else KEY_ART_NEXT
      val used = HashSet(mine)
      prefs.getStringSet(other, null)?.let { used.addAll(it) }
      val files = artDir(ctx).listFiles() ?: return
      val cutoff = System.currentTimeMillis() - DAY_MS
      var gone = 0
      for (f in files) {
        try {
          if (!f.isFile || used.contains(f.name) || f.lastModified() > cutoff) continue
          if (f.delete()) gone++
        } catch (_: Exception) {}
      }
      if (gone > 0) Log.i(TAG, "art cache: $gone old pictures removed, ${used.size} in the row")
    } catch (e: Exception) {
      Log.w(TAG, "art cache not swept: ${e.message}")
    }
  }

  /** Our one preview channel: found, or made (with its logo) the first time. */
  private fun channelId(ctx: Context, name: String): Long {
    val cr = ctx.contentResolver
    cr.query(TvContractCompat.Channels.CONTENT_URI, arrayOf(TvContractCompat.Channels._ID), null, null, null)?.use { c ->
      if (c.moveToFirst()) {
        val found = c.getLong(0)
        storeLogo(ctx, found)
        return found
      }
    }
    val channel = Channel.Builder()
      .setType(TvContractCompat.Channels.TYPE_PREVIEW)
      .setDisplayName(name)
      .setAppLinkIntentUri(Uri.parse("aurora://open"))
      .build()
    val uri = cr.insert(TvContractCompat.Channels.CONTENT_URI, channel.toContentValues()) ?: throw Exception("the TV refused the channel")
    val id = ContentUris.parseId(uri)
    // (a new one has no icon, also when it has the number of one that is gone: the TV's own store was cleared)
    ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().remove(KEY_LOGO).apply()
    storeLogo(ctx, id)
    // the first channel of an app is made visible without asking; later ones would prompt
    try { TvContractCompat.requestChannelBrowsable(ctx, id) } catch (_: Exception) {}
    return id
  }

  /** Replaces the programs of Aurora's own row, then tidies the picture cache. */
  fun writeChannel(ctx: Context, name: String, items: List<Map<String, Any?>>, base: String?, session: String?): Int {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return 0
    synchronized(lock) {
      val cr = ctx.contentResolver
      // (nothing left to show: what stood there goes, and no channel is made for it)
      if (items.isEmpty()) {
        cr.delete(TvContractCompat.PreviewPrograms.CONTENT_URI, null, null)
        sweepArt(ctx, KEY_ART_ROW, emptySet())
        return 0
      }
      val id = channelId(ctx, name)
      // Pictures first, and only then the swap: fetching them takes seconds,
      // and the row used to sit empty on the launcher for all of that time.
      val had = artOf(ctx, KEY_ART_ROW)
      val used = HashSet<String>()
      val arts = items.map { m -> str(m, "art")?.let { artUri(ctx, it, base, session, used) } }
      val tiles = ArrayList<Tile>()
      for ((i, m) in items.withIndex()) {
        val link = str(m, "link") ?: continue
        val b = PreviewProgram.Builder()
        b.setChannelId(id)
        b.setType(if (str(m, "kind") == "show") TvContractCompat.PreviewPrograms.TYPE_TV_SERIES else TvContractCompat.PreviewPrograms.TYPE_MOVIE)
        b.setTitle(str(m, "title") ?: "Aurora")
        str(m, "description")?.let { b.setDescription(it) }
        arts[i]?.let {
          b.setPosterArtUri(it)
          b.setPosterArtAspectRatio(
            if (str(m, "shape") == "poster") TvContractCompat.PreviewPrograms.ASPECT_RATIO_MOVIE_POSTER
            else TvContractCompat.PreviewPrograms.ASPECT_RATIO_16_9
          )
        }
        // an entry the viewer is part-way through carries its progress
        val dur = (num(m, "duration") * 1000).toInt()
        if (dur > 0) {
          b.setDurationMillis(dur)
          b.setLastPlaybackPositionMillis((num(m, "position") * 1000).toInt().coerceIn(0, dur))
        }
        b.setWeight(items.size - i)
        b.setIntentUri(Uri.parse(link))
        b.setInternalProviderId(str(m, "id") ?: link)
        tiles.add(Tile(b.build().toContentValues(), arts[i]?.lastPathSegment in used - had))
      }
      val n = swap(cr, TvContractCompat.PreviewPrograms.CONTENT_URI, tiles)
      sweepArt(ctx, KEY_ART_ROW, used)
      return n
    }
  }

  /** A profile leaves this TV: what the job knew goes at once, before the next one's configure(). */
  fun forget(ctx: Context) {
    cancel(ctx)
    ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().clear().apply()
  }

  /** …and its rows, once a write that is still fetching their pictures is over. */
  fun clear(ctx: Context): Boolean {
    synchronized(lock) {
      DownloadNotices.takeDown(ctx)
      return try {
        val cr = ctx.contentResolver
        cr.delete(TvContractCompat.WatchNextPrograms.CONTENT_URI, null, null)
        cr.delete(TvContractCompat.PreviewPrograms.CONTENT_URI, null, null)
        true
      } catch (e: Exception) {
        false
      }
    }
  }

  // ------------------------------------------------------- the background job

  /** Who the job asks as. Called by the app whenever any of the four changes. */
  fun configure(ctx: Context, base: String?, session: String?, profileId: String?, profileToken: String?) {
    val e = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
    fun put(k: String, v: String?) {
      if (v.isNullOrEmpty()) e.remove(k) else e.putString(k, v)
    }
    put(KEY_BASE, base?.trimEnd('/'))
    put(KEY_SESSION, session)
    put(KEY_PROFILE, profileId)
    put(KEY_TOKEN, profileToken)
    e.apply()
    DownloadNotices.profileIs(ctx, profileId)
    if (base.isNullOrEmpty() || profileId.isNullOrEmpty()) cancel(ctx) else schedule(ctx)
  }

  /**
   * Every three hours, with a network. A job that is already waiting is left
   * alone — scheduling it again would restart its clock, and an app opened
   * every evening would then never let it run on the days it is not.
   * Persisted across a reboot when the manifest holds RECEIVE_BOOT_COMPLETED;
   * if that is ever taken out, the job is simply scheduled again the next time
   * the app runs.
   */
  fun schedule(ctx: Context) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    try {
      val js = ctx.getSystemService(Context.JOB_SCHEDULER_SERVICE) as? JobScheduler ?: return
      if (js.getPendingJob(JOB_ID) != null) return
      val b = JobInfo.Builder(JOB_ID, ComponentName(ctx, HomeScreenJob::class.java))
        .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
        .setPeriodic(PERIOD_MS)
      val info = try {
        b.setPersisted(true).build()
      } catch (_: Exception) {
        b.setPersisted(false).build()
      }
      val ok = js.schedule(info) == JobScheduler.RESULT_SUCCESS
      Log.i(TAG, "background refresh " + (if (ok) "scheduled" else "refused") + ", persisted=" + info.isPersisted)
    } catch (e: Exception) {
      Log.w(TAG, "background refresh not scheduled: ${e.message}")
    }
  }

  fun cancel(ctx: Context) {
    try {
      (ctx.getSystemService(Context.JOB_SCHEDULER_SERVICE) as? JobScheduler)?.cancel(JOB_ID)
    } catch (_: Exception) {}
  }

  private fun open(url: String, session: String?, token: String?): HttpURLConnection {
    val conn = URL(url).openConnection() as HttpURLConnection
    conn.connectTimeout = 6000
    conn.readTimeout = 15000
    // exactly what api.ts request() sends
    if (!token.isNullOrEmpty()) conn.setRequestProperty("X-Profile-Token", token)
    if (!session.isNullOrEmpty()) conn.setRequestProperty("X-Session", session)
    return conn
  }

  /**
   * What the job does: ask the server for this profile's home, turn it into
   * the two lists, and write them. Returns one line saying what happened
   * (logged by the job).
   *
   * It never writes on doubt. /api/home answers 200 with the GENERIC rows
   * when the profile's unlock token has died (they live in server memory),
   * and writing those would wipe Continue watching off the launcher — so the
   * profile's own gated route is asked first, and anything but 200 leaves the
   * rows exactly as they are until the app is next opened.
   */
  fun refresh(ctx: Context): String {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return "skipped: needs Android 8"
    val prefs = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    val base = prefs.getString(KEY_BASE, null)
    val profile = prefs.getString(KEY_PROFILE, null)
    if (base.isNullOrEmpty() || profile.isNullOrEmpty()) return "skipped: no profile on this TV"
    val session = prefs.getString(KEY_SESSION, null)
    val token = prefs.getString(KEY_TOKEN, null)
    val pid = Uri.encode(profile)

    val gate = open("$base/api/profiles/$pid/state", session, token)
    val status = try { gate.responseCode } finally { gate.disconnect() }
    if (status != 200) return "skipped: the profile answered $status"

    // A phone's launcher has no rows for us: there only the notifications are looked after.
    val rows = if (BuildConfig.PHONE) null else {
      val conn = open("$base/api/home?slim=1&profile=$pid", session, token)
      val body = try {
        if (conn.responseCode != 200) return "skipped: home answered ${conn.responseCode}"
        conn.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
      } finally {
        conn.disconnect()
      }
      JSONObject(body).optJSONArray("rows") ?: return "skipped: no rows in the answer"
    }
    // This profile's downloads, for the row's "New: …" entries and the
    // notifications. Best effort: without them the row is what it was before.
    val jobs: JSONArray? = try {
      val dl = open("$base/api/downloads?profile=$pid", session, token)
      try {
        if (dl.responseCode == 200) JSONArray(dl.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }) else null
      } finally {
        dl.disconnect()
      }
    } catch (e: Exception) {
      Log.w(TAG, "downloads not read: ${e.message}")
      null
    }
    // The profile may have left the TV while the server was answering. clear() waits for the lock: all of
    // it is written for one that is still here, or nothing.
    synchronized(lock) {
      if (prefs.getString(KEY_PROFILE, null) != profile) return "skipped: the profile changed"
      if (rows == null) return "announced ${if (jobs != null) DownloadNotices.announceAll(ctx, jobs, base, session) else 0}"
      return write(ctx, entriesFromHome(rows, base, jobs), jobs, base, session)
    }
  }

  private fun write(ctx: Context, lists: Pair<List<Map<String, Any?>>, List<Map<String, Any?>>>, jobs: JSONArray?, base: String, session: String?): String {
    val (next, row) = lists
    val n1 = writeWatchNext(ctx, next, base, session)
    val n2 = writeChannel(ctx, CHANNEL_NAME, row, base, session)
    val n3 = if (jobs != null) DownloadNotices.announceAll(ctx, jobs, base, session) else 0
    return "continue watching $n1 of ${next.size}, row $n2 of ${row.size}, announced $n3"
  }

  // ---- /api/home → entries. A port of homeScreen.ts syncHomeScreen(); keep the two in step. ----

  // Only what opening the title needs (homeScreen.ts KEEP — same names, same order).
  private val KEEP = arrayOf(
    "id", "type", "title", "year", "cover", "poster", "backdrop", "imdbId", "inLibrary", "source",
    "showId", "showTitle", "season", "episode", "progress", "videoUrl", "transcodeBase", "infoHash", "transcodeV", "quality", "away",
  )
  private val PLAIN_EPISODE = Regex("^Episode \\d+$")

  // A field as JS `||` would see it: null, missing and "" are all "nothing".
  private fun text(o: JSONObject, k: String): String? {
    if (o.isNull(k)) return null
    val s = o.opt(k)?.toString() ?: return null
    return if (s.isEmpty()) null else s
  }
  private fun firstText(o: JSONObject, vararg keys: String): String? {
    for (k in keys) text(o, k)?.let { return it }
    return null
  }
  private fun progressOf(o: JSONObject, k: String): Double {
    val v = o.optJSONObject("progress")?.optDouble(k, 0.0) ?: 0.0
    return if (v.isNaN()) 0.0 else v
  }
  private fun intOrNull(o: JSONObject, k: String): Int? = if (o.isNull(k)) null else o.optInt(k)

  // `aurora://open?a=play|detail&d=<encodeURIComponent(JSON of the kept fields)>`.
  // Uri.encode leaves exactly the characters encodeURIComponent leaves, and
  // writes a space as %20 (URLEncoder's "+" would not survive decodeURIComponent).
  internal fun linkFor(action: String, item: JSONObject): String {
    val slim = JSONObject()
    for (k in KEEP) if (!item.isNull(k)) slim.put(k, item.get(k))
    // (Android writes a slash as "\/", JavaScript does not: one entry is one text from both, so swap leaves it alone)
    return "aurora://open?a=$action&d=" + Uri.encode(slim.toString().replace("\\/", "/"))
  }

  // (`away`: the next one of a series, not here yet. Its card is the show's, with the episode's name beside it.)
  private fun isEpisode(o: JSONObject) = text(o, "showId") != null && (text(o, "type") != "show" || o.optBoolean("away"))
  private fun episodeName(o: JSONObject): String? =
    if (isEpisode(o)) text(o, if (o.optBoolean("away")) "episodeTitle" else "title")?.takeIf { !PLAIN_EPISODE.matches(it) } else null

  private fun assetUrl(base: String, path: String?): String? {
    if (path.isNullOrEmpty()) return null
    if (path.startsWith("http://") || path.startsWith("https://")) return path
    return base + path
  }

  private val IMDB = Regex("tt\\d+")

  // A resume entry's picture, as homeScreen.ts picks it: the title's own, the catalogue's wide art, its
  // cover, or a frame of the episode.
  private fun resumeArt(o: JSONObject): String? =
    text(o, "backdrop") ?: IMDB.find("${text(o, "imdbId") ?: ""} ${text(o, "seriesKey") ?: ""}")?.let { "https://images.metahub.space/background/medium/${it.value}/img" }
      ?: firstText(o, "cover", "poster")
      ?: text(o, "showId")?.let { "/img/still/${Uri.encode(text(o, "id"))}" }

  private fun itemsOf(row: JSONObject?, max: Int): List<JSONObject> {
    val arr: JSONArray = row?.optJSONArray("items") ?: return emptyList()
    val out = ArrayList<JSONObject>()
    for (i in 0 until arr.length()) {
      if (out.size >= max) break
      arr.optJSONObject(i)?.let { out.add(it) }
    }
    return out
  }

  // ---- a landed download → what opens it. Ported from homeScreen.ts landedItem(); keep in step. ----

  private fun isLandedEpisode(job: JSONObject) =
    text(job, "type") == "show" && intOrNull(job, "season") != null && intOrNull(job, "episode") != null

  /** "Silo S1 E3" / "Dune" — what a landed download is called on the row and in a notification. */
  fun landedName(job: JSONObject): String {
    val title = text(job, "title") ?: text(job, "label") ?: "A download"
    return if (isLandedEpisode(job)) "$title S${intOrNull(job, "season")} E${intOrNull(job, "episode")}" else title
  }

  /** The episode's own name, when the library knows one better than "Episode 3". */
  fun landedEpisodeTitle(job: JSONObject): String? {
    if (!isLandedEpisode(job)) return null
    val t = text(job, "epTitle") ?: return null
    return if (PLAIN_EPISODE.matches(t)) null else t
  }

  /**
   * (the item the app opens, its `aurora://open?a=play` link) for a finished
   * download in the library — an episode straight into the player (openItem's
   * episode case: no type, a showId), a film too. null when it is not playable yet.
   */
  fun landedItem(job: JSONObject): Pair<JSONObject, String>? {
    val lib = text(job, "libraryId") ?: return null
    val item = JSONObject()
    item.put("id", lib)
    if (isLandedEpisode(job)) {
      val s = intOrNull(job, "season")!!
      val e = intOrNull(job, "episode")!!
      item.put("title", text(job, "epTitle") ?: "Episode $e")
      text(job, "poster")?.let { item.put("cover", it) }
      text(job, "imdbId")?.let { item.put("imdbId", it) }
      item.put("inLibrary", true)
      text(job, "showId")?.let { item.put("showId", it) }
      item.put("showTitle", text(job, "title") ?: "")
      item.put("season", s)
      item.put("episode", e)
    } else {
      item.put("type", "movie")
      item.put("title", text(job, "title") ?: text(job, "label") ?: "")
      text(job, "poster")?.let { item.put("cover", it) }
      text(job, "imdbId")?.let { item.put("imdbId", it) }
      item.put("inLibrary", true)
    }
    return Pair(item, linkFor("play", item))
  }

  private fun doneMs(job: JSONObject): Long {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return 0
    val s = text(job, "doneAt") ?: return 0
    return try { java.time.Instant.parse(s).toEpochMilli() } catch (_: Exception) { 0 }
  }

  /** The row's "New: …" entries: this profile's finished, unopened downloads of the last week, newest first. */
  private fun landedEntries(jobs: JSONArray?, base: String, skip: Set<String>): List<Map<String, Any?>> {
    if (jobs == null) return emptyList()
    val now = System.currentTimeMillis()
    val picked = ArrayList<Pair<Long, JSONObject>>()
    for (i in 0 until jobs.length()) {
      val j = jobs.optJSONObject(i) ?: continue
      if (text(j, "status") != "done" || !j.optBoolean("mine", false) || text(j, "seenAt") != null) continue
      val lib = text(j, "libraryId") ?: continue
      if (skip.contains(lib)) continue
      val at = doneMs(j)
      if (at <= 0 || now - at > NEW_MS) continue
      picked.add(Pair(at, j))
    }
    picked.sortByDescending { it.first }
    val out = ArrayList<Map<String, Any?>>()
    for ((_, j) in picked) {
      if (out.size >= MAX_NEW) break
      val (_, link) = landedItem(j) ?: continue
      val lib = text(j, "libraryId")!!
      val ep = isLandedEpisode(j)
      val epTitle = landedEpisodeTitle(j)
      val poster = text(j, "poster")
      out.add(
        mapOf<String, Any?>(
          "id" to "new-${text(j, "id") ?: lib}",
          "kind" to (if (ep) "show" else "movie"),
          "title" to "New: ${landedName(j)}" + (if (epTitle != null) " — $epTitle" else ""),
          "description" to "Just downloaded — ready to watch",
          // an episode's own frame (wide); a film's poster when it has one
          "art" to assetUrl(base, if (ep || poster == null) "/img/still/${Uri.encode(lib)}" else poster),
          "shape" to (if (ep || poster == null) "wide" else "poster"),
          "position" to 0.0,
          "duration" to 0.0,
          "link" to link,
        )
      )
    }
    return out
  }

  /** (Watch Next entries, the row's entries) for a /api/home `rows` array, plus the profile's /api/downloads. */
  fun entriesFromHome(rows: JSONArray, base: String, jobs: JSONArray? = null): Pair<List<Map<String, Any?>>, List<Map<String, Any?>>> {
    var contRow: JSONObject? = null
    var recById: JSONObject? = null
    var recByTitle: JSONObject? = null
    val recTitle = Regex("recommend|for you", RegexOption.IGNORE_CASE)
    for (i in 0 until rows.length()) {
      val r = rows.optJSONObject(i) ?: continue
      val id = text(r, "id")
      if (id == "continue" && contRow == null) contRow = r
      if (id == "recommended" && recById == null) recById = r
      if (recByTitle == null && recTitle.containsMatchIn(text(r, "title") ?: "")) recByTitle = r
    }
    val cont = itemsOf(contRow, MAX_NEXT)

    val next = ArrayList<Map<String, Any?>>()
    val row = ArrayList<Map<String, Any?>>()
    for (o in cont) {
      val id = text(o, "id") ?: continue
      val ep = isEpisode(o)
      val title = text(o, "title") ?: ""
      val name = episodeName(o)
      val position = progressOf(o, "position")
      val duration = progressOf(o, "duration")
      val link = linkFor("play", o)
      next.add(
        mapOf<String, Any?>(
          "id" to id,
          "title" to (if (ep) text(o, "showTitle") ?: title else title),
          "episodeTitle" to name,
          "season" to (if (ep) intOrNull(o, "season") else null),
          "episode" to (if (ep) intOrNull(o, "episode") else null),
          "art" to assetUrl(base, firstText(o, "backdrop", "cover", "poster") ?: resumeArt(o)),
          "position" to position,
          "duration" to duration,
          "at" to progressOf(o, "updatedAt"),
          "link" to link,
        )
      )
      // Aurora's own row leads with what the viewer is part-way through
      // (the Google TV home keeps its own Continue watching for partner apps).
      row.add(
        mapOf<String, Any?>(
          "id" to "resume-$id",
          "kind" to (if (ep || text(o, "type") == "show") "show" else "movie"),
          "title" to (if (ep) "${text(o, "showTitle") ?: title} · S${intOrNull(o, "season") ?: ""} E${intOrNull(o, "episode") ?: ""}" else title),
          "description" to (name ?: "Continue watching"),
          "art" to assetUrl(base, resumeArt(o)),
          "shape" to "wide",
          "position" to position,
          "duration" to duration,
          "link" to link,
        )
      )
    }
    // then what landed lately, before the recommendations
    row.addAll(landedEntries(jobs, base, cont.mapNotNull { text(it, "id") }.toSet()))
    for (o in itemsOf(recById ?: recByTitle, MAX_CHANNEL)) {
      val id = firstText(o, "imdbId", "id") ?: continue
      row.add(
        mapOf<String, Any?>(
          "id" to id,
          "kind" to (if (text(o, "type") == "show") "show" else "movie"),
          "title" to (text(o, "title") ?: ""),
          "description" to text(o, "synopsis"),
          "art" to assetUrl(base, firstText(o, "backdrop", "cover", "poster")),
          "shape" to (if (text(o, "backdrop") != null) "wide" else "poster"),
          "position" to 0.0,
          "duration" to 0.0,
          "link" to linkFor("detail", o),
        )
      )
    }
    return Pair(next, row)
  }
}

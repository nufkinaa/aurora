package com.auroratv

import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL

/**
 * One build on its way to this TV, and everybody who waits for it. It comes into a file of its own and takes the
 * place of the one that is here only when it is whole: that one may be waiting for the viewer to leave.
 * A line that breaks (the Wi-Fi changes its band, the server starts again) goes on from where it stood.
 */
internal class UpdateFetch(
  val url: String,
  private val session: String?,
  private val file: File,
  /** The server's mark (its ETag) of the build in `file`, when that is whole: the same one is not fetched again. */
  private val known: () -> String?,
  /** It is whole, and goes to its place under this mark. */
  private val place: (File, String?) -> Unit,
  private val tell: (received: Long, total: Long) -> Unit,
  private val room: () -> Long = { file.parentFile!!.usableSpace },
  /** So long without a byte and it is over (ms). */
  private val patience: Int = 30_000,
) : Runnable {
  private val waiting = ArrayList<(path: String?, wrong: String?) -> Unit>()
  @Volatile private var over = false

  /** To hear how it ends. false: it has ended. */
  @Synchronized fun join(ended: (path: String?, wrong: String?) -> Unit): Boolean = !over && waiting.add(ended)

  /** Heard at once by whoever waits, also when the line stands still. */
  fun cancel() = end(null, "cancelled")

  private fun end(path: String?, wrong: String?) {
    val all = synchronized(this) {
      over = true
      ArrayList(waiting).also { waiting.clear() }
    }
    for (ended in all) ended(path, wrong)
  }

  private var received = 0L
  private var total = 0L
  private var came = 0L
  private var told = 0L
  /** The mark of what is coming. */
  private var mark: String? = null

  override fun run() {
    val part = File(file.parentFile, "$COMING${System.nanoTime()}.apk")
    try {
      val here = known()
      FileOutputStream(part).use { out ->
        while (true) {
          try {
            if (!bring(here, out)) return end(file.absolutePath, null)
            break
          } catch (e: IOException) {
            if (over || received == 0L || mark == null || now() - came >= patience) throw e
            Thread.sleep(patience / 20L)
          }
        }
      }
      if (over) return
      if (received < 1024 * 1024) throw Exception("that file is too small to be the app")
      tell(received, total)
      place(part, mark)
      end(file.absolutePath, null)
    } catch (e: Exception) {
      end(null, e.message ?: "download failed")
    } finally {
      try { part.delete() } catch (_: Exception) {}
    }
  }

  private fun now() = System.nanoTime() / 1_000_000

  /** What is still to come of it, into `out`. false: the one that is `here` is what the server has. */
  private fun bring(here: String?, out: FileOutputStream): Boolean {
    val conn = URL(url).openConnection() as HttpURLConnection
    try {
      conn.connectTimeout = 15000
      conn.readTimeout = patience
      conn.instanceFollowRedirects = true
      if (!session.isNullOrEmpty()) conn.setRequestProperty("X-Session", session)
      if (received > 0) {
        conn.setRequestProperty("Range", "bytes=$received-")
        conn.setRequestProperty("If-Range", mark)
      } else if (here != null) {
        conn.setRequestProperty("If-None-Match", here)
      }
      conn.connect()
      val answer = conn.responseCode
      if (received > 0) {
        if (answer == HttpURLConnection.HTTP_OK) throw Exception("the server has another build by now")
        if (answer != HttpURLConnection.HTTP_PARTIAL) throw IOException("server answered $answer")
      } else {
        if (here != null && answer == HttpURLConnection.HTTP_NOT_MODIFIED) return false
        if (answer !in 200..299) throw IOException("server answered $answer")
        total = conn.contentLengthLong
        mark = conn.getHeaderField("ETag")
        if (total > 0 && room() < total + total / 4) file.delete() // (no room for two)
      }
      conn.inputStream.use { input ->
        val buf = ByteArray(256 * 1024)
        while (true) {
          if (over) return true
          val n = input.read(buf)
          if (n < 0) break
          try { out.write(buf, 0, n) } catch (e: IOException) { throw Exception(e.message) } // (no room: not the line's fault)
          received += n
          came = now()
          if (came - told > 150) {
            told = came
            tell(received, total)
          }
        }
      }
      if (total > 0 && received != total) throw IOException("download ended early ($received of $total bytes)")
      return true
    } finally {
      try { conn.disconnect() } catch (_: Exception) {}
    }
  }

  companion object {
    /** What a file on its way is called, up to its number. */
    const val COMING = "coming-"
  }
}

package com.auroratv

import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL

/**
 * One build on its way to this TV, and everybody who waits for it. It comes into a file of its own and takes the
 * place of the one that is here only when it is whole: that one may be waiting for the viewer to leave.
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

  override fun run() {
    val part = File(file.parentFile, "$COMING${System.nanoTime()}.apk")
    var conn: HttpURLConnection? = null
    try {
      val mark = known()
      conn = URL(url).openConnection() as HttpURLConnection
      conn.connectTimeout = 15000
      conn.readTimeout = 30000
      conn.instanceFollowRedirects = true
      if (!session.isNullOrEmpty()) conn.setRequestProperty("X-Session", session)
      if (mark != null) conn.setRequestProperty("If-None-Match", mark)
      conn.connect()
      if (mark != null && conn.responseCode == HttpURLConnection.HTTP_NOT_MODIFIED) return end(file.absolutePath, null)
      if (conn.responseCode !in 200..299) throw Exception("server answered ${conn.responseCode}")
      val total = conn.contentLengthLong
      if (total > 0 && room() < total + total / 4) file.delete() // (no room for two)
      var received = 0L
      var told = 0L
      conn.inputStream.use { input ->
        FileOutputStream(part).use { out ->
          val buf = ByteArray(256 * 1024)
          while (true) {
            if (over) return
            val n = input.read(buf)
            if (n < 0) break
            out.write(buf, 0, n)
            received += n
            val now = System.currentTimeMillis()
            if (now - told > 150) {
              told = now
              tell(received, total)
            }
          }
        }
      }
      if (total > 0 && received != total) throw Exception("download ended early ($received of $total bytes)")
      if (received < 1024 * 1024) throw Exception("that file is too small to be the app")
      if (over) return
      tell(received, total)
      place(part, conn.getHeaderField("ETag"))
      end(file.absolutePath, null)
    } catch (e: Exception) {
      end(null, e.message ?: "download failed")
    } finally {
      try { part.delete() } catch (_: Exception) {}
      try { conn?.disconnect() } catch (_: Exception) {}
    }
  }

  companion object {
    /** What a file on its way is called, up to its number. */
    const val COMING = "coming-"
  }
}

package com.auroratv

import android.content.SharedPreferences
import android.content.pm.PackageInstaller
import android.os.Build
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.util.zip.ZipFile

/**
 * What Android compiles while it installs an update: the list of the code this app runs hot, in a .dm file
 * beside the .apk. Without it a new version is interpreted until the device has had a night on its charger,
 * and a page takes several times as long to come. It is an extra: whatever goes wrong with it, the update
 * goes on without it.
 */
internal object UpdateProfile {
  private const val REFUSED = "profileRefused"
  private const val SENT = "profileSent"
  private const val MOST = 2L * 1024 * 1024

  private fun beside(apk: File) = File(apk.path.removeSuffix(".apk") + ".dm")

  /** The one that belongs to the .apk at `url`. Not on the main thread. */
  fun fetch(url: String, apk: File) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return // (an older Android reads another format)
    val file = beside(apk)
    var conn: HttpURLConnection? = null
    try {
      file.delete()
      conn = URL(url.trimEnd('/') + "/profile").openConnection() as HttpURLConnection
      conn.connectTimeout = 5000
      conn.readTimeout = 5000
      if (conn.responseCode != 200 || conn.contentLengthLong !in 1..MOST) return
      conn.inputStream.use { from -> file.outputStream().use { from.copyTo(it) } }
      ZipFile(file).use { if (it.getEntry("primary.prof") == null) file.delete() }
    } catch (_: Throwable) {
      file.delete()
    } finally {
      conn?.disconnect()
    }
  }

  /** Into the session, under the name of the .apk in it. */
  fun write(session: PackageInstaller.Session, name: String, apk: File, prefs: SharedPreferences) {
    val file = beside(apk)
    if (!goes(file, prefs)) return
    session.openWrite(name.removeSuffix(".apk") + ".dm", 0, file.length()).use { out ->
      file.inputStream().use { it.copyTo(out) }
      session.fsync(out)
    }
  }

  internal fun goes(file: File, prefs: SharedPreferences): Boolean {
    val goes = file.exists() && !prefs.getBoolean(REFUSED, false)
    prefs.edit().putBoolean(SENT, goes).apply()
    return goes
  }

  /**
   * How the installation went. After one that failed with it, it stays out until an installation has gone in (it may
   * have been that one alone: half a file, no room); one that failed without it says nothing about it.
   */
  fun heard(status: Int, prefs: SharedPreferences) {
    val bad = status == PackageInstaller.STATUS_FAILURE || status == PackageInstaller.STATUS_FAILURE_INVALID || status == PackageInstaller.STATUS_FAILURE_INCOMPATIBLE
    if (bad && prefs.getBoolean(SENT, false)) prefs.edit().putBoolean(REFUSED, true).apply()
    if (status == PackageInstaller.STATUS_SUCCESS) prefs.edit().remove(REFUSED).apply()
  }
}

package com.auroratv

import android.app.Activity
import android.app.Application
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import androidx.core.content.FileProvider
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.UiThreadUtil
import com.facebook.react.modules.core.DeviceEventManagerModule
import java.io.File

/**
 * In-app update: fetch the new APK from the Aurora server into this app's own
 * cache, then hand it to Android's package installer. The TV keeps the app
 * without a computer or a sideloading tool in the loop.
 *
 * `download` brings it to cache/updates/aurora-tv.apk (UpdateFetch.kt) and emits `AuroraUpdaterProgress`
 * ({received, total}) as it goes; `install` opens the system installer on it
 * (same signing key, so it installs over the running build); `canInstall` /
 * `openInstallSettings` handle the one-time "allow this app to install apps"
 * permission Android asks for.
 */
class UpdaterModule(private val ctx: ReactApplicationContext) : ReactContextBaseJavaModule(ctx) {
  override fun getName() = "AuroraUpdater"

  private fun prefs() = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

  private fun emit(received: Long, total: Long) {
    val map = Arguments.createMap()
    map.putDouble("received", received.toDouble())
    map.putDouble("total", total.toDouble())
    ctx.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
      .emit("AuroraUpdaterProgress", map)
  }

  private var coming: UpdateFetch? = null

  /** Whoever asks for the build that is on its way already waits for that one. */
  @ReactMethod
  @Synchronized
  fun download(url: String, session: String?, promise: Promise) {
    val ended = { path: String?, wrong: String? -> if (path != null) promise.resolve(path) else promise.reject("download", wrong) }
    coming?.let { if (it.url == url && it.join(ended)) return }
    val dir = folder(ctx)
    dir.mkdirs()
    // (what a power cut left half fetched)
    if (coming == null) dir.listFiles { f -> f.name.startsWith(UpdateFetch.COMING) }?.forEach { it.delete() }
    val file = File(dir, "aurora-tv.apk")
    val fetch = UpdateFetch(url, session, file, { markOf(file) }, { part, mark -> place(part, file, mark, url) }, ::emit)
    fetch.join(ended)
    coming = fetch
    Thread(fetch).start()
  }

  /**
   * The mark of the build that is here from before (a No to Android, a restart, the power went), when nothing is
   * wrong with it: asked for its signature, Android reads every byte of it.
   */
  @Suppress("DEPRECATION")
  private fun markOf(file: File): String? = try {
    prefs().getString(KEY_MARK, null)?.takeUnless {
      ctx.packageManager.getPackageArchiveInfo(file.path, PackageManager.GET_SIGNATURES)?.signatures.isNullOrEmpty()
    }
  } catch (_: Throwable) { null }

  private fun place(part: File, file: File, mark: String?, url: String) {
    prefs().edit().remove(KEY_MARK).commit()
    if (!part.renameTo(file)) throw Exception("the update could not be kept")
    prefs().edit().putString(KEY_MARK, mark).apply()
    UpdateProfile.fetch(url, file)
  }

  @ReactMethod
  @Synchronized
  fun cancel() {
    coming?.cancel()
    coming = null
  }

  @ReactMethod
  fun canInstall(promise: Promise) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      promise.resolve(ctx.packageManager.canRequestPackageInstalls())
    } else {
      promise.resolve(true)
    }
  }

  @ReactMethod
  fun openInstallSettings(promise: Promise) {
    // The per-app "install unknown apps" screen first; TV builds that lack it
    // get the nearest screen that exists (security, then this app's details,
    // then Settings itself) rather than a silent failure.
    val candidates = ArrayList<Intent>()
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      candidates.add(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${ctx.packageName}")))
      candidates.add(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES))
    }
    candidates.add(Intent(Settings.ACTION_SECURITY_SETTINGS))
    candidates.add(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:${ctx.packageName}")))
    candidates.add(Intent(Settings.ACTION_SETTINGS))
    var lastError: Exception? = null
    for (intent in candidates) {
      try {
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        if (intent.resolveActivity(ctx.packageManager) == null) continue
        aside(intent)
        promise.resolve(true)
        return
      } catch (e: Exception) {
        lastError = e
      }
    }
    promise.reject("settings", lastError?.message ?: "no settings screen for app installs on this TV")
  }

  @ReactMethod
  fun install(path: String, promise: Promise) {
    try {
      val file = File(path)
      if (!file.exists()) throw Exception("the update file is missing")
      val uri = FileProvider.getUriForFile(ctx, "${ctx.packageName}.fileprovider", file)
      val intent = Intent(Intent.ACTION_VIEW)
      intent.setDataAndType(uri, "application/vnd.android.package-archive")
      // CLEAR_TASK: the installer leaves its task behind after a successful
      // install (the viewer presses OPEN, the task with its "App installed"
      // screen stays). Measured on the Streamer: the NEXT update's intent
      // landed in that stale task and only re-showed the old success screen —
      // nothing was installed. Clearing the task gives every install a fresh
      // installer.
      intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK or Intent.FLAG_GRANT_READ_URI_PERMISSION)
      intent.putExtra(Intent.EXTRA_NOT_UNKNOWN_SOURCE, true)
      intent.putExtra(Intent.EXTRA_RETURN_RESULT, false)
      aside(intent)
      promise.resolve(true)
    } catch (e: Exception) {
      promise.reject("install", e.message ?: "could not start the installer")
    }
  }

  /**
   * The quiet update: install the downloaded APK through a PackageInstaller
   * session that asks Android NOT to show its confirmation. Android 12+ grants
   * that to an app updating ITSELF when it holds
   * UPDATE_PACKAGES_WITHOUT_USER_ACTION (and may already install apps — the
   * same one-time permission the ordinary update needs). On success the
   * system replaces this process; the next launch is the new version.
   *
   * This is an ADDITION: `install` above — the ordinary prompt — is untouched
   * and remains the path whenever this one is unsupported, refused or fails
   * (UpdateResultReceiver records that). Resolves "unsupported" below
   * Android 12, "committed" once the session is handed to the system.
   */
  @ReactMethod
  fun installQuietly(path: String, promise: Promise) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) {
      promise.resolve("unsupported")
      return
    }
    waiting = null // (leaving now is not a second time)
    Thread {
      try {
        putIn(File(path))
        promise.resolve("committed")
      } catch (e: Exception) {
        promise.reject("quiet", e.message ?: "the quiet update could not start")
      }
    }.start()
  }

  /**
   * On a thread of its own: 50 MB are copied, and every native call of the app waits in one line. false when
   * `still` says at the end that it is not wanted any more.
   */
  private fun putIn(file: File, still: () -> Boolean = { true }): Boolean {
    val installer = ctx.packageManager.packageInstaller
    var id = -1
    try {
      if (!file.exists()) throw Exception("the update file is missing")
      if (!ctx.packageManager.canRequestPackageInstalls()) throw Exception("not allowed to install apps yet")
      val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL)
      params.setAppPackageName(ctx.packageName)
      params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED)
      id = installer.createSession(params)
      installer.openSession(id).use { session ->
        // (the file first: Android empties the apps' caches, this one too, when it has to make room for the copy)
        file.inputStream().use { input ->
          session.openWrite("aurora-tv.apk", 0, file.length()).use { out ->
            input.copyTo(out, 256 * 1024)
            session.fsync(out)
          }
        }
        UpdateProfile.write(session, "aurora-tv.apk", file, prefs())
        if (!still()) {
          installer.abandonSession(id)
          return false
        }
        val pending = PendingIntent.getBroadcast(
          ctx,
          id,
          Intent(ctx, UpdateResultReceiver::class.java),
          PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_MUTABLE
        )
        session.commit(pending.intentSender)
      }
      return true
    } catch (e: Exception) {
      // (what was copied keeps its room for days otherwise, and the ordinary way needs that room)
      if (id >= 0) try { installer.abandonSession(id) } catch (_: Exception) {}
      // written down like a refusal, so the app stops holding the prompt back
      prefs().edit()
        .putInt(KEY_STATUS, PackageInstaller.STATUS_FAILURE)
        .putLong(KEY_AT, System.currentTimeMillis())
        .apply()
      throw e
    }
  }

  // ---- the build that goes in when the viewer leaves ----

  @Volatile private var waiting: String? = null
  // Left is when nothing of Aurora can be seen any more. React Native says "background" as soon as anything lies
  // over it: Android asking whether Aurora may hear the microphone, the assistant.
  @Volatile private var gone = false
  // One of Android's own screens, opened from here: whoever is in it comes back.
  @Volatile private var beside = false

  private fun aside(screen: Intent) {
    beside = true
    try {
      ctx.startActivity(screen)
    } catch (e: Exception) {
      beside = false
      throw e
    }
  }

  private val seen = object : Application.ActivityLifecycleCallbacks {
    override fun onActivityStarted(a: Activity) { gone = false }
    override fun onActivityResumed(a: Activity) { beside = false }
    override fun onActivityStopped(a: Activity) {
      if (a.isChangingConfigurations) return
      gone = true
      leave()
    }
    override fun onActivityCreated(a: Activity, b: Bundle?) {}
    override fun onActivityPaused(a: Activity) {}
    override fun onActivitySaveInstanceState(a: Activity, b: Bundle) {}
    override fun onActivityDestroyed(a: Activity) {}
  }

  init {
    (ctx.applicationContext as? Application)?.registerActivityLifecycleCallbacks(seen)
  }

  override fun invalidate() {
    (ctx.applicationContext as? Application)?.unregisterActivityLifecycleCallbacks(seen)
    cancel()
    super.invalidate()
  }

  @ReactMethod
  fun installOnLeaving(path: String) {
    waiting = path
    UiThreadUtil.runOnUiThread { if (gone) leave() } // (they left while it came)
  }

  private fun leave() {
    if (beside) return
    val path = waiting ?: return
    waiting = null // one attempt per download
    prefs().edit().remove(KEY_RELAUNCH).apply() // (what they went to stays on the screen)
    Thread {
      try {
        if (!putIn(File(path)) { gone }) waiting = path // (they are back already)
      } catch (_: Exception) {}
    }.start()
  }

  /**
   * "Restart now" (2026-10-08): the viewer asked for the update while Aurora
   * is on screen, so the app should come back by itself once the system has
   * replaced it. Written down here; RelaunchReceiver reads it when Android
   * announces the new package, and opens Aurora again if it is recent.
   */
  @ReactMethod
  fun armRelaunch(promise: Promise) {
    try {
      ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        .edit()
        .putLong(KEY_RELAUNCH, System.currentTimeMillis())
        .commit()
      promise.resolve(true)
    } catch (e: Exception) {
      promise.resolve(false)
    }
  }

  /**
   * Android only lets an app open itself from the background when it may
   * "display over other apps" (measured on the Mi TV, Android 14: without it
   * the relaunch is refused as a background activity start). Says whether
   * Aurora has that, and opens the screen where it is granted.
   */
  @ReactMethod
  fun canRelaunch(promise: Promise) {
    promise.resolve(try { Settings.canDrawOverlays(ctx) } catch (e: Exception) { false })
  }

  @ReactMethod
  fun openRelaunchSettings(promise: Promise) {
    val candidates = listOf(
      Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:${ctx.packageName}")),
      Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION),
      Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:${ctx.packageName}"))
    )
    for (i in candidates) {
      try {
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        aside(i)
        promise.resolve(true)
        return
      } catch (_: Exception) {}
    }
    promise.resolve(false)
  }

  /** Can this TV update quietly at all, and how did the last attempt end? */
  @ReactMethod
  fun quietStatus(promise: Promise) {
    val map = Arguments.createMap()
    val prefs = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    map.putBoolean("supported", Build.VERSION.SDK_INT >= Build.VERSION_CODES.S)
    map.putInt("status", prefs.getInt(KEY_STATUS, -999))
    map.putDouble("at", prefs.getLong(KEY_AT, 0L).toDouble())
    promise.resolve(map)
  }

  // Required by NativeEventEmitter for legacy modules.
  @ReactMethod fun addListener(eventName: String) {}
  @ReactMethod fun removeListeners(count: Int) {}

  companion object {
    const val PREFS = "aurora_update"
    const val KEY_RELAUNCH = "relaunchAt"
    const val KEY_STATUS = "quietStatus"
    const val KEY_AT = "quietAt"
    private const val KEY_MARK = "fetchedMark"

    /** Where a build waits for its installation. */
    fun folder(ctx: Context) = File(ctx.cacheDir, "updates")
  }
}

package com.auroratv

import android.app.Application
import android.content.ComponentCallbacks2
import android.content.Context
import android.os.Build
import android.util.Log
import android.webkit.WebView
import com.auroratv.ahead.HeadStart
import com.auroratv.audio.AudioFx
import com.auroratv.audio.AudioFxPackage
import com.auroratv.av.BaseLayer
import com.auroratv.phone.PhonePackage
import com.auroratv.ui.AuroraUiPackage
import com.auroratv.ui.TvCanvas
import com.auroratv.ui.UiTheme
import com.facebook.common.memory.MemoryTrimType
import com.facebook.common.memory.MemoryTrimmable
import com.facebook.common.memory.MemoryTrimmableRegistry
import com.facebook.drawee.backends.pipeline.Fresco
import com.facebook.react.PackageList
import com.facebook.react.ReactApplication
import com.facebook.react.ReactHost
import com.facebook.react.ReactNativeApplicationEntryPoint.loadReactNative
import com.facebook.react.bridge.BridgeReactContext
import com.facebook.react.common.assets.ReactFontManager
import com.facebook.react.defaults.DefaultReactHost.getDefaultReactHost
import com.facebook.react.modules.fresco.FrescoModule
import com.facebook.react.shell.MainPackageConfig
import com.facebook.react.soloader.OpenSourceMergedSoMapping
import com.facebook.soloader.SoLoader
import java.util.concurrent.CopyOnWriteArrayList
import kotlin.concurrent.thread

class MainApplication : Application(), ReactApplication {

  /**
   * Fresco's memory caches register here, so the system's onTrimMemory reaches them. React Native
   * gives them a registry that does nothing: the picture cache would only shrink when the app dies.
   */
  private val trimRegistry =
      object : MemoryTrimmableRegistry {
        val trimmables = CopyOnWriteArrayList<MemoryTrimmable>()

        override fun registerMemoryTrimmable(trimmable: MemoryTrimmable) {
          trimmables.add(trimmable)
        }

        override fun unregisterMemoryTrimmable(trimmable: MemoryTrimmable) {
          trimmables.remove(trimmable)
        }
      }

  /** React Native's own Fresco configuration plus the registry above. FrescoModule starts Fresco with it. */
  private fun frescoConfig(): MainPackageConfig {
    // getDefaultConfigBuilder wants a ReactContext but only reads its application context, and
    // there is no React instance yet
    @Suppress("DEPRECATION")
    val builder = FrescoModule.getDefaultConfigBuilder(BridgeReactContext(applicationContext))
    builder.setMemoryTrimmableRegistry(trimRegistry)
    return MainPackageConfig(builder.build())
  }

  override val reactHost: ReactHost by lazy {
    TvCanvas.host(getDefaultReactHost(
      context = applicationContext,
      packageList =
        PackageList(this, frescoConfig()).packages.apply {
          add(UpdaterPackage())
          add(DevicePackage())
          add(TrailersPackage())
          add(AudioFxPackage())
          add(RemotePackage())
          add(AuroraUiPackage())
          if (BuildConfig.PHONE) add(PhonePackage())
        },
      jsMainModulePath = if (BuildConfig.PHONE) "index.phone" else "index", // what Metro serves to a development build
    ))
  }

  /**
   * React Native's own libraries take a fifth of a second to load on a small TV. They are loaded beside what
   * Android does with the app meanwhile; whoever needs one sooner waits for that one only.
   */
  override fun attachBaseContext(base: Context) {
    super.attachBaseContext(TvCanvas.of(base))
    thread(name = "aurora-libs") {
      try {
        SoLoader.init(this, OpenSourceMergedSoMapping)
        for (lib in listOf("reactnative", "appmodules", "hermestooling")) SoLoader.loadLibrary(lib)
      } catch (t: Throwable) {
        Log.w("AuroraStart", "libraries: ${t.message}") // (React Native loads them itself, then)
      }
    }
  }

  override fun onCreate() {
    super.onCreate()
    // React Native keeps cookies through the web view, which loaded all of Chromium with the first request
    // (0.15 s of every start, and its memory). Aurora's apps sign every request themselves (X-Session) and
    // show no web page: with the web view off, no cookie is kept or sent.
    if (Build.VERSION.SDK_INT >= 28) runCatching { WebView.disableWebView() } // (throws when somebody was first)
    // react-native-video asks these about every film (night mode and dialogue boost; the head start;
    // Dolby Vision in two layers)
    AudioFx.install()
    HeadStart.install()
    BaseLayer(this).install()
    loadReactNative(this)
    ReactFontManager.getInstance().addCustomFont("Aurora", UiTheme.letters(this)) // src/typeface.ts
    thread(name = "aurora-host") { reactHost } // (made beside the activity, which asks for it first thing)
  }

  /** The app's code sets out before the activity has a page for it. */
  fun startReact() {
    TvCanvas.tellReact(this) // (the code asks for the screen's size as it loads)
    reactHost.start()
  }

  /**
   * Off the screen (UI_HIDDEN): the memory caches are emptied; pictures a view still holds stay, and
   * everything is on disk. Running low WHILE on screen only trims them.
   */
  override fun onTrimMemory(level: Int) {
    super.onTrimMemory(level)
    val type =
        when {
          level >= ComponentCallbacks2.TRIM_MEMORY_UI_HIDDEN -> MemoryTrimType.OnAppBackgrounded
          level >= ComponentCallbacks2.TRIM_MEMORY_RUNNING_CRITICAL ->
              MemoryTrimType.OnSystemMemoryCriticallyLowWhileAppInForeground
          else -> null
        } ?: return
    HeadStart.drop("memory")
    for (t in trimRegistry.trimmables) {
      try {
        t.trim(type)
      } catch (_: Throwable) {}
    }
    if (type == MemoryTrimType.OnAppBackgrounded) {
      try {
        if (Fresco.hasBeenInitialized()) Fresco.getImagePipeline().clearMemoryCaches()
      } catch (_: Throwable) {}
    }
  }
}

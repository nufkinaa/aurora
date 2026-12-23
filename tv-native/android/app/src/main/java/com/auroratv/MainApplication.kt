package com.auroratv

import android.app.Application
import android.content.ComponentCallbacks2
import android.content.Context
import android.os.Build
import android.webkit.WebView
import com.auroratv.ahead.HeadStart
import com.auroratv.audio.AudioFx
import com.auroratv.audio.AudioFxPackage
import com.auroratv.av.BaseLayer
import com.auroratv.phone.PhonePackage
import com.auroratv.ui.AuroraUiPackage
import com.auroratv.ui.TvCanvas
import com.auroratv.ui.UiTheme
import com.auroratv.ui.image.AuroraBitmaps
import com.auroratv.ui.image.PictureFetcher
import com.facebook.common.memory.MemoryTrimType
import com.facebook.common.memory.MemoryTrimmable
import com.facebook.common.memory.MemoryTrimmableRegistry
import com.facebook.drawee.backends.pipeline.Fresco
import com.facebook.imagepipeline.backends.okhttp3.OkHttpNetworkFetcher.OkHttpNetworkFetchState
import com.facebook.imagepipeline.producers.NetworkFetcher
import com.facebook.react.PackageList
import com.facebook.react.ReactApplication
import com.facebook.react.ReactHost
import com.facebook.react.ReactNativeApplicationEntryPoint.loadReactNative
import com.facebook.react.bridge.BridgeReactContext
import com.facebook.react.common.assets.ReactFontManager
import com.facebook.react.defaults.DefaultReactHost.getDefaultReactHost
import com.facebook.react.modules.fresco.FrescoModule
import com.facebook.react.modules.network.OkHttpClientProvider
import com.facebook.react.shell.MainPackageConfig
import java.util.concurrent.CopyOnWriteArrayList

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

  /** React Native's own Fresco configuration plus the registry above and our fetcher. FrescoModule starts Fresco with it. */
  private fun frescoConfig(): MainPackageConfig {
    // getDefaultConfigBuilder wants a ReactContext but only reads its application context, and
    // there is no React instance yet
    // (it makes its own web client from the factory: this once it gets ours)
    OkHttpClientProvider.setOkHttpClientFactory { PictureFetcher.client(OkHttpClientProvider.createClientBuilder()) }
    @Suppress("DEPRECATION")
    val builder = FrescoModule.getDefaultConfigBuilder(BridgeReactContext(applicationContext))
    OkHttpClientProvider.setOkHttpClientFactory(null)
    @Suppress("UNCHECKED_CAST")
    (builder.networkFetcher as? NetworkFetcher<OkHttpNetworkFetchState>)?.let { builder.setNetworkFetcher(PictureFetcher(it)) }
    builder.setMemoryTrimmableRegistry(trimRegistry)
    return MainPackageConfig(builder.build())
  }

  override val reactHost: ReactHost by lazy {
    AuroraBitmaps.ahead(this)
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

  override fun attachBaseContext(base: Context) = super.attachBaseContext(TvCanvas.of(base))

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
    ServerLine.install()
    loadReactNative(this)
    ReactFontManager.getInstance().addCustomFont("Aurora", UiTheme.letters(this)) // src/typeface.ts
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

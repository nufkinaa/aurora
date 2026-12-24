package com.auroratv.ui

import android.content.Context
import android.content.res.Configuration
import android.os.Bundle
import com.auroratv.BuildConfig
import com.facebook.react.ReactHost
import com.facebook.react.interfaces.fabric.ReactSurface
import com.facebook.react.uimanager.DisplayMetricsHolder
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.roundToInt

/**
 * The TV app is laid out [WIDTH] dp wide on every panel (src/canvas.tsx). Panels say 960, 1280 or 1920,
 * so the app takes a density of its own, at which this panel IS that wide: nothing has to be scaled, the
 * letters are sharp and hardware layers can be used. Should the panel's size change while the app runs,
 * the density stays and canvas.tsx scales the difference.
 */
internal object TvCanvas {
  private const val WIDTH = 1080f
  private var dpi = 0

  fun of(base: Context): Context {
    if (BuildConfig.PHONE) return base
    if (dpi == 0) {
      val m = base.resources.displayMetrics
      dpi = (max(m.widthPixels, m.heightPixels) * 160f / WIDTH).roundToInt()
    }
    return base.createConfigurationContext(Configuration().apply {
      fontScale = 0f // (as the TV has it; Android 7 would set it to 1)
      densityDpi = dpi
    })
  }

  /**
   * React Native asks the display itself, which knows nothing of ours, and does so again whenever a page is
   * made, the settings change or the display turns: letters would then be measured narrower than they are
   * drawn. So it is put right at once ([host]) and before every drawing (MainActivity).
   */
  fun tellReact(app: Context) {
    if (BuildConfig.PHONE) return
    DisplayMetricsHolder.initDisplayMetricsIfNotInitialized(app)
    val ours = app.resources.displayMetrics
    val screen = DisplayMetricsHolder.getScreenDisplayMetrics()
    if (screen.density == ours.density) return
    screen.density = ours.density
    screen.densityDpi = ours.densityDpi
  }

  fun host(host: ReactHost): ReactHost =
    if (BuildConfig.PHONE) host
    else object : ReactHost by host {
      override fun createSurface(context: Context, moduleName: String, initialProps: Bundle?): ReactSurface =
        host.createSurface(context, moduleName, initialProps).also { tellReact(context.applicationContext) }

      override fun onConfigurationChanged(context: Context) {
        host.onConfigurationChanged(context)
        tellReact(context.applicationContext)
      }
    }

  /** Whether nothing is scaled: a hardware layer is a picture made before that, and would come out soft. */
  fun drawnOneToOne(context: Context): Boolean {
    val m = context.resources.displayMetrics
    return abs(m.widthPixels / m.density / WIDTH - 1f) < 0.01f
  }
}

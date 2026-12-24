package com.auroratv.ui.image

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.util.SparseArray
import com.auroratv.BuildConfig
import com.auroratv.R
import kotlin.concurrent.thread

/**
 * The baked pictures the native views draw themselves (res/drawable-nodpi, made by
 * tools/gen_night.py and gen_play_kit.py): decoded once, at their own size.
 */
object AuroraBitmaps {
  private val cache = SparseArray<Bitmap>() // (asked in every frame: a map would make an object of each number)

  /** What the first screen is drawn with, decoded while the app starts: not on the UI thread, in its first frame. */
  fun ahead(context: Context) {
    thread(name = "baked pictures") {
      raw(context, R.drawable.aurora_horizon_air)
      raw(context, if (BuildConfig.PHONE) R.drawable.aurora_hero_scrim else R.drawable.aurora_hero_side)
    }
  }

  @Synchronized
  fun raw(context: Context, resId: Int): Bitmap? {
    cache[resId]?.let { return it }
    return try {
      val opts = BitmapFactory.Options().apply {
        inScaled = false
        inPreferredConfig = Bitmap.Config.ARGB_8888
      }
      BitmapFactory.decodeResource(context.resources, resId, opts)?.also { cache.put(resId, it) }
    } catch (_: Throwable) {
      null
    }
  }
}

package com.auroratv.ui.image

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.util.SparseArray

/**
 * The baked pictures the native views draw themselves (res/drawable-nodpi, made by
 * tools/gen_ambient.py): decoded once, at their own size. UI thread only.
 */
object AuroraBitmaps {
  private val cache = SparseArray<Bitmap>() // (asked in every frame: a map would make an object of each number)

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

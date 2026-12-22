package com.auroratv.ui.image

import android.content.Context
import android.graphics.Paint
import android.net.Uri
import com.facebook.drawee.drawable.ScalingUtils
import com.facebook.drawee.generic.GenericDraweeHierarchy
import com.facebook.drawee.generic.GenericDraweeHierarchyBuilder
import com.facebook.drawee.generic.RoundingParams
import com.facebook.imagepipeline.common.ResizeOptions
import com.facebook.imagepipeline.postprocessors.IterativeBoxBlurPostProcessor
import com.facebook.imagepipeline.request.ImageRequest
import com.facebook.imagepipeline.request.ImageRequestBuilder
import com.facebook.imagepipeline.request.Postprocessor
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.ReadableMap
import com.facebook.react.bridge.WritableMap
import com.facebook.react.modules.fresco.ImageCacheControl
import com.facebook.react.modules.fresco.ReactNetworkImageRequest
import com.facebook.react.uimanager.PixelUtil
import com.facebook.react.views.imagehelper.ImageSource
import org.json.JSONObject

/**
 * Asks Fresco for a picture with the SAME request React Native's `<Image>` (ReactImageView.kt) builds,
 * so the native views and the React ones share every cache level: same address and same options is
 * the same cache key.
 */
object AuroraImages {
  /** The paint flags Android's BitmapDrawable draws with (FILTER_BITMAP | DITHER), for the shade strips. */
  val BITMAP_PAINT: Paint = Paint(Paint.FILTER_BITMAP_FLAG or Paint.DITHER_FLAG)

  fun uriOf(context: Context, source: String): Uri = ImageSource(context, source).uri

  /** `resize`: the view's px size when the picture is to be decoded at it. `blurDp`: `blurRadius` (0 = none). */
  fun request(uri: Uri, headers: ReadableMap?, resize: ResizeOptions?, blurDp: Float): ImageRequest {
    val builder =
      ImageRequestBuilder.newBuilderWithSource(uri)
        .setPostprocessor(blurPostprocessor(blurDp))
        .setResizeOptions(resize)
        .setAutoRotateEnabled(true)
        .setProgressiveRenderingEnabled(false)
        .setLowestPermittedRequestLevel(ImageRequest.RequestLevel.FULL_FETCH)
    return ReactNetworkImageRequest.fromBuilderWithHeaders(builder, headers, ImageCacheControl.DEFAULT)
  }

  private fun blurPostprocessor(blurDp: Float): Postprocessor? {
    if (blurDp <= 0f) return null
    val pixelBlurRadius = PixelUtil.toPixelFromDIP(blurDp).toInt() / 2
    return if (pixelBlurRadius == 0) null else IterativeBoxBlurPostProcessor(2, pixelBlurRadius)
  }

  fun hierarchy(context: Context, scaleType: ScalingUtils.ScaleType, fadeDurationMs: Int): GenericDraweeHierarchy {
    val h =
      GenericDraweeHierarchyBuilder(context.resources)
        .setRoundingParams(RoundingParams.fromCornersRadius(0f).apply { setPaintFilterBitmap(true) })
        .build()
    h.actualImageScaleType = scaleType
    val rp = h.roundingParams
    if (rp != null) {
      rp.roundingMethod = RoundingParams.RoundingMethod.BITMAP_ONLY
      h.roundingParams = rp
    }
    h.fadeDuration = fadeDurationMs
    return h
  }

  /** `{"X-Session": …}` (api.ts imgSrc) as the map `<Image headers>` carries. */
  fun headersOf(json: String?): ReadableMap? {
    if (json.isNullOrEmpty()) return null
    return try {
      val o = JSONObject(json)
      if (o.length() == 0) return null
      val m: WritableMap = Arguments.createMap()
      val keys = o.keys()
      while (keys.hasNext()) {
        val k = keys.next()
        m.putString(k, o.optString(k, ""))
      }
      m
    } catch (_: Throwable) {
      null
    }
  }
}

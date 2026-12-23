package com.auroratv.ui.view

import com.facebook.react.bridge.ReadableArray
import com.facebook.react.module.annotations.ReactModule
import com.facebook.react.uimanager.ThemedReactContext
import com.facebook.react.uimanager.annotations.ReactProp
import com.facebook.react.views.view.ReactViewGroup
import com.facebook.react.views.view.ReactViewManager

/** src/specs/AuroraHeroArtNativeComponent.ts. */
@ReactModule(name = AuroraHeroArtManager.NAME)
class AuroraHeroArtManager : ReactViewManager() {

  override fun getName() = NAME

  override fun createViewInstance(context: ThemedReactContext): ReactViewGroup = AuroraHeroArtView(context)

  @ReactProp(name = "link")
  fun setLink(view: ReactViewGroup, v: String?) { a(view).linkProp = v ?: "" }

  @ReactProp(name = "uri")
  fun setUri(view: ReactViewGroup, v: String?) { a(view).uri = v ?: "" }

  @ReactProp(name = "headersJson")
  fun setHeadersJson(view: ReactViewGroup, v: String?) { a(view).headersJson = v ?: "" }

  @ReactProp(name = "fallbackUri")
  fun setFallbackUri(view: ReactViewGroup, v: String?) { a(view).fallbackUri = v ?: "" }

  @ReactProp(name = "fallbackHeadersJson")
  fun setFallbackHeadersJson(view: ReactViewGroup, v: String?) { a(view).fallbackHeadersJson = v ?: "" }

  @ReactProp(name = "fallbackBlur", defaultFloat = 0f)
  fun setFallbackBlur(view: ReactViewGroup, v: Float) { a(view).fallbackBlur = v }

  @ReactProp(name = "progress", defaultDouble = 0.0)
  fun setProgress(view: ReactViewGroup, v: Double) { a(view).progress = v }

  @ReactProp(name = "power", defaultDouble = 1.0)
  fun setPower(view: ReactViewGroup, v: Double) { a(view).power = v }

  @ReactProp(name = "bend", defaultDouble = 0.0)
  fun setBend(view: ReactViewGroup, v: Double) { a(view).bend = v }

  @ReactProp(name = "stands", defaultDouble = 1.0)
  fun setStands(view: ReactViewGroup, v: Double) { a(view).stands = v }

  @ReactProp(name = "moving", defaultBoolean = false)
  fun setMoving(view: ReactViewGroup, v: Boolean) { a(view).moving = v }

  @ReactProp(name = "fadeOutAt", defaultDouble = 0.0)
  fun setFadeOutAt(view: ReactViewGroup, v: Double) { a(view).fadeOutAt = v }

  @ReactProp(name = "fadeInAt", defaultDouble = 0.0)
  fun setFadeInAt(view: ReactViewGroup, v: Double) { a(view).fadeInAt = v }

  override fun receiveCommand(view: ReactViewGroup, commandId: String, args: ReadableArray?) {
    when (commandId) {
      "film" -> if (args != null && args.size() > 3) a(view).onFilm(args.getInt(0), args.getDouble(1), args.getDouble(2), args.getBoolean(3))
      else -> super.receiveCommand(view, commandId, args)
    }
  }

  override fun onAfterUpdateTransaction(view: ReactViewGroup) {
    super.onAfterUpdateTransaction(view)
    a(view).applyProps()
  }

  override fun prepareToRecycleView(reactContext: ThemedReactContext, view: ReactViewGroup): ReactViewGroup? {
    a(view).resetForRecycle()
    return super.prepareToRecycleView(reactContext, view)
  }

  override fun onDropViewInstance(view: ReactViewGroup) {
    a(view).onDropped()
    super.onDropViewInstance(view)
  }

  private fun a(v: ReactViewGroup) = v as AuroraHeroArtView

  companion object {
    const val NAME = "AuroraHeroArt"
  }
}

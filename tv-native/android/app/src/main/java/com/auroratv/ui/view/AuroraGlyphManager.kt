package com.auroratv.ui.view

import android.graphics.Color
import com.facebook.react.module.annotations.ReactModule
import com.facebook.react.uimanager.SimpleViewManager
import com.facebook.react.uimanager.ThemedReactContext
import com.facebook.react.uimanager.annotations.ReactProp

/** src/specs/AuroraGlyphNativeComponent.ts. */
@ReactModule(name = AuroraGlyphManager.NAME)
class AuroraGlyphManager : SimpleViewManager<AuroraGlyphView>() {

  override fun getName() = NAME

  override fun createViewInstance(context: ThemedReactContext) = AuroraGlyphView(context)

  @ReactProp(name = "art")
  fun setArt(view: AuroraGlyphView, v: String?) { view.art = v ?: "" }

  @ReactProp(name = "ink", customType = "Color")
  fun setInk(view: AuroraGlyphView, v: Int?) { view.ink = v ?: Color.WHITE }

  companion object {
    const val NAME = "AuroraGlyph"
  }
}

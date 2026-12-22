package com.auroratv.ui.view

import com.facebook.react.bridge.ReadableArray
import com.facebook.react.module.annotations.ReactModule
import com.facebook.react.uimanager.SimpleViewManager
import com.facebook.react.uimanager.ThemedReactContext
import com.facebook.react.uimanager.annotations.ReactProp

/** src/specs/AuroraCardNativeComponent.ts. */
@ReactModule(name = AuroraCardManager.NAME)
class AuroraCardManager : SimpleViewManager<AuroraCardView>() {

  override fun getName() = NAME

  override fun createViewInstance(context: ThemedReactContext): AuroraCardView = AuroraCardView(context)

  // ---- props -------------------------------------------------------------------------

  @ReactProp(name = "uri")
  fun setUri(view: AuroraCardView, v: String?) { view.uri = v ?: "" }

  @ReactProp(name = "headersJson")
  fun setHeadersJson(view: AuroraCardView, v: String?) { view.headersJson = v ?: "" }

  @ReactProp(name = "sized")
  fun setSized(view: AuroraCardView, v: Boolean) { view.sized = v }

  @ReactProp(name = "retryUri")
  fun setRetryUri(view: AuroraCardView, v: String?) { view.retryUri = v ?: "" }

  @ReactProp(name = "backupUri")
  fun setBackupUri(view: AuroraCardView, v: String?) { view.backupUri = v ?: "" }

  @ReactProp(name = "backupHeadersJson")
  fun setBackupHeadersJson(view: AuroraCardView, v: String?) { view.backupHeadersJson = v ?: "" }

  @ReactProp(name = "blurUri")
  fun setBlurUri(view: AuroraCardView, v: String?) { view.blurUri = v ?: "" }

  @ReactProp(name = "shade")
  fun setShade(view: AuroraCardView, v: String?) { view.shade = v ?: "none" }

  @ReactProp(name = "brighten")
  fun setBrighten(view: AuroraCardView, v: Boolean) { view.brighten = v }

  @ReactProp(name = "tile")
  fun setTile(view: AuroraCardView, v: Boolean) { view.tile = v }

  @ReactProp(name = "decor")
  fun setDecor(view: AuroraCardView, v: String?) { view.decorJson = v ?: "" }

  @ReactProp(name = "textMode")
  fun setTextMode(view: AuroraCardView, v: String?) { view.textMode = v ?: "" }

  @ReactProp(name = "t1")
  fun setT1(view: AuroraCardView, v: String?) { view.t1 = v ?: "" }

  @ReactProp(name = "t2")
  fun setT2(view: AuroraCardView, v: String?) { view.t2 = v ?: "" }

  @ReactProp(name = "t3")
  fun setT3(view: AuroraCardView, v: String?) { view.t3 = v ?: "" }

  @ReactProp(name = "raised")
  fun setRaised(view: AuroraCardView, v: Boolean) { view.raised = v }

  @ReactProp(name = "tagNew")
  fun setTagNew(view: AuroraCardView, v: Boolean) { view.tagNew = v }

  @ReactProp(name = "tagKind")
  fun setTagKind(view: AuroraCardView, v: String?) { view.tagKind = v ?: "" }

  @ReactProp(name = "pct", defaultInt = -1)
  fun setPct(view: AuroraCardView, v: Int) { view.pct = v }

  @ReactProp(name = "frameBar")
  fun setFrameBar(view: AuroraCardView, v: Boolean) { view.frameBar = v }

  @ReactProp(name = "tileTitle")
  fun setTileTitle(view: AuroraCardView, v: String?) { view.tileTitle = v ?: "" }

  @ReactProp(name = "xGlyph")
  fun setXGlyph(view: AuroraCardView, v: Boolean) { view.xGlyph = v }

  override fun onAfterUpdateTransaction(view: AuroraCardView) {
    super.onAfterUpdateTransaction(view)
    view.applyProps()
  }

  // ---- events / commands ---------------------------------------------------------------

  override fun getExportedCustomDirectEventTypeConstants(): MutableMap<String, Any> =
    super.getExportedCustomDirectEventTypeConstants().withEvents(
      "topImageLoaded" to "onImageLoaded", "topImageFailed" to "onImageFailed", "topImageRetry" to "onImageRetry",
    )

  override fun receiveCommand(view: AuroraCardView, commandId: String, args: ReadableArray?) {
    when (commandId) {
      "unpark" -> view.unpark()
      else -> super.receiveCommand(view, commandId, args)
    }
  }

  // ---- lifecycle -----------------------------------------------------------------------

  override fun prepareToRecycleView(reactContext: ThemedReactContext, view: AuroraCardView): AuroraCardView? {
    view.resetForRecycle()
    return super.prepareToRecycleView(reactContext, view)
  }

  override fun onDropViewInstance(view: AuroraCardView) {
    view.onDropped()
    super.onDropViewInstance(view)
  }

  companion object {
    const val NAME = "AuroraCard"
  }
}

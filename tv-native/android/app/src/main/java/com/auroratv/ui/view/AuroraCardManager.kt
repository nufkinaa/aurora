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

  @ReactProp(name = "backupUri")
  fun setBackupUri(view: AuroraCardView, v: String?) { view.backupUri = v ?: "" }

  @ReactProp(name = "backupHeadersJson")
  fun setBackupHeadersJson(view: AuroraCardView, v: String?) { view.backupHeadersJson = v ?: "" }

  @ReactProp(name = "backupSized")
  fun setBackupSized(view: AuroraCardView, v: Boolean) { view.backupSized = v }

  @ReactProp(name = "guess")
  fun setGuess(view: AuroraCardView, v: Boolean) { view.guess = v }

  @ReactProp(name = "blurUri")
  fun setBlurUri(view: AuroraCardView, v: String?) { view.blurUri = v ?: "" }

  @ReactProp(name = "title")
  fun setTitle(view: AuroraCardView, v: String?) { view.title = v ?: "" }

  @ReactProp(name = "sub")
  fun setSub(view: AuroraCardView, v: String?) { view.sub = v ?: "" }

  @ReactProp(name = "mine")
  fun setMine(view: AuroraCardView, v: String?) { view.mine = v ?: "" }

  @ReactProp(name = "here")
  fun setHere(view: AuroraCardView, v: Boolean) { view.here = v }

  @ReactProp(name = "away")
  fun setAway(view: AuroraCardView, v: Boolean) { view.away = v }

  @ReactProp(name = "pct", defaultInt = -1)
  fun setPct(view: AuroraCardView, v: Int) { view.pct = v }

  @ReactProp(name = "going")
  fun setGoing(view: AuroraCardView, v: Boolean) { view.going = v }

  @ReactProp(name = "tileTitle")
  fun setTileTitle(view: AuroraCardView, v: String?) { view.tileTitle = v ?: "" }

  override fun onAfterUpdateTransaction(view: AuroraCardView) {
    super.onAfterUpdateTransaction(view)
    view.applyProps()
  }

  // ---- events / commands ---------------------------------------------------------------

  override fun getExportedCustomDirectEventTypeConstants(): MutableMap<String, Any> =
    super.getExportedCustomDirectEventTypeConstants().withEvents(
      "topImageLoaded" to "onImageLoaded", "topImageFailed" to "onImageFailed",
    )

  override fun receiveCommand(view: AuroraCardView, commandId: String, args: ReadableArray?) {
    when (commandId) {
      "again" -> view.again()
      else -> super.receiveCommand(view, commandId, args)
    }
  }

  // ---- lifecycle -----------------------------------------------------------------------

  override fun onDropViewInstance(view: AuroraCardView) {
    view.onDropped()
    super.onDropViewInstance(view)
  }

  companion object {
    const val NAME = "AuroraCard"
  }
}

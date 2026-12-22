package com.auroratv.ui.view

import com.facebook.react.bridge.ReadableArray
import com.facebook.react.module.annotations.ReactModule
import com.facebook.react.uimanager.ThemedReactContext
import com.facebook.react.uimanager.annotations.ReactProp
import com.facebook.react.views.view.ReactViewGroup
import com.facebook.react.views.view.ReactViewManager

/** src/specs/AuroraSlideColumnNativeComponent.ts. */
@ReactModule(name = AuroraSlideColumnManager.NAME)
class AuroraSlideColumnManager : ReactViewManager() {

  override fun getName() = NAME

  override fun createViewInstance(context: ThemedReactContext): ReactViewGroup = AuroraSlideColumnView(context)

  @ReactProp(name = "targets")
  fun setTargets(view: ReactViewGroup, v: ReadableArray?) { c(view).setTargets(v) }

  @ReactProp(name = "link")
  fun setLink(view: ReactViewGroup, v: String?) { c(view).setLink(v) }

  override fun receiveCommand(view: ReactViewGroup, commandId: String, args: ReadableArray?) {
    when (commandId) {
      "slideTo" -> if (args != null && args.size() > 0) c(view).slideTo(args.getDouble(0))
      else -> super.receiveCommand(view, commandId, args)
    }
  }

  override fun getExportedCustomDirectEventTypeConstants(): MutableMap<String, Any> =
    super.getExportedCustomDirectEventTypeConstants().withEvents("topRowFocus" to "onRowFocus")

  override fun prepareToRecycleView(reactContext: ThemedReactContext, view: ReactViewGroup): ReactViewGroup? {
    c(view).resetForRecycle()
    return super.prepareToRecycleView(reactContext, view)
  }

  override fun onDropViewInstance(view: ReactViewGroup) {
    c(view).onDropped()
    super.onDropViewInstance(view)
  }

  private fun c(v: ReactViewGroup) = v as AuroraSlideColumnView

  companion object {
    const val NAME = "AuroraSlideColumn"
  }
}

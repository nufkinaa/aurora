package com.auroratv.ui.view

import com.facebook.react.module.annotations.ReactModule
import com.facebook.react.uimanager.ThemedReactContext
import com.facebook.react.uimanager.annotations.ReactProp
import com.facebook.react.views.view.ReactViewGroup
import com.facebook.react.views.view.ReactViewManager

/** src/specs/AuroraRowNativeComponent.ts. */
@ReactModule(name = AuroraRowManager.NAME)
class AuroraRowManager : ReactViewManager() {

  override fun getName() = NAME

  override fun createViewInstance(context: ThemedReactContext): ReactViewGroup = AuroraRowView(context)

  @ReactProp(name = "step", defaultDouble = 0.0)
  fun setStep(view: ReactViewGroup, v: Double) { r(view).aim.step = v }

  @ReactProp(name = "lead", defaultInt = 1)
  fun setLead(view: ReactViewGroup, v: Int) { r(view).aim.lead = v }

  @ReactProp(name = "contentLeft", defaultDouble = 0.0)
  fun setContentLeft(view: ReactViewGroup, v: Double) { r(view).aim.contentLeft = v }

  @ReactProp(name = "count", defaultInt = 0)
  fun setCount(view: ReactViewGroup, v: Int) { r(view).aim.count = v }

  @ReactProp(name = "most", defaultInt = Int.MAX_VALUE)
  fun setMost(view: ReactViewGroup, v: Int) { r(view).aim.most = v }

  override fun onAfterUpdateTransaction(view: ReactViewGroup) {
    super.onAfterUpdateTransaction(view)
    r(view).fit()
  }

  override fun prepareToRecycleView(reactContext: ThemedReactContext, view: ReactViewGroup): ReactViewGroup? {
    r(view).resetForRecycle()
    return super.prepareToRecycleView(reactContext, view)
  }

  override fun onDropViewInstance(view: ReactViewGroup) {
    r(view).onDropped()
    super.onDropViewInstance(view)
  }

  private fun r(v: ReactViewGroup) = v as AuroraRowView

  companion object {
    const val NAME = "AuroraRow"
  }
}

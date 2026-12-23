package com.auroratv.ui.view

import com.facebook.react.module.annotations.ReactModule
import com.facebook.react.uimanager.ThemedReactContext
import com.facebook.react.views.view.ReactViewGroup
import com.facebook.react.views.view.ReactViewManager

/** src/specs/AuroraWallNativeComponent.ts. */
@ReactModule(name = AuroraWallManager.NAME)
class AuroraWallManager : ReactViewManager() {

  override fun getName() = NAME

  override fun createViewInstance(context: ThemedReactContext): ReactViewGroup = AuroraWallView(context)

  companion object {
    const val NAME = "AuroraWall"
  }
}

package com.auroratv.ui

import com.auroratv.ui.view.AuroraCardManager
import com.auroratv.ui.view.AuroraFocusableManager
import com.auroratv.ui.view.AuroraGlyphManager
import com.auroratv.ui.view.AuroraHeroArtManager
import com.auroratv.ui.view.AuroraRailPanelManager
import com.auroratv.ui.view.AuroraRowManager
import com.auroratv.ui.view.AuroraSlideColumnManager
import com.auroratv.ui.view.AuroraWallManager
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.uimanager.ViewManager

/** The TV's native views (src/specs) and the small module beside them. */
class AuroraUiPackage : ReactPackage {
  override fun createNativeModules(ctx: ReactApplicationContext): List<NativeModule> = listOf(AuroraUiModule(ctx))

  override fun createViewManagers(ctx: ReactApplicationContext): List<ViewManager<*, *>> =
    listOf(
      AuroraFocusableManager(),
      AuroraCardManager(),
      AuroraRowManager(),
      AuroraSlideColumnManager(),
      AuroraHeroArtManager(),
      AuroraRailPanelManager(),
      AuroraGlyphManager(),
      AuroraWallManager(),
    )
}

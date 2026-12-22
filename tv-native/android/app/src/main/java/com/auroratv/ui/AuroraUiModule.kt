package com.auroratv.ui

import com.auroratv.BuildConfig
import com.auroratv.ui.card.CardDecor
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod

/** JS: `NativeModules.AuroraUi` (src/nativeUi.ts). */
class AuroraUiModule(ctx: ReactApplicationContext) : ReactContextBaseJavaModule(ctx) {
  override fun getName() = "AuroraUi"

  override fun getConstants(): Map<String, Any> = mapOf("versionCode" to BuildConfig.VERSION_CODE)

  /** src/theme.ts, before the first native view mounts (synchronous for the same reason). */
  @ReactMethod(isBlockingSynchronousMethod = true)
  fun setTheme(json: String): Boolean {
    UiTheme.set(json)
    return true
  }

  /**
   * The card's styles, handed over once per launch: the cards carry the short key this returns as
   * their `decor`. Synchronous, so the key is valid before the first card that carries it mounts.
   */
  @ReactMethod(isBlockingSynchronousMethod = true)
  fun setCardDecor(json: String): String = CardDecor.register(json)
}

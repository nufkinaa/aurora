package com.auroratv

import com.auroratv.ahead.HeadStartModule
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.uimanager.ViewManager

/** AuroraDevice (DeviceModule.kt): what the box is and how it is coping; AuroraArt (ArtPrefetchModule.kt);
 *  AuroraVoice (VoiceModule.kt): voice search with the remote's microphone.
 *  AuroraAv (AvModule.kt): what it plays, the screen's frame rate, passthrough;
 *  AuroraAhead (ahead/HeadStartModule.kt): the bytes of the film that is about to play. */
class DevicePackage : ReactPackage {
  override fun createNativeModules(ctx: ReactApplicationContext): List<NativeModule> =
    listOf(DeviceModule(ctx), ArtPrefetchModule(ctx), VoiceModule(ctx), AvModule(ctx), HeadStartModule(ctx))

  override fun createViewManagers(ctx: ReactApplicationContext): List<ViewManager<*, *>> = emptyList()
}

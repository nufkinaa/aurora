package com.auroratv.ui.view

import android.view.View
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.ReactContext
import com.facebook.react.bridge.WritableMap
import com.facebook.react.uimanager.UIManagerHelper
import com.facebook.react.uimanager.events.Event

/** One event of a native view, by the name JS registered (`topPress` → `onPress`). Never coalesced. */
private class ViewEvent(surfaceId: Int, viewTag: Int, private val name: String, private val data: WritableMap) :
  Event<ViewEvent>(surfaceId, viewTag) {
  override fun getEventName() = name
  override fun canCoalesce() = false
  override fun getEventData(): WritableMap = data
}

/** Send `name` to this view's JS component. */
internal fun View.emit(name: String, fill: WritableMap.() -> Unit = {}) {
  val ctx = context as? ReactContext ?: return
  try {
    UIManagerHelper.getEventDispatcherForReactTag(ctx, id)
      ?.dispatchEvent(ViewEvent(UIManagerHelper.getSurfaceId(ctx), id, name, Arguments.createMap().apply(fill)))
  } catch (_: Throwable) {}
}

/** A manager's own events beside React Native's: `"topPress" to "onPress"`. */
internal fun MutableMap<String, Any>?.withEvents(vararg events: Pair<String, String>): MutableMap<String, Any> {
  val m = this?.toMutableMap() ?: HashMap()
  for ((name, prop) in events) m[name] = mapOf("registrationName" to prop)
  return m
}

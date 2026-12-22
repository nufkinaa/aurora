package com.auroratv.ui.rail

import com.auroratv.ui.Links

/**
 * The rail's slide (0 shut, 1 open): the strip, always mounted, owns and animates it; the panel,
 * mounted only while the rail is open, follows it.
 */
class RailLink {
  interface Listener {
    fun onRailSlide(slide: Double)
  }

  var slide = 0.0
    private set
  private val listeners = ArrayList<Listener>()

  fun publish(value: Double) {
    slide = value
    for (i in listeners.indices) listeners[i].onRailSlide(value)
  }

  fun add(l: Listener) {
    if (!listeners.contains(l)) listeners.add(l)
  }

  fun remove(l: Listener) {
    listeners.remove(l)
  }

  companion object {
    val links = Links { RailLink() }
  }
}

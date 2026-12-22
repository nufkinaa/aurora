package com.auroratv.ui.home

import com.auroratv.ui.Links

/** What Home's sliding column tells the picture behind it: how far it has slid. */
class ColumnLink {
  interface Listener {
    /** The column drew a new offset (dp). */
    fun onColumnOffset(offset: Double)
  }

  var offset = 0.0
    private set
  private val listeners = ArrayList<Listener>()

  fun publishOffset(value: Double) {
    offset = value
    for (i in listeners.indices) listeners[i].onColumnOffset(value)
  }

  fun add(l: Listener) {
    if (!listeners.contains(l)) listeners.add(l)
  }

  fun remove(l: Listener) {
    listeners.remove(l)
  }

  companion object {
    val links = Links { ColumnLink() }
  }
}

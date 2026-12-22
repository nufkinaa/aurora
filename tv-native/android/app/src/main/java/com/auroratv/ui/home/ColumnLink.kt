package com.auroratv.ui.home

import com.auroratv.ui.Links

/** What Home's sliding column tells its billboard art: its offset, and whether focus is in the hero. */
class ColumnLink {
  interface Listener {
    /** The column drew a new offset (dp). */
    fun onColumnOffset(offset: Double)

    /** Focus moved between the hero and the shelves. */
    fun onColumnTop(atTop: Boolean)
  }

  var offset = 0.0
    private set
  var atTop = true
    private set
  private val listeners = ArrayList<Listener>()

  fun publishOffset(value: Double) {
    offset = value
    for (i in listeners.indices) listeners[i].onColumnOffset(value)
  }

  fun publishTop(value: Boolean) {
    if (atTop == value) return
    atTop = value
    for (i in listeners.indices) listeners[i].onColumnTop(value)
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

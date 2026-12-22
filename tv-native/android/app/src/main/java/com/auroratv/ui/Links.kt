package com.auroratv.ui

/**
 * Two native views of one screen that follow each other are siblings, mounted and dropped
 * independently: they meet at an object found by the `link` string JS gives both. UI thread only.
 */
class Links<T>(private val make: () -> T) {
  private class Entry<T>(val value: T) { var refs = 0 }
  private val entries = HashMap<String, Entry<T>>()

  fun acquire(key: String): T = entries.getOrPut(key) { Entry(make()) }.also { it.refs++ }.value

  fun release(key: String) {
    val e = entries[key] ?: return
    if (--e.refs <= 0) entries.remove(key)
  }
}

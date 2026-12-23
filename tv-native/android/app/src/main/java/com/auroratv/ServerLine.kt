package com.auroratv

import com.facebook.react.modules.network.NetworkingModule

/** The connection everything the app asks the server for goes over (src/api.ts; pictures and films have their own). */
object ServerLine {
  /**
   * OkHttp asks a server five things at once and lets the rest wait, over HTTP/2 too, where they
   * share one connection. A title page asks for ten, and what a page somebody has already left
   * still asks for went first: the next page waited for it with nothing on the line.
   */
  private const val AT_ONCE = 16

  fun install() = NetworkingModule.setCustomClientBuilder { its ->
    val line = its.build().dispatcher // (the one every request goes through)
    if (line.maxRequestsPerHost != AT_ONCE) line.maxRequestsPerHost = AT_ONCE
  }
}

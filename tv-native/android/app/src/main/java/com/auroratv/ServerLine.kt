package com.auroratv

import com.facebook.react.modules.network.NetworkingModule
import java.util.concurrent.TimeUnit

/** The connection everything the app asks the server for goes over (src/api.ts; pictures and films have their own). */
object ServerLine {
  /**
   * OkHttp asks a server five things at once and lets the rest wait, over HTTP/2 too, where they
   * share one connection. A title page asks for ten, and what a page somebody has already left
   * still asks for went first: the next page waited for it with nothing on the line.
   */
  private const val AT_ONCE = 16

  /**
   * A connection that died without a word (the TV slept, the router forgot it) took every question
   * after that into the void too: 45 s of waiting each, "Try again" the same. Asked every 10 s
   * whether it is there, it is given up at the second silence and what waits goes over a new one.
   */
  private const val THERE_S = 10L

  fun install() = NetworkingModule.setCustomClientBuilder { its ->
    its.pingInterval(THERE_S, TimeUnit.SECONDS)
    val line = its.build().dispatcher // (the one every request goes through)
    if (line.maxRequestsPerHost != AT_ONCE) line.maxRequestsPerHost = AT_ONCE
  }
}

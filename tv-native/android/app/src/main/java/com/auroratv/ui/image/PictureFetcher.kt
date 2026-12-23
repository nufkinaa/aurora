package com.auroratv.ui.image

import java.util.concurrent.TimeUnit
import okhttp3.OkHttpClient

/**
 * What fetches the pictures, with what React Native's own lacks.
 *
 * AN END TO WAITING ([client]). Its client waits for ever. A server that is gone between a question and
 * its answer (a power cut) never says another word, and five such questions are all that may be open to
 * one server: no picture came again until Aurora was started anew.
 */
object PictureFetcher {
  /** `silentMs`: so long without a word, and it is over. (The stills of a season may have to be cut from its files first.) */
  fun client(builder: OkHttpClient.Builder, silentMs: Long = 60_000): OkHttpClient =
    builder
      .connectTimeout(10, TimeUnit.SECONDS)
      .readTimeout(silentMs, TimeUnit.MILLISECONDS)
      .build()
}

package com.auroratv.ui.image

import com.facebook.imagepipeline.backends.okhttp3.OkHttpNetworkFetcher.OkHttpNetworkFetchState
import com.facebook.imagepipeline.producers.Consumer
import com.facebook.imagepipeline.producers.NetworkFetcher
import java.io.InputStream
import java.util.concurrent.TimeUnit
import okhttp3.ConnectionPool
import okhttp3.Dispatcher
import okhttp3.OkHttpClient
import okhttp3.Response

/**
 * React Native's own fetcher of pictures, with what it lacks.
 *
 * AN END TO WAITING ([client]). Its client waits for ever. A server that is gone between a question and
 * its answer (a power cut) never says another word, and five such questions are all that may be open to
 * one server: no picture came again until Aurora was started anew.
 *
 * "FOR NOW" ([passing]). A server that has much to do does not keep a card waiting: it sends the size it
 * has, or the whole original, and says that this is for a minute. The picture cache does not hear that and
 * kept it on this TV for good: soft pictures behind titles, posters of four times the memory. Such a one
 * is drawn, and asked for again next time.
 */
class PictureFetcher(private val rn: NetworkFetcher<OkHttpNetworkFetchState>) : NetworkFetcher<OkHttpNetworkFetchState> by rn {
  override fun fetch(state: OkHttpNetworkFetchState, callback: NetworkFetcher.Callback) =
    rn.fetch(state, object : NetworkFetcher.Callback by callback {
      override fun onResponse(response: InputStream, responseLength: Int) {
        if (forNow.get() == true) state.onNewResultStatusFlags = Consumer.DO_NOT_CACHE_ENCODED
        callback.onResponse(response, responseLength)
      }
    })

  companion object {
    private const val AT_ONCE = 8
    private const val KEEP_S = 600 // (a still cut while its film is still coming is for ten minutes)

    /** What the answer in hand says of itself. (OkHttp calls the interceptor and the fetcher on one thread, one after the other.) */
    private val forNow = ThreadLocal<Boolean>()

    /** Is this answer only for the moment? */
    fun passing(r: Response): Boolean = r.cacheControl.maxAgeSeconds in 1..KEEP_S

    /** `silentMs`: so long without a word, and it is over. (The stills of a season may have to be cut from its files first.) */
    fun client(builder: OkHttpClient.Builder, silentMs: Long = 60_000): OkHttpClient =
      builder
        .connectTimeout(10, TimeUnit.SECONDS)
        .readTimeout(silentMs, TimeUnit.MILLISECONDS)
        // (five by itself, of which four may be pictures fetched ahead: what is looked at waited for them)
        .dispatcher(Dispatcher().apply { maxRequestsPerHost = AT_ONCE })
        .connectionPool(ConnectionPool(AT_ONCE, 5, TimeUnit.MINUTES)) // (each is kept for the next one)
        .addInterceptor { chain -> chain.proceed(chain.request()).also { forNow.set(passing(it)) } }
        .build()
  }
}

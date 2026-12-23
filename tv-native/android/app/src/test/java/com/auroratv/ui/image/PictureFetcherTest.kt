package com.auroratv.ui.image

import com.facebook.imagepipeline.backends.okhttp3.OkHttpNetworkFetcher.OkHttpNetworkFetchState
import com.facebook.imagepipeline.producers.Consumer
import com.facebook.imagepipeline.producers.FetchState
import com.facebook.imagepipeline.producers.NetworkFetcher
import com.facebook.imagepipeline.producers.ProducerContext
import java.io.IOException
import java.io.InputStream
import java.lang.reflect.Proxy
import java.net.ServerSocket
import java.net.Socket
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread
import okhttp3.Call
import okhttp3.Callback
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class PictureFetcherTest {
  /** A server that answers /silent never, and /<seconds> with a picture to be kept so long. */
  private val socket = ServerSocket(0)
  private val open = ArrayList<Socket>()
  init {
    thread(isDaemon = true) { try { while (true) serve(socket.accept().also { synchronized(open) { open.add(it) } }) } catch (_: IOException) {} }
  }
  private fun serve(s: Socket) = thread(isDaemon = true) {
    try {
      val lines = s.getInputStream().bufferedReader()
      while (true) {
        val path = (lines.readLine() ?: break).split(" ")[1]
        while (!lines.readLine().isNullOrEmpty()) Unit
        if (path == "/silent") continue
        s.getOutputStream().write("HTTP/1.1 200 OK\r\nCache-Control: public, max-age=${path.drop(1)}\r\nContent-Length: 2\r\n\r\nok".toByteArray())
      }
    } catch (_: IOException) {}
  }
  @After fun close() {
    socket.close()
    synchronized(open) { open.forEach { it.close() } }
  }
  private fun ask(path: String) = Request.Builder().url("http://127.0.0.1:${socket.localPort}/$path").build()
  private fun <T> dumb(of: Class<T>): T = of.cast(Proxy.newProxyInstance(of.classLoader, arrayOf(of)) { _, _, _ -> null })

  @Test fun `a server that falls silent does not keep every other picture`() {
    val client = PictureFetcher.client(OkHttpClient.Builder(), silentMs = 300)
    val said = CountDownLatch(13)
    var came = 0
    for (path in List(12) { "silent" } + "604800") client.newCall(ask(path)).enqueue(object : Callback {
      override fun onFailure(call: Call, e: IOException) = said.countDown()
      override fun onResponse(call: Call, response: Response) {
        response.close()
        came++
        said.countDown()
      }
    })
    assertTrue("somebody waits for ever", said.await(8, TimeUnit.SECONDS))
    assertEquals(1, came)
  }

  @Test fun `a picture sent only for now is drawn and not kept`() {
    val client = PictureFetcher.client(OkHttpClient.Builder())
    // (what React Native's own does with an answer)
    val rn = object : NetworkFetcher<OkHttpNetworkFetchState> {
      var path = ""
      override fun createFetchState(consumer: Consumer<com.facebook.imagepipeline.image.EncodedImage>, context: ProducerContext) = OkHttpNetworkFetchState(consumer, context)
      override fun fetch(state: OkHttpNetworkFetchState, callback: NetworkFetcher.Callback) = client.newCall(ask(path)).enqueue(object : Callback {
        override fun onFailure(call: Call, e: IOException) = callback.onFailure(e)
        override fun onResponse(call: Call, response: Response) = response.use { callback.onResponse(it.body!!.byteStream(), 2) }
      })
      override fun shouldPropagate(state: OkHttpNetworkFetchState) = true
      override fun onFetchCompletion(state: OkHttpNetworkFetchState, byteSize: Int) = Unit
      override fun getExtraMap(state: OkHttpNetworkFetchState, byteSize: Int): Map<String, String>? = null
    }
    fun flagsOf(seconds: Int): Int {
      rn.path = "$seconds"
      @Suppress("UNCHECKED_CAST")
      val state = rn.createFetchState(dumb(Consumer::class.java) as Consumer<com.facebook.imagepipeline.image.EncodedImage>, dumb(ProducerContext::class.java))
      val done = CountDownLatch(1)
      var flags = -1
      PictureFetcher(rn).fetch(state, object : NetworkFetcher.Callback {
        override fun onResponse(response: InputStream, responseLength: Int) {
          flags = (state as FetchState).onNewResultStatusFlags // (as the pipeline reads them once it has the bytes)
          assertEquals("ok", response.readBytes().decodeToString())
          done.countDown()
        }
        override fun onFailure(throwable: Throwable) = done.countDown()
        override fun onCancellation() = done.countDown()
      })
      assertTrue(done.await(5, TimeUnit.SECONDS))
      return flags
    }
    assertEquals(Consumer.NO_FLAGS, flagsOf(604800))
    assertEquals(Consumer.DO_NOT_CACHE_ENCODED, flagsOf(60))
    assertEquals(Consumer.DO_NOT_CACHE_ENCODED, flagsOf(600)) // (a still while its film is still coming)
    assertEquals(Consumer.NO_FLAGS, flagsOf(86400))
    assertEquals(Consumer.NO_FLAGS, flagsOf(31536000))
  }
}

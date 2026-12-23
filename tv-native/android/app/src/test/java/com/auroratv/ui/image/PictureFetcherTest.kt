package com.auroratv.ui.image

import java.io.IOException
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
}

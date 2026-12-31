package com.versutus.handsfreevoice

import java.util.concurrent.Executor
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okio.ByteString
import okio.ByteString.Companion.toByteString
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class GateBridgeSocketTest {
  private val heard = mutableListOf<String>()
  private val listener = object : WebSocketListener() {
    override fun onOpen(webSocket: WebSocket, response: Response) { heard.add("open ${response.code}") }
    override fun onMessage(webSocket: WebSocket, text: String) { heard.add("text $text") }
    override fun onMessage(webSocket: WebSocket, bytes: ByteString) { heard.add("audio ${bytes.hex()}") }
    override fun onClosed(webSocket: WebSocket, code: Int, reason: String) { heard.add("closed $code $reason") }
    override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) { heard.add("failed ${t.message}") }
  }
  private val request = Request.Builder().url("https://abc.relay.versutus.invalid/v1/voice/stream").build()
  private fun socket() = GateBridgeSocket(request, listener, Executor { it.run() })
  private fun audio(size: Int, value: Int = 1) = ByteArray(size) { value.toByte() }.toByteString()

  private fun GateBridgeSocket.takeNow(): Map<String, Any?>? {
    var taken: Map<String, Any?>? = null
    take { taken = it }
    return taken
  }

  @Test fun holdsAudioUntilThereIsABatchOfIt() {
    val socket = socket()
    var taken: Map<String, Any?>? = null
    socket.take { taken = it }
    assertTrue(socket.send(audio(640, 1)))
    assertTrue(socket.send(audio(640, 2)))
    assertNull(taken)
    assertEquals(1280L, socket.queueSize())
    socket.send(audio(640, 3))
    val frames = taken!!["frames"] as List<*>
    assertEquals(1, frames.size)
    val data = (frames[0] as Map<*, *>)["data"] as String
    assertEquals(audio(640, 1).hex() + audio(640, 2).hex() + audio(640, 3).hex(), data.decodeBase64Hex())
    assertEquals(0L, socket.queueSize())
  }

  @Test fun sendsAControlAtOnceAndKeepsItInItsPlaceAmongTheAudio() {
    val socket = socket()
    socket.send(audio(640, 1))
    socket.send("""{"t":"mute"}""")
    val frames = socket.takeNow()!!["frames"] as List<*>
    assertEquals(listOf("data", "text"), frames.map { (it as Map<*, *>).keys.single() })
  }

  @Test fun closingHandsOverWhatIsQueuedAndTakesNoMore() {
    val socket = socket()
    socket.send(audio(640))
    var taken: Map<String, Any?>? = null
    socket.take { taken = it }
    assertNull(taken)
    assertTrue(socket.close(1000, "call ended"))
    assertEquals(true, taken!!["closed"])
    assertEquals(1000, taken!!["code"])
    assertEquals("call ended", taken!!["reason"])
    assertEquals(1, (taken!!["frames"] as List<*>).size)
    assertFalse(socket.send(audio(640)))
    assertEquals(true, socket.takeNow()!!["closed"])
    // A socket this side closed has nothing more to hear.
    socket.text("late")
    assertEquals(emptyList<String>(), heard)
  }

  @Test fun tellsTheListenerWhatTheRelaySaid() {
    val socket = socket()
    socket.opened()
    socket.text("""{"t":"ready"}""")
    socket.audio("AQID")
    var taken: Map<String, Any?>? = null
    socket.take { taken = it }
    socket.closed(1000, "user")
    socket.text("late")
    assertEquals(listOf("open 101", """text {"t":"ready"}""", "audio 010203", "closed 1000 user"), heard)
    assertEquals(true, taken!!["closed"])
    assertFalse(socket.send(audio(640)))
  }

  @Test fun aLinkThatWentAwayIsAFailureNotAClose() {
    val socket = socket()
    socket.closed(1006, "your PC left the relay")
    assertEquals(listOf("failed your PC left the relay"), heard)
  }
}

private fun String.decodeBase64Hex(): String = java.util.Base64.getDecoder().decode(this).toByteString().hex()

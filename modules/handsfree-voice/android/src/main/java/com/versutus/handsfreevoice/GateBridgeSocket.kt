package com.versutus.handsfreevoice

import java.io.IOException
import java.util.concurrent.Executor
import okhttp3.Protocol
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okio.ByteString
import okio.ByteString.Companion.decodeBase64

/**
 * Audio is held until there is this much of it, 60 ms at 16 kHz PCM16, so a
 * relayed call is about 17 messages a second up rather than 50.
 */
private const val BATCH_BYTES = 1920

/**
 * The media socket of a Gate reached through the relay, whose address only the
 * app's JS can reach. To [HandsfreeGateMedia] it is a [WebSocket] like any
 * other. What the call sends is queued here until JS asks for it ([take]), and
 * what JS heard on the relay is handed to the same listener, in order, on
 * [delivery].
 */
internal class GateBridgeSocket(
  private val linkRequest: Request,
  private val listener: WebSocketListener,
  private val delivery: Executor,
) : WebSocket {
  private class Outbound(val text: String?, val audio: ByteString?)

  private val queue = ArrayDeque<Outbound>()
  private var queuedBytes = 0L
  private var queuedText = false
  private var waiting: ((Map<String, Any?>) -> Unit)? = null
  /** Set once, by whichever side ended the link; nothing is queued after it. */
  private var end: Pair<Int, String>? = null

  override fun request(): Request = linkRequest

  @Synchronized override fun queueSize(): Long = queuedBytes

  override fun send(text: String): Boolean = offer(Outbound(text, null), text.length)

  override fun send(bytes: ByteString): Boolean = offer(Outbound(null, bytes), bytes.size)

  override fun close(code: Int, reason: String?): Boolean = finish(code, reason.orEmpty())

  override fun cancel() { finish(1000, "") }

  /** Answer [resolve] once there is something to send, or the link has ended. */
  fun take(resolve: (Map<String, Any?>) -> Unit) {
    val stale: ((Map<String, Any?>) -> Unit)?
    synchronized(this) {
      stale = waiting
      waiting = resolve
    }
    stale?.invoke(mapOf("frames" to emptyList<Any>()))
    answer()
  }

  fun opened() = hear {
    val response = Response.Builder()
      .request(linkRequest)
      .protocol(Protocol.HTTP_1_1)
      .code(101)
      .message("Switching Protocols")
      .build()
    listener.onOpen(this, response)
  }

  fun text(text: String) = hear { listener.onMessage(this, text) }

  fun audio(base64: String) = hear {
    val bytes = base64.decodeBase64() ?: return@hear
    listener.onMessage(this, bytes)
  }

  /** The relay's side of the link ended: by the Gate, or (1006) lost. */
  fun closed(code: Int, reason: String) = hear {
    if (!finish(code, reason)) return@hear
    if (code == 1006) listener.onFailure(this, IOException(reason), null)
    else listener.onClosed(this, code, reason)
  }

  private fun hear(deliver: () -> Unit) {
    // A frame can still arrive as the call's thread is being shut down.
    runCatching {
      delivery.execute {
        if (synchronized(this) { end == null }) deliver()
      }
    }
  }

  private fun offer(frame: Outbound, size: Int): Boolean {
    synchronized(this) {
      if (end != null) return false
      queue.addLast(frame)
      queuedBytes += size
      if (frame.text != null) queuedText = true
    }
    answer()
    return true
  }

  private fun finish(code: Int, reason: String): Boolean {
    synchronized(this) {
      if (end != null) return false
      end = code to reason
    }
    answer()
    return true
  }

  /** Resolved outside the lock: the answer runs the bridge's own code. */
  private fun answer() {
    val resolve: (Map<String, Any?>) -> Unit
    val batch: Map<String, Any?>
    synchronized(this) {
      val asked = waiting ?: return
      val ended = end
      if (ended == null && !queuedText && queuedBytes < BATCH_BYTES) return
      resolve = asked
      waiting = null
      batch = mapOf("frames" to drain()) +
        if (ended == null) emptyMap() else mapOf("closed" to true, "code" to ended.first, "reason" to ended.second)
    }
    resolve(batch)
  }

  /** Caller holds the lock. Neighbouring audio is joined into one frame. */
  private fun drain(): List<Map<String, String>> {
    val frames = mutableListOf<Map<String, String>>()
    var audio = okio.Buffer()
    fun flush() {
      if (audio.size == 0L) return
      frames.add(mapOf("data" to audio.readByteString().base64()))
    }
    for (frame in queue) {
      if (frame.audio != null) {
        audio.write(frame.audio)
      } else {
        flush()
        audio = okio.Buffer()
        frames.add(mapOf("text" to frame.text!!))
      }
    }
    flush()
    queue.clear()
    queuedBytes = 0L
    queuedText = false
    return frames
  }
}

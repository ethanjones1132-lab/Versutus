package com.versutus.handsfreevoice

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class PlaybackLoopTest {
  private fun chunk(size: Int = 48) = PlaybackChunk(1, ByteArray(size))
  /**
   * The hang-up path: `stop()` flips `running` and interrupts the thread while
   * it sleeps on an empty buffer. An uncaught `InterruptedException` here took
   * the whole app down.
   */
  @Test fun anInterruptedSleepEndsTheLoopAndRestoresTheInterruptFlag() {
    Thread.interrupted()
    try {
      PlaybackLoop(
        isRunning = { true },
        drain = { null },
        write = { throw AssertionError("an empty buffer must not be written") },
        sleepMs = { throw InterruptedException("call ended") },
      ).run()
      assertTrue("the interrupt flag was swallowed", Thread.interrupted())
    } finally {
      Thread.interrupted()
    }
  }

  @Test fun aFailingWriteEndsTheLoopWithoutPropagating() {
    var writes = 0
    var failure: Throwable? = null
    PlaybackLoop(
      isRunning = { true },
      drain = { chunk() },
      write = {
        writes += 1
        throw IllegalStateException("the AudioTrack is gone")
      },
      onFailure = { failure = it },
    ).run()
    assertEquals(1, writes)
    assertEquals("the AudioTrack is gone", failure?.message)
  }

  @Test fun theLoopEndsWhenTheCallIsNoLongerRunning() {
    var writes = 0
    PlaybackLoop(
      isRunning = { writes < 3 },
      drain = { chunk() },
      write = { writes += 1 },
      sleepMs = { throw AssertionError("queued audio must be written, not slept on") },
    ).run()
    assertEquals(3, writes)
  }

  @Test fun drainedAudioIsHandedToTheTrack() {
    val written = mutableListOf<ByteArray>()
    var drained = 0
    PlaybackLoop(
      isRunning = { drained < 2 },
      drain = {
        drained += 1
        PlaybackChunk(1, ByteArray(4) { 9 })
      },
      write = { written.add(it.pcm) },
      sleepMs = { throw AssertionError("queued audio must be written, not slept on") },
    ).run()
    assertEquals(2, written.size)
    assertEquals(listOf(9.toByte(), 9.toByte()), written.map { it.first() })
  }

  @Test fun anEmptyBufferSleepsRatherThanSpinning() {
    var sleeps = 0
    PlaybackLoop(
      isRunning = { sleeps == 0 },
      drain = { null },
      write = { throw AssertionError("an empty buffer must not be written") },
      sleepMs = { sleeps += 1 },
    ).run()
    assertEquals(1, sleeps)
  }
}

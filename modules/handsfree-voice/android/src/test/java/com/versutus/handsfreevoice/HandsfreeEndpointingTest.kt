package com.versutus.handsfreevoice

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class HandsfreeEndpointingTest {
  @Test
  fun configuredThresholdsMatchThePlan() {
    assertEquals(900L, HandsfreeEndpointing.COMPLETE_SILENCE_MS)
    assertEquals(60_000L, HandsfreeEndpointing.UTTERANCE_CEILING_MS)
    assertEquals(10_000L, HandsfreeEndpointing.NO_SPEECH_TIMEOUT_MS)
  }

  @Test
  fun silenceBeforeSpeechIsNoSpeech() {
    val endpointing = HandsfreeEndpointing()
    endpointing.begin(0)
    assertFalse(endpointing.shouldFinishForSilence(900))
    assertFalse(endpointing.hasHeardSpeech())
    assertFalse(endpointing.noSpeechTimedOut(9_999))
    assertTrue(endpointing.noSpeechTimedOut(10_000))
  }

  @Test
  fun completeSilenceAfterVoiceFinishesTheTurn() {
    val endpointing = HandsfreeEndpointing()
    endpointing.begin(0)
    endpointing.onVoice(1_000)
    assertFalse(endpointing.shouldFinishForSilence(1_500))
    assertTrue(endpointing.shouldFinishForSilence(1_900))
    assertFalse(endpointing.noSpeechTimedOut(20_000))
  }

  @Test
  fun aHeardTurnNeverTimesOutOnNoSpeechAndTheWindowIsConfigurable() {
    val endpointing = HandsfreeEndpointing(noSpeechTimeoutMs = 2_500)
    endpointing.begin(0)
    assertFalse(endpointing.noSpeechTimedOut(2_499))
    assertTrue(endpointing.noSpeechTimedOut(2_500))
    endpointing.onVoice(2_600)
    assertFalse(endpointing.noSpeechTimedOut(60_000))
  }

  @Test
  fun utteranceCeilingIsMeasuredFromTheTurnStart() {
    val endpointing = HandsfreeEndpointing()
    endpointing.begin(0)
    endpointing.onVoice(1_000)
    assertFalse(endpointing.isPastCeiling(59_999))
    assertTrue(endpointing.isPastCeiling(60_000))
  }

  @Test
  fun resetForgetsTheTurn() {
    val endpointing = HandsfreeEndpointing()
    endpointing.begin(0)
    endpointing.onVoice(500)
    endpointing.reset()
    assertFalse(endpointing.hasHeardSpeech())
    assertFalse(endpointing.isPastCeiling(100_000))
  }
}

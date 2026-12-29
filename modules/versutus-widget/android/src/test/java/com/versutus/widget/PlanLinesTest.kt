package com.versutus.widget

import org.junit.Assert.assertEquals
import org.junit.Test
import java.time.ZoneId
import java.time.ZonedDateTime
import java.util.Locale

class PlanLinesTest {
  private val zone = ZoneId.of("America/New_York")
  private val locale = Locale.US
  private val now = ZonedDateTime.of(2026, 12, 29, 9, 0, 0, 0, zone).toInstant().toEpochMilli()
  private fun at(day: Int, hour: Int, minute: Int = 0) =
    ZonedDateTime.of(2026, 12, day, hour, minute, 0, 0, zone).toInstant().toEpochMilli()

  @Test fun `a row names the plan and what is left, or says it is out`() {
    assertEquals("Claude · 62% left", PlanLines.row(WidgetPlan("Claude", 62, false)))
    assertEquals("ChatGPT · Out", PlanLines.row(WidgetPlan("ChatGPT", 0, true)))
  }

  @Test fun `the refill is said from the moment the card is drawn`() {
    assertEquals("Refills at 16:58", PlanLines.refill(WidgetPlan("Claude", 62, false, at(29, 16, 58)), now, zone, locale))
    assertEquals("Refills tomorrow 08:00", PlanLines.refill(WidgetPlan("Claude", 62, false, at(30, 8)), now, zone, locale))
    assertEquals("Refills Sat 10:00", PlanLines.refill(WidgetPlan("Claude", 62, false, ZonedDateTime.of(2027, 1, 2, 10, 0, 0, 0, zone).toInstant().toEpochMilli()), now, zone, locale))
    assertEquals("", PlanLines.refill(WidgetPlan("Claude", 62, false), now, zone, locale))
  }

  @Test fun `a refill already past says the number is older than the plan`() {
    assertEquals("Refilled since, open Versutus", PlanLines.refill(WidgetPlan("Claude", 5, false, at(29, 8)), now, zone, locale))
  }

  @Test fun `the read line uses the stamp's own words`() {
    assertEquals("Read Today 08:30", PlanLines.read(at(29, 8, 30), now, zone, locale))
    assertEquals("", PlanLines.read(0L, now, zone, locale))
  }

  @Test fun `each size has room for a set number of plans`() {
    assertEquals(2, PlanLines.room(WidgetVariant.SMALL))
    assertEquals(3, PlanLines.room(WidgetVariant.MEDIUM))
    assertEquals(5, PlanLines.room(WidgetVariant.LARGE))
  }
}

package com.versutus.widget

import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.TextStyle
import java.time.temporal.ChronoUnit
import java.util.Locale

/**
 * The words the Plans card draws, worked out at draw time from the times the
 * app wrote, so "tomorrow" is never left standing on a home screen overnight.
 * Pure, JVM-tested.
 */
object PlanLines {
  /** "62% left", or "Out" when the plan has hit its limit. */
  fun left(plan: WidgetPlan): String = if (plan.out) "Out" else "${plan.left}% left"

  /** "Claude · 62% left": one row of the card. */
  fun row(plan: WidgetPlan): String = "${plan.name} · ${left(plan)}"

  /**
   * When the limit refills, said from now. A refill already past means the
   * number on the card is older than the plan, so it says so instead.
   */
  fun refill(plan: WidgetPlan, now: Long, zone: ZoneId, locale: Locale): String {
    if (plan.resetsAt <= 0L) return ""
    if (plan.resetsAt <= now) return "Refilled since, open Versutus"
    val at = Instant.ofEpochMilli(plan.resetsAt).atZone(zone)
    val today = Instant.ofEpochMilli(now).atZone(zone).toLocalDate()
    val days = ChronoUnit.DAYS.between(today, at.toLocalDate())
    val time = at.format(DateTimeFormatter.ofPattern("HH:mm", locale))
    return when {
      days <= 0L -> "Refills at $time"
      days == 1L -> "Refills tomorrow $time"
      days < 7L -> "Refills ${at.dayOfWeek.getDisplayName(TextStyle.SHORT, locale)} $time"
      else -> "Refills ${at.format(DateTimeFormatter.ofPattern("d MMM", locale))}"
    }
  }

  /** "Read Today 14:12": when the PC read these plans, in the stamp's own words. */
  fun read(plansAt: Long, now: Long, zone: ZoneId, locale: Locale): String {
    if (plansAt <= 0L) return ""
    return "Read" + WidgetStamp.line(plansAt, now, zone, locale).removePrefix("Written")
  }

  /** How many plans each size has room for. */
  fun room(variant: WidgetVariant): Int = when (variant) {
    WidgetVariant.TINY -> 1
    WidgetVariant.SMALL -> 2
    WidgetVariant.MEDIUM -> 3
    WidgetVariant.LARGE -> 5
  }
}

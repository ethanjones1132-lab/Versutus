package com.versutus.widget

import android.content.Context
import android.os.Build
import androidx.compose.runtime.Composable
import androidx.compose.ui.unit.DpSize
import androidx.compose.ui.unit.dp
import androidx.glance.GlanceId
import androidx.glance.GlanceModifier
import androidx.glance.GlanceTheme
import androidx.glance.LocalContext
import androidx.glance.LocalSize
import androidx.glance.action.clickable
import androidx.glance.appwidget.GlanceAppWidget
import androidx.glance.appwidget.SizeMode
import androidx.glance.appwidget.action.actionStartActivity
import androidx.glance.appwidget.cornerRadius
import androidx.glance.appwidget.provideContent
import androidx.glance.background
import androidx.glance.layout.Column
import androidx.glance.layout.Spacer
import androidx.glance.layout.fillMaxSize
import androidx.glance.layout.height
import androidx.glance.layout.padding
import androidx.glance.semantics.contentDescription
import androidx.glance.semantics.semantics
import java.time.ZoneId
import java.util.Locale

/**
 * What is left on each AI plan (FUTURE-ITEMS item 6). It reads the same stored
 * payload as the status card, so one write from the app keeps both current,
 * and a tap opens the app's Usage page. Nothing here reads the network.
 */
class VersutusPlansWidget : GlanceAppWidget() {
  override val sizeMode = SizeMode.Responsive(setOf(SMALL, MEDIUM, LARGE))

  override suspend fun provideGlance(context: Context, id: GlanceId) {
    val parsed = WidgetPayload.parse(WidgetPayloadStore.read(context))
    provideContent {
      GlanceTheme(colors = if (Build.VERSION.SDK_INT >= 31) GlanceTheme.colors else WidgetColors.colors) {
        PlansCard(parsed)
      }
    }
  }

  companion object {
    val SMALL = DpSize(110.dp, 110.dp)
    val MEDIUM = DpSize(250.dp, 110.dp)
    val LARGE = DpSize(250.dp, 250.dp)

    /** The Usage page, through the app's own `versutus://` router. */
    const val USAGE_URI: String = "versutus://usage"
  }
}

@Composable
private fun PlansCard(parsed: WidgetPayload.Parsed) {
  val context = LocalContext.current
  val size = LocalSize.current
  val variant = WidgetLayout.variantFor(size.width.value, size.height.value)
  val now = System.currentTimeMillis()
  val zone = ZoneId.systemDefault()
  val locale = Locale.getDefault()
  Column(
    modifier = GlanceModifier
      .fillMaxSize()
      .background(GlanceTheme.colors.widgetBackground)
      .cornerRadius(android.R.dimen.system_app_widget_background_radius)
      .semantics { contentDescription = plansDescription(parsed, variant, now, zone, locale) }
      .padding(14.dp)
      .clickable(actionStartActivity(openAppIntent(context, VersutusPlansWidget.USAGE_URI))),
  ) {
    val payload = (parsed as? WidgetPayload.Parsed.Ok)?.payload
    when {
      parsed == WidgetPayload.Parsed.NeedsUpdate -> Line("Update Versutus to show plans", bold = true)
      payload == null || payload.plans.isEmpty() -> {
        Line("Plans", bold = true)
        Line("Open Versutus to read your plans", maxLines = 2)
      }
      else -> PlanRows(payload, variant, now, zone, locale)
    }
  }
}

@Composable
private fun PlanRows(payload: WidgetPayload, variant: WidgetVariant, now: Long, zone: ZoneId, locale: Locale) {
  Line("Plans", bold = true)
  for (plan in payload.plans.take(PlanLines.room(variant))) {
    Spacer(GlanceModifier.height(4.dp))
    Line(PlanLines.row(plan), bold = plan.out)
    if (variant == WidgetVariant.LARGE) {
      val refill = PlanLines.refill(plan, now, zone, locale)
      if (refill.isNotEmpty()) Line(refill, secondary = true)
    }
  }
  val read = PlanLines.read(payload.plansAt, now, zone, locale)
  if (read.isNotEmpty()) {
    Spacer(GlanceModifier.height(6.dp))
    Line(read, secondary = true)
  }
}

/** The card as one sentence for TalkBack, naming only the rows this size draws. */
internal fun plansDescription(
  parsed: WidgetPayload.Parsed, variant: WidgetVariant, now: Long, zone: ZoneId, locale: Locale,
): String {
  val payload = when (parsed) {
    is WidgetPayload.Parsed.Ok -> parsed.payload
    WidgetPayload.Parsed.NeedsUpdate -> return "Versutus plans: update the app to show plans"
    WidgetPayload.Parsed.Invalid -> return "Versutus plans: open the app to read your plans"
  }
  if (payload.plans.isEmpty()) return "Versutus plans: open the app to read your plans"
  val parts = ArrayList<String>()
  for (plan in payload.plans.take(PlanLines.room(variant))) {
    val refill = if (variant == WidgetVariant.LARGE) PlanLines.refill(plan, now, zone, locale) else ""
    parts.add(listOf(plan.name, PlanLines.left(plan), refill).filter { it.isNotEmpty() }.joinToString(", "))
  }
  val read = PlanLines.read(payload.plansAt, now, zone, locale)
  if (read.isNotEmpty()) parts.add(read)
  return "Versutus plans: " + parts.joinToString(". ")
}

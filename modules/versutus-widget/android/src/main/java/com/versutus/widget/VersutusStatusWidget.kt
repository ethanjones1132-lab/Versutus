package com.versutus.widget

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import androidx.compose.runtime.Composable
import androidx.compose.ui.unit.DpSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.glance.GlanceId
import androidx.glance.GlanceModifier
import androidx.glance.GlanceTheme
import androidx.glance.LocalContext
import androidx.glance.LocalSize
import androidx.glance.action.clickable
import androidx.glance.appwidget.GlanceAppWidget
import androidx.glance.currentState
import androidx.glance.appwidget.SizeMode
import androidx.glance.appwidget.action.actionStartActivity
import androidx.glance.appwidget.cornerRadius
import androidx.glance.appwidget.provideContent
import androidx.glance.background
import androidx.glance.layout.Alignment
import androidx.glance.layout.Box
import androidx.glance.layout.Column
import androidx.glance.layout.Row
import androidx.glance.layout.Spacer
import androidx.glance.layout.fillMaxSize
import androidx.glance.layout.fillMaxWidth
import androidx.glance.layout.height
import androidx.glance.layout.padding
import androidx.glance.layout.size
import androidx.glance.layout.width
import androidx.glance.semantics.contentDescription
import androidx.glance.semantics.semantics
import androidx.glance.text.FontWeight
import androidx.glance.text.Text
import androidx.glance.text.TextStyle
import java.time.ZoneId
import java.util.Locale

class VersutusStatusWidget : GlanceAppWidget() {
  override val sizeMode = SizeMode.Responsive(setOf(TINY, SMALL, MEDIUM, LARGE))

  override suspend fun provideGlance(context: Context, id: GlanceId) {
    val parsed = WidgetPayload.parse(WidgetPayloadStore.read(context))
    provideContent {
      GlanceTheme(colors = if (Build.VERSION.SDK_INT >= 31) GlanceTheme.colors else WidgetColors.colors) {
        StatusCard(parsed)
      }
    }
  }

  companion object {
    val TINY = DpSize(57.dp, 57.dp)
    val SMALL = DpSize(110.dp, 110.dp)
    val MEDIUM = DpSize(250.dp, 110.dp)
    val LARGE = DpSize(250.dp, 250.dp)
  }
}

@Composable
private fun StatusCard(parsed: WidgetPayload.Parsed) {
  val context = LocalContext.current
  val size = LocalSize.current
  val variant = WidgetLayout.variantFor(size.width.value, size.height.value)
  val pinned = WidgetConfigState.read(currentState<Preferences>()[stringPreferencesKey(WidgetConfigState.BOT_KEY)])
  val now = System.currentTimeMillis()
  val payload = (parsed as? WidgetPayload.Parsed.Ok)?.payload
  val stamp = payload?.let { WidgetStamp.line(it.writtenAt, now, ZoneId.systemDefault(), Locale.getDefault()) } ?: ""
  val stale = payload?.let { WidgetStamp.isStale(it.writtenAt, now) } ?: false
  val description = widgetDescription(parsed, variant, pinned, stamp, stale)
  Column(
    modifier = GlanceModifier
      .fillMaxSize()
      .background(GlanceTheme.colors.widgetBackground)
      .cornerRadius(android.R.dimen.system_app_widget_background_radius)
      .semantics { contentDescription = description }
      .padding(if (variant == WidgetVariant.TINY) 4.dp else 14.dp)
      .clickable(actionStartActivity(openAppIntent(context, "versutus://chat"))),
  ) {
    when (parsed) {
      is WidgetPayload.Parsed.Ok -> Lines(parsed.payload, variant, pinned, stamp, stale)
      WidgetPayload.Parsed.NeedsUpdate -> Line("Update Versutus to show status", bold = true)
      WidgetPayload.Parsed.Invalid -> {
        Line("Versutus", bold = true)
        Line("Open Versutus to connect")
      }
    }
  }
}

@Composable
private fun Lines(payload: WidgetPayload, variant: WidgetVariant, pinned: String?, stamp: String, stale: Boolean) {
  if (variant == WidgetVariant.TINY) {
    Column {
      Dot(payload.connected)
      Spacer(GlanceModifier.height(3.dp))
      Text(
        text = if (stale) "Stale" else payload.status,
        maxLines = 1,
        style = TextStyle(
          color = GlanceTheme.colors.onSurface,
          fontSize = 10.sp,
          fontWeight = FontWeight.Bold,
        ),
      )
    }
    return
  }
  if (stale) {
    // A frozen card says when it froze, first and bold, before any line reads as live.
    Line("$stamp — not updated since", bold = true)
    Spacer(GlanceModifier.height(4.dp))
  }
  Row(verticalAlignment = Alignment.CenterVertically) {
    Dot(payload.connected)
    Spacer(GlanceModifier.width(6.dp))
    Line(payload.status, bold = true)
  }
  Spacer(GlanceModifier.height(4.dp))
  Line(payload.work)
  if (!payload.redact && variant == WidgetVariant.LARGE && payload.runs.isNotEmpty()) {
    for (run in payload.runs) {
      Spacer(GlanceModifier.height(3.dp))
      Line("${run.title} — ${run.state}")
    }
  }
  if (variant != WidgetVariant.TINY && payload.tallies()) {
    Spacer(GlanceModifier.height(3.dp))
    RoutineTalliesRow(payload)
  }
  val selection = WidgetConfigState.selection(pinned, payload.bots, payload.configBots)
  if (!payload.redact && selection.unavailable) {
    Spacer(GlanceModifier.height(3.dp))
    UnavailableBotRow()
  }
  if (!payload.redact && selection.bots.isNotEmpty()) {
    for (bot in selection.bots) {
      Spacer(GlanceModifier.height(3.dp))
      BotRow(bot)
    }
  }
  if (payload.approvalsPending > 0 && variant != WidgetVariant.SMALL && variant != WidgetVariant.TINY) {
    Spacer(GlanceModifier.height(3.dp))
    DecideRow()
  }
  if (!payload.redact && variant != WidgetVariant.SMALL && payload.result != null) {
    Spacer(GlanceModifier.height(4.dp))
    Line(payload.result, maxLines = if (variant == WidgetVariant.LARGE) 4 else 2)
  }
  Spacer(GlanceModifier.height(6.dp))
  Line(stamp, secondary = true)
}

@Composable
private fun Dot(connected: Boolean) {
  Box(
    modifier = GlanceModifier
      .size(8.dp)
      .cornerRadius(4.dp)
      .background(if (connected) GlanceTheme.colors.primary else GlanceTheme.colors.error),
  ) {}
}

/** Describes only the rows this size renders, with the same freshness facts. */
internal fun widgetDescription(
  parsed: WidgetPayload.Parsed, variant: WidgetVariant, pinned: String?, stamp: String, stale: Boolean,
): String {
  val payload = when (parsed) {
    is WidgetPayload.Parsed.Ok -> parsed.payload
    WidgetPayload.Parsed.NeedsUpdate -> return "Versutus: update the app to show status"
    WidgetPayload.Parsed.Invalid -> return "Versutus: open the app to connect"
  }
  if (variant == WidgetVariant.TINY) {
    val connection = if (payload.connected) "Connected" else "Disconnected"
    return "Versutus: " + if (stale) "Stale. $connection" else payload.status
  }
  val parts = ArrayList<String>()
  if (stale) parts.add("$stamp — not updated since")
  parts.add(payload.status)
  parts.add(payload.work)
  if (!payload.redact && variant == WidgetVariant.LARGE) {
    for (run in payload.runs) parts.add("${run.title} — ${run.state}")
  }
  if (payload.tallies()) parts.add(routineTalliesCopy(payload.routinesFailing, payload.routinesLate))
  if (!payload.redact) {
    val selection = WidgetConfigState.selection(pinned, payload.bots, payload.configBots)
    if (selection.unavailable) {
      parts.add("Bot unavailable")
      parts.add("Open Versutus")
    }
    for (bot in selection.bots) parts.add(bot.label)
  }
  if (payload.approvalsPending > 0 && variant != WidgetVariant.SMALL) parts.add("Decide in Versutus")
  if (!payload.redact && variant != WidgetVariant.SMALL && payload.result != null) parts.add(payload.result)
  parts.add(stamp)
  return "Versutus: " + parts.joinToString(". ")
}

/** One Bot quick-launch row; the tap opens that Bot's chat through the app's router. */
@Composable
private fun BotRow(bot: WidgetBot) {
  val context = LocalContext.current
  Row(
    modifier = GlanceModifier
      .fillMaxWidth()
      .clickable(actionStartActivity(openAppIntent(context, WidgetLinks.botChatUri(bot.id))))
      .padding(vertical = 2.dp),
    verticalAlignment = Alignment.CenterVertically,
  ) {
    Line(bot.label)
  }
}

@Composable
private fun UnavailableBotRow() {
  val context = LocalContext.current
  Column(
    modifier = GlanceModifier
      .fillMaxWidth()
      .clickable(actionStartActivity(openAppIntent(context, "versutus://chat")))
      .padding(vertical = 2.dp),
  ) {
    Line("Bot unavailable", bold = true)
    Line("Open Versutus")
  }
}

/** The approval call to action: it opens the app's own chat, and decides nothing here (ADR 0001). */
@Composable
private fun DecideRow() {
  val context = LocalContext.current
  Row(
    modifier = GlanceModifier
      .clickable(actionStartActivity(openAppIntent(context, "versutus://chat")))
      .padding(vertical = 2.dp),
    verticalAlignment = Alignment.CenterVertically,
  ) {
    Line("Decide in Versutus", bold = true)
  }
}

/** The routine tallies in the words [WidgetLinks.ACTIVITY_URI] is the way into. */
internal fun routineTalliesCopy(failing: Int, late: Int): String {
  val parts = ArrayList<String>(2)
  if (failing > 0) parts.add("$failing failing")
  if (late > 0) parts.add("$late late")
  return parts.joinToString(" · ")
}

/** A payload whose tallies name something the row can answer. */
internal fun WidgetPayload.tallies(): Boolean = routinesFailing > 0 || routinesLate > 0

/** One routine-tallies row; the tap opens the scheduled-work surface, and decides nothing here. */
@Composable
private fun RoutineTalliesRow(payload: WidgetPayload) {
  val context = LocalContext.current
  Row(
    modifier = GlanceModifier
      .fillMaxWidth()
      .clickable(actionStartActivity(openAppIntent(context, WidgetLinks.ACTIVITY_URI)))
      .padding(vertical = 2.dp),
    verticalAlignment = Alignment.CenterVertically,
  ) {
    Line(routineTalliesCopy(payload.routinesFailing, payload.routinesLate), bold = true)
  }
}

@Composable
internal fun Line(text: String, bold: Boolean = false, secondary: Boolean = false, maxLines: Int = 1) {
  Text(
    text = text,
    maxLines = maxLines,
    style = TextStyle(
      color = if (secondary) GlanceTheme.colors.onSurfaceVariant else GlanceTheme.colors.onSurface,
      fontSize = if (bold) 15.sp else if (secondary) 11.sp else 13.sp,
      fontWeight = if (bold) FontWeight.Bold else FontWeight.Normal,
    ),
  )
}

/** Every tap goes through the app's own `versutus://` router; nothing is decided here. */
internal fun openAppIntent(context: Context, uri: String): Intent =
  Intent(Intent.ACTION_VIEW, Uri.parse(uri))
    .setPackage(context.packageName)
    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)

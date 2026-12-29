package com.versutus.widget

import org.json.JSONArray
import org.json.JSONObject

/** A named in-flight run, for the large cell's list. */
data class WidgetRun(val title: String, val state: String)

/** One quick-launch Bot: the id to open, and the name to draw. */
data class WidgetBot(val id: String, val label: String)

/** One plan the Plans card draws. `resetsAt` is 0 when the PC did not say. */
data class WidgetPlan(val name: String, val left: Int, val out: Boolean, val resetsAt: Long = 0L)

/** The v1 to v4 payloads the JS side writes; see VersutusWidget.types.ts. */
data class WidgetPayload(
  val status: String,
  val connected: Boolean,
  val work: String,
  val result: String?,
  val approvalsPending: Int,
  val writtenAt: Long,
  val runs: List<WidgetRun> = emptyList(),
  val bots: List<WidgetBot> = emptyList(),
  /** Version 3: the routine warn tallies. Zero on both counts means silent. */
  val routinesFailing: Int = 0,
  val routinesLate: Int = 0,
  val redact: Boolean = false,
  val configBots: List<WidgetBot> = bots,
  /** Version 4: what is left on each plan, and when the PC read them (0 when unknown). */
  val plans: List<WidgetPlan> = emptyList(),
  val plansAt: Long = 0L,
) {
  sealed interface Parsed {
    data class Ok(val payload: WidgetPayload) : Parsed
    data object NeedsUpdate : Parsed
    data object Invalid : Parsed
  }

  companion object {
    fun parse(json: String?): Parsed {
      if (json.isNullOrBlank()) return Parsed.Invalid
      return try {
        val o = JSONObject(json)
        val version = o.optInt("v", -1)
        when (version) {
          1, 2, 3, 4 -> Unit
          -1 -> return Parsed.Invalid
          else -> return Parsed.NeedsUpdate
        }
        val status = o.optString("status", "")
        val work = o.optString("work", "")
        val approvals = o.optInt("approvalsPending", -1)
        val writtenAt = o.optLong("writtenAt", Long.MIN_VALUE)
        if (status.isBlank() || work.isBlank() || approvals < 0 || writtenAt <= 0 || !o.has("connected")) {
          return Parsed.Invalid
        }
        val result = o.optString("result", "").takeIf { it.isNotBlank() }
        val runs = if (version >= 2) parseRuns(o.optJSONArray("runs")) else emptyList()
        val bots = if (version >= 2) parseBots(o.optJSONArray("bots")) else emptyList()
        // A count the app never wrote reads as silent rather than negative:
        // the JS side clamps before it writes, so only hand-mangled state
        // gets here, and a negative tally would word itself as a debt.
        val routinesFailing = if (version >= 3) o.optInt("routinesFailing", 0).coerceAtLeast(0) else 0
        val routinesLate = if (version >= 3) o.optInt("routinesLate", 0).coerceAtLeast(0) else 0
        val redact = o.optBoolean("redact", false)
        val configBots = when {
          redact -> emptyList()
          o.has("configBots") -> parseBots(o.optJSONArray("configBots"), Int.MAX_VALUE)
          else -> bots
        }
        val plans = if (version >= 4) parsePlans(o.optJSONArray("plans")) else emptyList()
        val plansAt = if (plans.isNotEmpty()) o.optLong("plansAt", 0L).coerceAtLeast(0L) else 0L
        Parsed.Ok(
          WidgetPayload(
            status, o.getBoolean("connected"), work, result, approvals, writtenAt, runs, bots, routinesFailing, routinesLate,
            redact, configBots, plans, plansAt,
          ),
        )
      } catch (_: Exception) {
        Parsed.Invalid
      }
    }

    /** Up to three named runs; a nameless row is skipped rather than drawn blank. */
    private fun parseRuns(array: JSONArray?): List<WidgetRun> {
      if (array == null) return emptyList()
      val runs = ArrayList<WidgetRun>(3)
      for (i in 0 until array.length()) {
        if (runs.size == 3) break
        val item = array.optJSONObject(i) ?: continue
        val title = item.optString("title", "").trim()
        val state = item.optString("state", "").trim()
        if (title.isBlank() || state.isBlank()) continue
        runs.add(WidgetRun(title, state))
      }
      return runs
    }

    /** Up to five plans; a nameless row or a percent outside 0 to 100 is skipped, never guessed. */
    private fun parsePlans(array: JSONArray?): List<WidgetPlan> {
      if (array == null) return emptyList()
      val plans = ArrayList<WidgetPlan>(5)
      for (i in 0 until array.length()) {
        if (plans.size == 5) break
        val item = array.optJSONObject(i) ?: continue
        val name = item.optString("name", "").trim()
        val left = item.optInt("left", -1)
        if (name.isBlank() || left !in 0..100) continue
        val out = item.optBoolean("out", false) || left == 0
        plans.add(WidgetPlan(name, left, out, item.optLong("resetsAt", 0L).coerceAtLeast(0L)))
      }
      return plans
    }

    /** Card rows default to three; configuration reads the complete Roster. */
    private fun parseBots(array: JSONArray?, limit: Int = 3): List<WidgetBot> {
      if (array == null) return emptyList()
      val bots = ArrayList<WidgetBot>(3)
      for (i in 0 until array.length()) {
        if (bots.size == limit) break
        val item = array.optJSONObject(i) ?: continue
        val id = item.optString("id", "").trim()
        val label = item.optString("label", "").trim()
        if (id.isBlank() || label.isBlank()) continue
        bots.add(WidgetBot(id, label))
      }
      return bots
    }
  }
}

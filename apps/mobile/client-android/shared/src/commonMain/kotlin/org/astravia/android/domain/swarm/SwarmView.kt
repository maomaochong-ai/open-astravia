package org.astravia.android.domain.swarm

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.doubleOrNull

/*
 * The session's swarm as the desktop sends it for a phone (`session.swarm` response and event;
 * docs/swarm/core-model.md「适用场景」). The phone only reads it and, while it runs, stops it.
 */

enum class SwarmPhase { Running, Paused, Ending }

enum class PauseReason { UserStop, AppRestart }

/** A worker's state. Kinds a newer desktop adds read as [Idle]. */
sealed interface SwarmMemberState {
    data class Working(val retry: Retry? = null) : SwarmMemberState

    data class WaitingCommand(val label: String, val since: Long?) : SwarmMemberState

    data class WaitingBrowser(val since: Long?) : SwarmMemberState

    data object Idle : SwarmMemberState

    data object Queued : SwarmMemberState

    data class SyncConflict(val files: Int) : SwarmMemberState

    data object RequestFailed : SwarmMemberState

    data object Retired : SwarmMemberState

    data object Paused : SwarmMemberState
}

data class Retry(val used: Int, val max: Int)

data class SwarmTodo(val done: Int, val total: Int) {
    /** 0..1 for a thin progress bar. */
    val fraction: Float get() = if (total <= 0) 0f else (done.toFloat() / total).coerceIn(0f, 1f)
}

data class SwarmMember(
    val name: String,
    /** Dispatch order from 0; the member keeps its colour for the life of the swarm. */
    val colorIndex: Int,
    val state: SwarmMemberState,
    val todo: SwarmTodo?,
    /** US dollars. */
    val costTotal: Double,
)

data class SwarmView(
    val phase: SwarmPhase,
    /** Only when [phase] is [SwarmPhase.Paused]. */
    val pauseReason: PauseReason?,
    val costTotal: Double,
    /** In dispatch order, retired included. */
    val members: List<SwarmMember>,
)

object SwarmApi {
    /**
     * The swarm of a `session.swarm` response or event. `{swarm: null}` and anything malformed
     * (no object, unknown phase) read as no swarm; a member without a name is dropped.
     */
    fun readSwarm(payload: JsonElement?): SwarmView? {
        val swarm = (payload as? JsonObject)?.get("swarm") as? JsonObject ?: return null
        val phase =
            when (swarm.string("phase")) {
                "running" -> SwarmPhase.Running
                "paused" -> SwarmPhase.Paused
                "ending" -> SwarmPhase.Ending
                else -> return null
            }
        val reason =
            if (phase != SwarmPhase.Paused) {
                null
            } else {
                when (swarm.string("pauseReason")) {
                    "user-stop" -> PauseReason.UserStop
                    "app-restart" -> PauseReason.AppRestart
                    else -> null
                }
            }
        val members = (swarm["members"] as? JsonArray).orEmpty().mapIndexedNotNull { index, value -> readMember(value, index) }
        return SwarmView(phase, reason, swarm.number("costTotal") ?: 0.0, members)
    }

    private fun readMember(value: JsonElement, position: Int): SwarmMember? {
        val obj = value as? JsonObject ?: return null
        val name = obj.string("name")?.takeIf(String::isNotEmpty) ?: return null
        val todo = (obj["todo"] as? JsonObject)?.let { t ->
            val done = t.number("done")?.toInt()
            val total = t.number("total")?.toInt()
            if (done != null && total != null) SwarmTodo(done, total) else null
        }
        return SwarmMember(
            name = name,
            colorIndex = obj.number("colorIndex")?.toInt() ?: position,
            state = readState(obj["state"]),
            todo = todo,
            costTotal = obj.number("costTotal") ?: 0.0,
        )
    }

    private fun readState(value: JsonElement?): SwarmMemberState {
        val obj = value as? JsonObject ?: return SwarmMemberState.Idle
        return when (obj.string("kind")) {
            "working" ->
                SwarmMemberState.Working(
                    (obj["retry"] as? JsonObject)?.let { r ->
                        val used = r.number("used")?.toInt()
                        val max = r.number("max")?.toInt()
                        if (used != null && max != null) Retry(used, max) else null
                    },
                )
            "waiting" ->
                when (obj.string("on")) {
                    "command" -> SwarmMemberState.WaitingCommand(obj.string("label").orEmpty(), obj.number("since")?.toLong())
                    "browser" -> SwarmMemberState.WaitingBrowser(obj.number("since")?.toLong())
                    else -> SwarmMemberState.Idle
                }
            "queued" -> SwarmMemberState.Queued
            "blocked" ->
                when (obj.string("reason")) {
                    "sync-conflict" -> SwarmMemberState.SyncConflict(obj.number("files")?.toInt() ?: 0)
                    "request-failed" -> SwarmMemberState.RequestFailed
                    else -> SwarmMemberState.Idle
                }
            "retired" -> SwarmMemberState.Retired
            "paused" -> SwarmMemberState.Paused
            else -> SwarmMemberState.Idle
        }
    }

    private fun JsonObject.string(key: String): String? = (this[key] as? JsonPrimitive)?.takeIf { it.isString }?.content

    private fun JsonObject.number(key: String): Double? = (this[key] as? JsonPrimitive)?.takeUnless { it.isString }?.doubleOrNull
}

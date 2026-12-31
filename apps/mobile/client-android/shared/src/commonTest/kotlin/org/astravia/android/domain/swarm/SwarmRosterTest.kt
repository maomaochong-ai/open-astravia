package org.astravia.android.domain.swarm

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import org.astravia.android.resources.Res
import org.astravia.android.resources.swarm_detail_conflict
import org.astravia.android.resources.swarm_detail_request_failed
import org.astravia.android.resources.swarm_detail_retry
import org.astravia.android.resources.swarm_detail_waiting
import org.astravia.android.resources.swarm_detail_waiting_browser
import org.astravia.android.resources.swarm_notice_ending
import org.astravia.android.resources.swarm_notice_restart
import org.astravia.android.resources.swarm_state_blocked
import org.astravia.android.resources.swarm_state_idle
import org.astravia.android.resources.swarm_state_paused
import org.astravia.android.resources.swarm_state_queued
import org.astravia.android.resources.swarm_state_retired
import org.astravia.android.resources.swarm_state_waiting
import org.astravia.android.resources.swarm_state_working
import org.astravia.android.resources.swarm_summary_blocked
import org.astravia.android.resources.swarm_summary_busy
import org.astravia.android.resources.swarm_summary_paused
import org.astravia.android.resources.swarm_summary_workers
import org.astravia.android.ui.i18n.UiText
import org.astravia.android.ui.i18n.uiText

class SwarmRosterTest {
    private fun json(text: String): JsonElement = Json.parseToJsonElement(text)

    private fun member(index: Int, state: SwarmMemberState, name: String = "w$index", todo: SwarmTodo? = null, cost: Double = 0.0) =
        SwarmMember(name, index, state, todo, cost)

    private fun view(phase: SwarmPhase = SwarmPhase.Running, reason: PauseReason? = null, cost: Double = 1.5, vararg members: SwarmMember) =
        SwarmView(phase, reason, cost, members.toList())

    // Decoding

    @Test
    fun decodesTheWirePayload() {
        val swarm =
            SwarmApi.readSwarm(
                json(
                    """{"swarm":{"phase":"paused","pauseReason":"app-restart","costTotal":2.345,"members":[
                    {"name":"api","colorIndex":0,"state":{"kind":"working","retry":{"used":1,"max":3}},"todo":{"done":2,"total":5},"costTotal":0.5},
                    {"name":"ui","colorIndex":1,"state":{"kind":"waiting","on":"command","label":"bun test","since":1000},"costTotal":1},
                    {"name":"web","colorIndex":2,"state":{"kind":"waiting","on":"browser","since":2000},"costTotal":0},
                    {"name":"db","colorIndex":3,"state":{"kind":"blocked","reason":"sync-conflict","files":4},"costTotal":0},
                    {"name":"io","colorIndex":4,"state":{"kind":"blocked","reason":"request-failed"},"costTotal":0},
                    {"name":"old","colorIndex":5,"state":{"kind":"retired"},"costTotal":0}]}}""",
                ),
            )!!
        assertEquals(SwarmPhase.Paused, swarm.phase)
        assertEquals(PauseReason.AppRestart, swarm.pauseReason)
        assertEquals(2.345, swarm.costTotal)
        assertEquals(listOf("api", "ui", "web", "db", "io", "old"), swarm.members.map { it.name })
        assertEquals(SwarmMemberState.Working(Retry(1, 3)), swarm.members[0].state)
        assertEquals(SwarmTodo(2, 5), swarm.members[0].todo)
        assertEquals(SwarmMemberState.WaitingCommand("bun test", 1000), swarm.members[1].state)
        assertEquals(SwarmMemberState.WaitingBrowser(2000), swarm.members[2].state)
        assertEquals(SwarmMemberState.SyncConflict(4), swarm.members[3].state)
        assertEquals(SwarmMemberState.RequestFailed, swarm.members[4].state)
        assertEquals(SwarmMemberState.Retired, swarm.members[5].state)
    }

    @Test
    fun decodesLeniently() {
        assertNull(SwarmApi.readSwarm(json("""{"swarm":null}""")), "null means the swarm ended")
        assertNull(SwarmApi.readSwarm(json("""{"swarm":{"phase":"someday","costTotal":1,"members":[]}}""")), "an unknown phase is no swarm")
        assertNull(SwarmApi.readSwarm(json("""{"swarm":"nope"}""")))
        assertNull(SwarmApi.readSwarm(json("[]")))
        assertNull(SwarmApi.readSwarm(null))
        val swarm =
            SwarmApi.readSwarm(
                json(
                    """{"swarm":{"phase":"running","costTotal":0,"members":[
                    {"colorIndex":0,"state":{"kind":"working"}},
                    {"name":"fresh","colorIndex":1,"state":{"kind":"daydreaming"}},
                    {"name":"stateless","colorIndex":2}]}}""",
                ),
            )!!
        assertEquals(listOf("fresh", "stateless"), swarm.members.map { it.name }, "a member without a name is dropped")
        assertEquals(listOf(SwarmMemberState.Idle, SwarmMemberState.Idle), swarm.members.map { it.state }, "an unknown state kind reads as idle")
        assertNull(swarm.pauseReason)
    }

    // Roster

    @Test
    fun ordersActiveMembersByStateThenDispatchOrderWithRetiredLast() {
        val roster =
            SwarmRoster(
                view(
                    members = arrayOf(
                        member(0, SwarmMemberState.Idle),
                        member(1, SwarmMemberState.Retired),
                        member(2, SwarmMemberState.Queued),
                        member(3, SwarmMemberState.RequestFailed),
                        member(4, SwarmMemberState.WaitingBrowser(0)),
                        member(5, SwarmMemberState.Working()),
                        member(6, SwarmMemberState.Working()),
                        member(7, SwarmMemberState.Retired),
                    ),
                ),
            )
        assertEquals(listOf("w5", "w6", "w4", "w3", "w2", "w0"), roster.active.map { it.name })
        assertEquals(listOf("w1", "w7"), roster.retired.map { it.name })
    }

    @Test
    fun pausedMembersKeepDispatchOrder() {
        val roster = SwarmRoster(view(SwarmPhase.Paused, PauseReason.UserStop, members = arrayOf(member(2, SwarmMemberState.Paused), member(0, SwarmMemberState.Paused), member(1, SwarmMemberState.Paused))))
        assertEquals(listOf("w0", "w1", "w2"), roster.active.map { it.name })
    }

    @Test
    fun cardDrawsEightBeesAndCountsTheRest() {
        val many = SwarmRoster(view(members = Array(11) { member(it, SwarmMemberState.Working()) } + member(11, SwarmMemberState.Retired)))
        assertEquals(8, many.beeRow.size)
        assertEquals(3, many.overflow, "retired bees are not counted in +N")
        val few = SwarmRoster(view(members = arrayOf(member(0, SwarmMemberState.Working()))))
        assertEquals(1, few.beeRow.size)
        assertEquals(0, few.overflow)
    }

    // Summary

    @Test
    fun runningSummaryCountsBusyAndBlockedThenCost() {
        val roster =
            SwarmRoster(
                view(
                    cost = 12.345,
                    members = arrayOf(
                        member(0, SwarmMemberState.Working()),
                        member(1, SwarmMemberState.WaitingCommand("x", 0)),
                        member(2, SwarmMemberState.SyncConflict(1)),
                        member(3, SwarmMemberState.Idle),
                        member(4, SwarmMemberState.Retired),
                    ),
                ),
            )
        assertEquals(listOf(uiText(Res.string.swarm_summary_busy, 2), uiText(Res.string.swarm_summary_blocked, 1), UiText.Raw("$12.35")), roster.summary)
    }

    @Test
    fun runningSummaryFallsBackToTheWorkerCount() {
        val roster = SwarmRoster(view(cost = 0.0, members = arrayOf(member(0, SwarmMemberState.Idle), member(1, SwarmMemberState.Queued), member(2, SwarmMemberState.Retired))))
        assertEquals(listOf(uiText(Res.string.swarm_summary_workers, 2), UiText.Raw("$0.00")), roster.summary)
        val onlyBlocked = SwarmRoster(view(members = arrayOf(member(0, SwarmMemberState.RequestFailed))))
        assertEquals(listOf(uiText(Res.string.swarm_summary_blocked, 1), UiText.Raw("$1.50")), onlyBlocked.summary)
    }

    @Test
    fun pausedAndEndingSummaries() {
        val members = arrayOf(member(0, SwarmMemberState.Paused), member(1, SwarmMemberState.Paused), member(2, SwarmMemberState.Retired))
        val paused = SwarmRoster(view(SwarmPhase.Paused, PauseReason.AppRestart, 3.0, *members))
        assertEquals(listOf(uiText(Res.string.swarm_summary_paused, 2), UiText.Raw("$3.00")), paused.summary)
        val ending = SwarmRoster(view(SwarmPhase.Ending, null, 3.0, *members))
        assertEquals(listOf(uiText(Res.string.swarm_summary_workers, 2), UiText.Raw("$3.00")), ending.summary)
    }

    @Test
    fun costKeepsTwoDecimalsWithAPoint() {
        assertEquals("$0.05", SwarmRoster.formatCost(0.049))
        assertEquals("$1.00", SwarmRoster.formatCost(1.0))
        assertEquals("$1234.50", SwarmRoster.formatCost(1234.5))
    }

    // Notice and Stop

    @Test
    fun asksForTheComputerOnlyWhereADecisionIsNeeded() {
        fun roster(phase: SwarmPhase, reason: PauseReason? = null) = SwarmRoster(view(phase, reason, members = arrayOf(member(0, SwarmMemberState.Idle))))
        assertEquals(uiText(Res.string.swarm_notice_ending), roster(SwarmPhase.Ending).notice)
        assertEquals(uiText(Res.string.swarm_notice_restart), roster(SwarmPhase.Paused, PauseReason.AppRestart).notice)
        assertNull(roster(SwarmPhase.Paused, PauseReason.UserStop).notice)
        assertNull(roster(SwarmPhase.Running).notice)
    }

    @Test
    fun stopShowsOnlyWhileRunning() {
        assertTrue(SwarmRoster(view(SwarmPhase.Running)).canStop)
        assertFalse(SwarmRoster(view(SwarmPhase.Paused, PauseReason.UserStop)).canStop)
        assertFalse(SwarmRoster(view(SwarmPhase.Ending)).canStop)
    }

    // Row text

    @Test
    fun rowTextPicksTheStateWordAndDetail() {
        val now = 10 * 60_000L + 30_000
        fun text(state: SwarmMemberState) = SwarmRoster.text(state, now)
        assertEquals(SwarmMemberText(uiText(Res.string.swarm_state_working), null), text(SwarmMemberState.Working()))
        assertEquals(SwarmMemberText(uiText(Res.string.swarm_state_working), uiText(Res.string.swarm_detail_retry, 2, 5)), text(SwarmMemberState.Working(Retry(2, 5))))
        assertEquals(
            SwarmMemberText(uiText(Res.string.swarm_state_waiting), uiText(Res.string.swarm_detail_waiting, "bun test", 10)),
            text(SwarmMemberState.WaitingCommand("bun test", 0)),
            "10m30s waited is 10 minutes",
        )
        assertEquals(
            SwarmMemberText(uiText(Res.string.swarm_state_waiting), uiText(Res.string.swarm_detail_waiting_browser, 0)),
            text(SwarmMemberState.WaitingBrowser(now + 5 * 60_000)),
            "a clock ahead of the phone never shows negative minutes",
        )
        assertEquals(SwarmMemberText(uiText(Res.string.swarm_state_blocked), uiText(Res.string.swarm_detail_conflict, 3)), text(SwarmMemberState.SyncConflict(3)))
        assertEquals(SwarmMemberText(uiText(Res.string.swarm_state_blocked), uiText(Res.string.swarm_detail_request_failed)), text(SwarmMemberState.RequestFailed))
        assertEquals(SwarmMemberText(uiText(Res.string.swarm_state_idle), null), text(SwarmMemberState.Idle))
        assertEquals(SwarmMemberText(uiText(Res.string.swarm_state_queued), null), text(SwarmMemberState.Queued))
        assertEquals(SwarmMemberText(uiText(Res.string.swarm_state_retired), null), text(SwarmMemberState.Retired))
        assertEquals(SwarmMemberText(uiText(Res.string.swarm_state_paused), null), text(SwarmMemberState.Paused))
    }
}

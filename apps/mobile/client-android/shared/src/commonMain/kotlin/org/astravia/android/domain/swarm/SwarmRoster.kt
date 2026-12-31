package org.astravia.android.domain.swarm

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

/** What a member's row says: the state word and, where it has one, a detail after it. */
data class SwarmMemberText(val state: UiText, val detail: UiText?)

/** How the swarm is laid out on the phone: card and member list, derived from one [SwarmView]. */
class SwarmRoster(val view: SwarmView) {
    /** Working first, then waiting, blocked, queued, idle; ties and paused members by dispatch order. */
    val active: List<SwarmMember> =
        view.members.filter { it.state != SwarmMemberState.Retired }.sortedWith(compareBy({ rank(it.state) }, { it.colorIndex }))

    /** Retired members in dispatch order, a group of their own after the active ones. */
    val retired: List<SwarmMember> = view.members.filter { it.state == SwarmMemberState.Retired }.sortedBy { it.colorIndex }

    /** The bees the card draws. */
    val beeRow: List<SwarmMember> = active.take(CARD_BEES)

    /** Active members the card shows as "+N". */
    val overflow: Int = (active.size - CARD_BEES).coerceAtLeast(0)

    /** The card's summary parts; the card joins them with " · ". */
    val summary: List<UiText> =
        buildList {
            val workers = active.size
            when (view.phase) {
                SwarmPhase.Running -> {
                    val busy = active.count { it.state is SwarmMemberState.Working || it.isWaiting }
                    val blocked = active.count { it.isBlocked }
                    if (busy > 0) add(uiText(Res.string.swarm_summary_busy, busy))
                    if (blocked > 0) add(uiText(Res.string.swarm_summary_blocked, blocked))
                    if (busy == 0 && blocked == 0) add(uiText(Res.string.swarm_summary_workers, workers))
                }
                SwarmPhase.Paused -> add(uiText(Res.string.swarm_summary_paused, workers))
                SwarmPhase.Ending -> add(uiText(Res.string.swarm_summary_workers, workers))
            }
            add(UiText.Raw(formatCost(view.costTotal)))
        }

    /** Why the phone cannot go on by itself, or null. Decisions are made on the computer. */
    val notice: UiText? =
        when (view.phase) {
            SwarmPhase.Ending -> uiText(Res.string.swarm_notice_ending)
            SwarmPhase.Paused ->
                when (view.pauseReason) {
                    PauseReason.AppRestart -> uiText(Res.string.swarm_notice_restart)
                    PauseReason.UserStop, null -> null
                }
            SwarmPhase.Running -> null
        }

    /** Stopping is the session's abort, which pauses a running swarm; nothing to stop otherwise. */
    val canStop: Boolean = view.phase == SwarmPhase.Running

    companion object {
        const val CARD_BEES = 8

        private val SwarmMember.isWaiting get() = state is SwarmMemberState.WaitingCommand || state is SwarmMemberState.WaitingBrowser
        private val SwarmMember.isBlocked get() = state is SwarmMemberState.SyncConflict || state == SwarmMemberState.RequestFailed

        private fun rank(state: SwarmMemberState): Int =
            when (state) {
                is SwarmMemberState.Working -> 0
                is SwarmMemberState.WaitingCommand, is SwarmMemberState.WaitingBrowser -> 1
                is SwarmMemberState.SyncConflict, SwarmMemberState.RequestFailed -> 2
                SwarmMemberState.Queued -> 3
                SwarmMemberState.Idle -> 4
                SwarmMemberState.Paused -> 5
                SwarmMemberState.Retired -> 6
            }

        /** "$%.2f", with the point always a point. */
        fun formatCost(usd: Double): String {
            val cents = kotlin.math.floor(usd.coerceAtLeast(0.0) * 100 + 0.5 + 1e-9).toLong()
            return "$${cents / 100}.${(cents % 100).toString().padStart(2, '0')}"
        }

        /** The state word and detail of a row; `now` is epoch milliseconds, for how long a wait has lasted. */
        fun text(state: SwarmMemberState, now: Long): SwarmMemberText =
            when (state) {
                is SwarmMemberState.Working ->
                    SwarmMemberText(uiText(Res.string.swarm_state_working), state.retry?.let { uiText(Res.string.swarm_detail_retry, it.used, it.max) })
                is SwarmMemberState.WaitingCommand ->
                    SwarmMemberText(uiText(Res.string.swarm_state_waiting), uiText(Res.string.swarm_detail_waiting, state.label, minutes(state.since, now)))
                is SwarmMemberState.WaitingBrowser ->
                    SwarmMemberText(uiText(Res.string.swarm_state_waiting), uiText(Res.string.swarm_detail_waiting_browser, minutes(state.since, now)))
                SwarmMemberState.Idle -> SwarmMemberText(uiText(Res.string.swarm_state_idle), null)
                SwarmMemberState.Queued -> SwarmMemberText(uiText(Res.string.swarm_state_queued), null)
                is SwarmMemberState.SyncConflict ->
                    SwarmMemberText(uiText(Res.string.swarm_state_blocked), uiText(Res.string.swarm_detail_conflict, state.files))
                SwarmMemberState.RequestFailed -> SwarmMemberText(uiText(Res.string.swarm_state_blocked), uiText(Res.string.swarm_detail_request_failed))
                SwarmMemberState.Retired -> SwarmMemberText(uiText(Res.string.swarm_state_retired), null)
                SwarmMemberState.Paused -> SwarmMemberText(uiText(Res.string.swarm_state_paused), null)
            }

        private fun minutes(since: Long?, now: Long): Int = if (since == null) 0 else maxOf(0L, (now - since) / 60_000L).toInt()
    }
}

package org.astravia.android.domain.remote.connection

import kotlin.concurrent.Volatile

/**
 * Decides, once per keepalive tick, whether a socket is still alive (port of `startWatch` in
 * `packages/remote-control/src/websocket-transport.ts`). A socket whose path died (the phone
 * left the Wi-Fi, a NAT dropped it) stays open and accepts sends for minutes, so only inbound
 * traffic proves it alive; the peer answers each `ping` with `pong`, which keeps a quiet link
 * alive.
 *
 * A tick that fires much later than scheduled spanned a suspended or blocked process. That
 * silence says nothing about the socket, so the window starts over instead of dropping it.
 */
internal class SilenceWatch(
    startedAt: Long,
    private val intervalMs: Long = KEEPALIVE_INTERVAL_MS,
    private val silenceMs: Long = SILENCE_TIMEOUT_MS,
) {
    enum class Verdict { Ping, Drop }

    @Volatile private var lastInboundAt = startedAt
    @Volatile private var lastTickAt = startedAt

    fun onInbound(now: Long) {
        lastInboundAt = now
    }

    /** Called every [intervalMs]. */
    fun tick(now: Long): Verdict {
        val late = now - lastTickAt > intervalMs + SUSPENDED_TICK_SLACK_MS
        lastTickAt = now
        if (late) lastInboundAt = now
        return if (!late && now - lastInboundAt >= silenceMs) Verdict.Drop else Verdict.Ping
    }

    companion object {
        const val KEEPALIVE_INTERVAL_MS = 10_000L
        const val SILENCE_TIMEOUT_MS = 20_000L
        private const val SUSPENDED_TICK_SLACK_MS = 2_000L
    }
}

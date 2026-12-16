package org.astravia.android.domain.remote.connection

import org.astravia.android.domain.remote.connection.SilenceWatch.Verdict
import kotlin.test.Test
import kotlin.test.assertEquals

class SilenceWatchTest {
    @Test
    fun pingsEveryTickAndDropsAfterTwentySecondsWithoutInbound() {
        val watch = SilenceWatch(startedAt = 0)
        assertEquals(Verdict.Ping, watch.tick(10_000))
        assertEquals(Verdict.Drop, watch.tick(20_000), "the ping sent 10 s ago got no pong")
    }

    @Test
    fun anyInboundKeepsTheLinkAlive() {
        val watch = SilenceWatch(startedAt = 0)
        var now = 0L
        repeat(10) {
            now += 10_000
            assertEquals(Verdict.Ping, watch.tick(now))
            watch.onInbound(now + 50)
        }
    }

    @Test
    fun aLateTickSpannedASuspendedProcessAndStartsTheWindowOver() {
        val watch = SilenceWatch(startedAt = 0)
        assertEquals(Verdict.Ping, watch.tick(10_000))
        // The process was frozen for a minute: the silence says nothing about the socket.
        assertEquals(Verdict.Ping, watch.tick(70_000))
        assertEquals(Verdict.Ping, watch.tick(80_000))
        assertEquals(Verdict.Drop, watch.tick(90_000), "a socket that stays silent after the resume is dropped")
    }

    @Test
    fun aTickWithinTheSlackIsOnTime() {
        val watch = SilenceWatch(startedAt = 0)
        assertEquals(Verdict.Ping, watch.tick(11_900))
        assertEquals(Verdict.Drop, watch.tick(23_800))
    }
}

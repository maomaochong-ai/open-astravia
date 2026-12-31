package org.astravia.android.domain.remote.link

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.async
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.emptyFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.astravia.android.domain.remote.connection.RemoteTransport
import org.astravia.android.domain.remote.pairing.DesktopRecord
import org.astravia.android.domain.remote.protocol.RemoteCrypto
import org.astravia.android.domain.remote.protocol.RemoteEventName
import org.astravia.android.domain.remote.protocol.RemoteFrame
import org.astravia.android.domain.remote.protocol.RemoteRequestMethod
import org.astravia.android.domain.work.FakeDesktop
import org.astravia.android.domain.work.eventually
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertTrue

class LinkIndicatorTest {
    @Test
    fun followsTheLinkThroughAReconnect() {
        assertEquals(LinkIndicator.Connecting, LinkIndicator.of(LinkSnapshot.Offline), "before the first attempt nothing has failed yet")
        assertEquals(LinkIndicator.Connecting, LinkIndicator.of(LinkSnapshot(LinkStatus.Connecting)))
        assertEquals(LinkIndicator.Online, LinkIndicator.of(LinkSnapshot(LinkStatus.Online, peerOnline = true)))
        assertEquals(LinkIndicator.Offline, LinkIndicator.of(LinkSnapshot(LinkStatus.Offline, reconnectAttempt = 1, lastError = "closed")))
        assertEquals(LinkIndicator.Reconnecting(1), LinkIndicator.of(LinkSnapshot(LinkStatus.Connecting, reconnectAttempt = 1, lastError = "closed")))
    }

    @Test
    fun treatsARelayWithoutTheDesktopAsOffline() {
        assertEquals(LinkIndicator.Offline, LinkIndicator.of(LinkSnapshot(LinkStatus.Online, peerOnline = false)))
    }
}

@OptIn(ExperimentalCoroutinesApi::class)
class DesktopLinkTest {
    private fun TestScope.link(
        desktop: FakeDesktop,
        lastEventSequence: Long = 0,
        relay: String? = "wss://relay.example",
        lan: List<String> = emptyList(),
        p2p: Boolean = false,
        p2pFactory: P2pRemoteTransportFactory? = null,
        onSequence: (Long) -> Unit = {},
    ): DesktopLink =
        DesktopLink(
            DesktopLinkOptions(
                desktop =
                    DesktopRecord(
                        desktopIdentityKey = desktop.identityKey,
                        desktopName = "MacBook Pro",
                        pairingId = FakeDesktop.PAIRING_ID,
                        mobileSecret = FakeDesktop.MOBILE_SECRET,
                        lanEndpoints = lan,
                        relayBaseUrl = relay,
                        lastEventSequence = lastEventSequence,
                    ),
                identity = RemoteCrypto.generateIdentityKeyPair(),
                deviceId = "phone-1",
                deviceName = "Pixel",
                createTransport = desktop.createTransport,
                createP2pTransport = p2pFactory ?: if (p2p) ({ desktop.createTransport("webrtc-control", FakeDesktop.MOBILE_SECRET) }) else null,
                p2pTarget = if (p2p) "wss://relay.example/v2/desktop/${FakeDesktop.PAIRING_ID}/viewer" else null,
                now = { testScheduler.currentTime },
                onSequence = onSequence,
            ),
            backgroundScope,
        )

    @Test
    fun comesOnlineOverTheRelayAndSamplesTheDesktop() =
        runTest {
            val desktop = FakeDesktop(backgroundScope)
            desktop.handler = { request ->
                respond(
                    request.requestId,
                    if (request.method == RemoteRequestMethod.DiagnosticsSnapshot) {
                        buildJsonObject {
                            put("osLabel", "macOS 26")
                            put("cpu", "M4")
                            put("ram", "32 GB")
                        }
                    } else {
                        buildJsonObject {}
                    },
                )
            }
            val link = link(desktop)
            link.start()
            assertTrue(eventually { link.snapshot.value.isUsable })
            assertEquals(LinkChannel.Relay, link.snapshot.value.channel)
            assertEquals(listOf("wss://relay.example/v2/relay/${FakeDesktop.PAIRING_ID}/mobile"), desktop.opened)
            assertTrue(eventually { link.snapshot.value.diagnostics == DesktopDiagnostics("macOS 26", "M4", "32 GB") })
            assertTrue(link.snapshot.value.onlineSince != null)
        }

    @Test
    fun reconnectsWithBackoffAndResumesAfterTheLastEvent() =
        runTest {
            val desktop = FakeDesktop(backgroundScope)
            val sequences = mutableListOf<Long>()
            val link = link(desktop, onSequence = { sequences += it })
            val seen = mutableListOf<Long>()
            backgroundScope.launchCollect(link) { seen += it }
            link.start()
            assertTrue(eventually { link.snapshot.value.isUsable })
            desktop.emit(RemoteEventName.SessionState, buildJsonObject { put("status", "running") }, "s1")
            assertTrue(eventually { seen == listOf(1L) })

            desktop.reachable = false
            desktop.dropConnections()
            assertTrue(eventually { LinkIndicator.of(link.snapshot.value) == LinkIndicator.Offline })
            assertTrue(eventually(timeoutMs = 20_000) { link.snapshot.value.reconnectAttempt >= 2 }, "keeps retrying while the desktop is away")
            desktop.journalWhileAway(RemoteEventName.SessionState, buildJsonObject { put("status", "completed") }, "s1")

            desktop.reachable = true
            link.refresh()
            assertTrue(eventually { link.snapshot.value.isUsable }, "refresh reconnects without waiting out the backoff")
            assertEquals(0, link.snapshot.value.reconnectAttempt)
            assertTrue(eventually { seen == listOf(1L, 2L) }, "the missed event arrives once, the seen one is not replayed")
            assertEquals(listOf(1L, 2L), sequences)
        }

    @Test
    fun reportsAPairingTheDesktopNoLongerAccepts() =
        runTest {
            val desktop = FakeDesktop(backgroundScope)
            desktop.rejectUnauthorized = true
            val link = link(desktop)
            link.start()
            assertTrue(eventually { link.snapshot.value.reconnectAttempt >= 1 })
            assertEquals(LinkIndicator.Offline, LinkIndicator.of(link.snapshot.value))
        }

    @Test
    fun refusesRequestsWhileOffline() =
        runTest {
            val link = link(FakeDesktop(backgroundScope), relay = null)
            link.start()
            assertFailsWith<LinkOfflineException> { link.request(RemoteRequestMethod.SessionList) }
            assertTrue(eventually { link.snapshot.value.lastError == "unreachable" }, "a desktop with neither an address nor a relay cannot be reached")
        }

    @Test
    fun prefersTheLocalNetworkAndFallsBackToTheRelay() =
        runTest {
            val desktop = FakeDesktop(backgroundScope)
            val near = link(desktop, lan = listOf(FakeDesktop.LAN_ENDPOINT))
            near.start()
            assertTrue(eventually { near.snapshot.value.isUsable })
            assertEquals(LinkChannel.Lan, near.snapshot.value.channel)
            assertTrue(desktop.opened.none { it.startsWith("wss://") }, "the relay is not needed on the same network")
            near.stop()

            desktop.lanReachable = false
            val away = link(desktop, lan = listOf(FakeDesktop.LAN_ENDPOINT))
            away.start()
            assertTrue(eventually { away.snapshot.value.isUsable })
            assertEquals(LinkChannel.Relay, away.snapshot.value.channel)
        }

    @Test
    fun movesBackToTheLocalNetworkOnceItAnswersAgain() =
        runTest {
            val desktop = FakeDesktop(backgroundScope)
            desktop.lanReachable = false
            val link = link(desktop, lan = listOf(FakeDesktop.LAN_ENDPOINT))
            val events = mutableListOf<Long>()
            backgroundScope.launch(start = CoroutineStart.UNDISPATCHED) { link.events.collect { events += it.sequence } }
            link.start()
            assertTrue(eventually { link.snapshot.value.isUsable })
            assertEquals(LinkChannel.Relay, link.snapshot.value.channel)
            val onlineSince = link.snapshot.value.onlineSince
            desktop.emit(RemoteEventName.SessionList, buildJsonObject {})

            desktop.lanReachable = true
            assertTrue(eventually(timeoutMs = 30_000) { link.snapshot.value.channel == LinkChannel.Lan }, "the periodic probe finds the local network")
            assertTrue(link.snapshot.value.isUsable)
            assertEquals(onlineSince, link.snapshot.value.onlineSince, "a silent switch, not a reconnect")
            assertEquals(1, desktop.openSockets, "the relay socket is closed")

            desktop.emit(RemoteEventName.SessionList, buildJsonObject {})
            assertTrue(eventually { events.size == 2 })
            assertEquals(listOf(1L, 2L), events, "nothing is replayed or lost in the switch")
            link.request(RemoteRequestMethod.SessionList)
        }

    private suspend fun announceScreen(desktop: FakeDesktop, screen: Boolean = true) {
        desktop.emit(RemoteEventName.DeviceStatus, buildJsonObject { put("deviceName", "MacBook Pro"); put("screen", screen) })
    }

    @Test
    fun onlyUpgradesToP2pForDesktopsThatCaptureOnDemand() =
        runTest {
            val desktop = FakeDesktop(backgroundScope)
            val link = link(desktop, p2p = true)
            link.start()
            assertTrue(eventually { link.snapshot.value.channel == LinkChannel.Relay && link.snapshot.value.isUsable })
            // An older desktop (no `screen` capability) streams its screen while the link is up:
            // upgrading it to P2P would keep it capturing all the time (ADR-0140).
            announceScreen(desktop, screen = false)
            advanceTimeBy(30_000)
            runCurrent()
            assertTrue(desktop.opened.none { it == "webrtc-control" }, "no P2P attempt without screen capture on demand")

            announceScreen(desktop)
            assertTrue(eventually { link.snapshot.value.channel == LinkChannel.P2p })
        }

    @Test
    fun failedP2pAttemptsWaitWithBackoffBeforeTryingAgain() =
        runTest {
            val desktop = FakeDesktop(backgroundScope)
            var attempts = 0
            val link =
                link(
                    desktop,
                    p2p = true,
                    p2pFactory = {
                        attempts += 1
                        ClosedTransport()
                    },
                )
            link.start()
            assertTrue(eventually { link.snapshot.value.isUsable })
            announceScreen(desktop)
            assertTrue(eventually(timeoutMs = 15_000) { attempts == 1 })
            // After the first failure (immediate close or the 12 s connect timeout), the probe
            // waits out p2pProbeIntervalMs (20 s) before a second attempt.
            advanceTimeBy(15_000)
            runCurrent()
            assertEquals(1, attempts)
            assertTrue(eventually(timeoutMs = 25_000) { attempts == 2 })
        }

    @Test
    fun upgradesTheBootstrapConnectionToP2pAndUsesItForRequests() =
        runTest {
            val desktop = FakeDesktop(backgroundScope)
            val link = link(desktop, p2p = true)
            link.start()
            assertTrue(eventually { link.snapshot.value.isUsable })
            announceScreen(desktop)
            assertTrue(eventually { link.snapshot.value.channel == LinkChannel.P2p })
            assertTrue(link.snapshot.value.isUsable)
            assertTrue(desktop.opened.any { it.startsWith("wss://") }, "the relay bootstraps WebRTC")
            assertTrue(desktop.opened.contains("webrtc-control"), "the encrypted control session moves to WebRTC")
            assertEquals(1, desktop.openSockets, "the bootstrap control socket is closed after the upgrade")

            link.request(RemoteRequestMethod.SessionList)
            assertEquals(RemoteRequestMethod.SessionList, desktop.requests.last().method)
        }

    @Test
    fun sendsWhatP2pCannotCarryBesideIt() =
        runTest {
            val desktop = FakeDesktop(backgroundScope)
            val channels = mutableListOf<Pair<RemoteRequestMethod, String?>>()
            desktop.handler = { request ->
                if (request.method != RemoteRequestMethod.DiagnosticsSnapshot) channels += request.method to channelOf(request.requestId)
                respond(request.requestId, buildJsonObject { put("uploadId", "u1") })
            }
            val link = link(desktop, p2p = true)
            link.start()
            assertTrue(eventually { link.snapshot.value.isUsable })
            announceScreen(desktop)
            assertTrue(eventually { link.snapshot.value.channel == LinkChannel.P2p && desktop.openSockets == 1 })
            val opened = desktop.opened.size

            // A WebRTC data channel fails on a message over 256 KiB, which a picture easily is.
            val picture = buildJsonObject { put("data", "a".repeat(DesktopLink.MAX_P2P_PAYLOAD_BYTES)) }
            link.request(RemoteRequestMethod.SessionUpload, picture, "s1")
            link.request(RemoteRequestMethod.SessionUpload, picture, "s1")
            link.request(RemoteRequestMethod.SessionList)

            val relay = "wss://relay.example/v2/relay/${FakeDesktop.PAIRING_ID}/mobile"
            assertEquals<List<Pair<RemoteRequestMethod, String?>>>(
                listOf(
                    RemoteRequestMethod.SessionUpload to relay,
                    RemoteRequestMethod.SessionUpload to relay,
                    RemoteRequestMethod.SessionList to "webrtc-control",
                ),
                channels,
            )
            assertEquals(opened + 1, desktop.opened.size, "both uploads share one connection")
            assertEquals(LinkChannel.P2p, link.snapshot.value.channel)
            assertTrue(eventually(timeoutMs = 20_000) { desktop.openSockets == 1 }, "it closes once idle")
            assertEquals(LinkChannel.P2p, link.snapshot.value.channel)
        }

    @Test
    fun fallsBackToTheRelayWhenP2pDropsAndRetriesTheUpgrade() =
        runTest {
            val desktop = FakeDesktop(backgroundScope)
            var p2pAvailable = true
            val link =
                link(
                    desktop,
                    p2p = true,
                    p2pFactory = {
                        if (p2pAvailable) desktop.createTransport("webrtc-control", FakeDesktop.MOBILE_SECRET) else ClosedTransport()
                    },
                )
            link.start()
            assertTrue(eventually { link.snapshot.value.isUsable })
            announceScreen(desktop)
            assertTrue(eventually { link.snapshot.value.channel == LinkChannel.P2p })

            p2pAvailable = false
            desktop.dropConnections()
            assertTrue(eventually { link.snapshot.value.channel == LinkChannel.Relay }, "relay keeps control available after ICE loss")

            p2pAvailable = true
            link.refresh()
            assertTrue(eventually { link.snapshot.value.channel == LinkChannel.P2p }, "a later WebRTC session restores P2P")
        }

    @Test
    fun aRequestInFlightFinishesOnTheOldChannelWhenABetterOneTakesOver() =
        runTest {
            val desktop = FakeDesktop(backgroundScope)
            val held = mutableListOf<String>()
            desktop.handler = { request -> if (request.method == RemoteRequestMethod.SessionList) held += request.requestId else respond(request.requestId, buildJsonObject {}) }
            var p2pAvailable = false
            val link =
                link(
                    desktop,
                    p2p = true,
                    p2pFactory = {
                        if (p2pAvailable) desktop.createTransport("webrtc-control", FakeDesktop.MOBILE_SECRET) else ClosedTransport()
                    },
                )
            link.start()
            assertTrue(eventually { link.snapshot.value.channel == LinkChannel.Relay })
            announceScreen(desktop)
            val answer = async { link.request(RemoteRequestMethod.SessionList) }
            assertTrue(eventually { held.isNotEmpty() })

            p2pAvailable = true
            link.refresh()
            assertTrue(eventually { link.snapshot.value.channel == LinkChannel.P2p })
            // The desktop may already have acted on it; its answer still arrives over the relay.
            desktop.respond(held.single(), buildJsonObject { put("sessions", buildJsonArray {}) })
            assertEquals(buildJsonObject { put("sessions", buildJsonArray {}) }, answer.await())
            assertTrue(eventually { desktop.openSockets == 1 }, "the relay closes once nothing is left on it")
        }

    @Test
    fun aLocalServerThatForgotThePairingIsReportedWhenNothingElseReachesTheDesktop() =
        runTest {
            val desktop = FakeDesktop(backgroundScope).apply { forgotPairing = true }
            val link = link(desktop, relay = null, lan = listOf("192.168.1.20:43117"))
            link.start()
            assertTrue(eventually { link.snapshot.value.lastError == DesktopLink.UNKNOWN_PAIRING })
        }

    @Test
    fun aDesktopStillReachedOverTheRelayKnowsThePairing() =
        runTest {
            val desktop = FakeDesktop(backgroundScope).apply { forgotPairing = true }
            val link = link(desktop, lan = listOf("192.168.1.20:43117"))
            link.start()
            assertTrue(eventually { link.snapshot.value.channel == LinkChannel.Relay })
            assertTrue(link.snapshot.value.lastError != DesktopLink.UNKNOWN_PAIRING, "another computer may hold the old address")
        }

    @Test
    fun measuresTheLatencyWithItsOwnProbeEveryTwoSeconds() =
        runTest {
            val desktop = FakeDesktop(backgroundScope)
            var probes = 0
            desktop.handler = { request ->
                if (request.method == RemoteRequestMethod.DiagnosticsSnapshot) {
                    probes += 1
                    delay(40)
                } else {
                    delay(900)
                }
                respond(request.requestId, buildJsonObject {})
            }
            val link = link(desktop)
            link.start()
            assertTrue(eventually { link.snapshot.value.rttMs != null })
            assertEquals(40L, link.snapshot.value.rttMs)

            val slow = async { link.request(RemoteRequestMethod.SessionList) }
            assertTrue(eventually { slow.isCompleted })
            assertEquals(40L, link.snapshot.value.rttMs, "the desktop's work on a request is not the link's latency")

            val before = probes
            advanceTimeBy(4_100)
            runCurrent()
            assertEquals(before + 2, probes, "measured every 2 s in the foreground")

            link.setForeground(false)
            val background = probes
            advanceTimeBy(10_000)
            runCurrent()
            assertEquals(background, probes, "not measured in the background")
        }

    @Test
    fun returningToTheForegroundProbesTheLocalNetworkAtOnce() =
        runTest {
            val desktop = FakeDesktop(backgroundScope)
            desktop.lanReachable = false
            val link = link(desktop, lan = listOf(FakeDesktop.LAN_ENDPOINT))
            link.start()
            assertTrue(eventually { link.snapshot.value.isUsable })
            link.setForeground(false)

            desktop.lanReachable = true
            advanceTimeBy(60_000)
            runCurrent()
            assertEquals(LinkChannel.Relay, link.snapshot.value.channel, "no probing in the background")

            link.refresh()
            assertTrue(eventually(timeoutMs = 3_000) { link.snapshot.value.channel == LinkChannel.Lan })
        }

    @Test
    fun returningToTheForegroundReconnectsALinkThatDiedWhileAway() =
        runTest {
            val desktop = FakeDesktop(backgroundScope)
            val link = link(desktop)
            link.start()
            assertTrue(eventually { link.snapshot.value.isUsable })
            link.setForeground(false)
            desktop.silenceConnections()
            advanceTimeBy(60_000)
            runCurrent()
            assertTrue(link.snapshot.value.isUsable, "the dead socket still looks online")
            val opened = desktop.opened.size

            link.setForeground(true)
            link.refresh()
            // Two unanswered latency probes would take 14 s; the check takes its 5 s and the 1 s backoff.
            assertTrue(eventually(timeoutMs = 6_500) { desktop.opened.size > opened }, "a new socket is opened at once")
            assertTrue(eventually { link.snapshot.value.isUsable })
            link.request(RemoteRequestMethod.SessionList)
        }

    @Test
    fun twoUnansweredLatencyProbesInARowReconnect() =
        runTest {
            val desktop = FakeDesktop(backgroundScope)
            val link = link(desktop)
            link.start()
            assertTrue(eventually { link.snapshot.value.isUsable })
            val opened = desktop.opened.size

            desktop.silenceConnections()
            assertTrue(eventually(timeoutMs = 16_000) { desktop.opened.size > opened }, "reconnects without the app leaving the screen")
            assertTrue(eventually { link.snapshot.value.isUsable })
        }

    @Test
    fun aProbeAnsweredBetweenUnansweredOnesKeepsTheLink() =
        runTest {
            val desktop = FakeDesktop(backgroundScope)
            var probes = 0
            desktop.handler = { request ->
                // Every other latency probe is lost, never two in a row.
                if (request.method != RemoteRequestMethod.DiagnosticsSnapshot || probes++ % 2 == 1) respond(request.requestId, buildJsonObject {})
            }
            val link = link(desktop)
            link.start()
            assertTrue(eventually { link.snapshot.value.isUsable })
            val opened = desktop.opened.size

            advanceTimeBy(60_000)
            runCurrent()
            assertTrue(probes >= 8, "probed throughout, $probes times")
            assertEquals(opened, desktop.opened.size, "no reconnect")
            assertTrue(link.snapshot.value.isUsable)
        }

    @Test
    fun aDesktopTheRelayReportsAwayIsNotReconnectedTo() =
        runTest {
            val desktop = FakeDesktop(backgroundScope)
            val link = link(desktop)
            link.start()
            assertTrue(eventually { link.snapshot.value.isUsable })
            val opened = desktop.opened.size

            // The desktop went to sleep while the check was on its way: the relay says so, and the
            // check fails at once instead of going unanswered.
            link.setForeground(false)
            desktop.silenceConnections()
            link.setForeground(true)
            link.refresh()
            advanceTimeBy(1_000)
            desktop.reportAway()
            advanceTimeBy(60_000)
            runCurrent()
            assertEquals(opened, desktop.opened.size, "the relay link is kept for when the desktop wakes")
            assertEquals(LinkIndicator.Offline, LinkIndicator.of(link.snapshot.value))
        }

    @Test
    fun keepsTheLanEndpointsTheDesktopAnnounces() =
        runTest {
            val desktop = FakeDesktop(backgroundScope)
            val link = link(desktop)
            link.start()
            assertTrue(eventually { link.snapshot.value.isUsable })
            desktop.emit(
                RemoteEventName.DeviceStatus,
                buildJsonObject {
                    put("deviceName", "MacBook Pro")
                    put("lanEndpoints", buildJsonArray { add(JsonPrimitive("10.0.0.2:43117")) })
                    put("runningSessionCount", 2)
                },
            )
            assertTrue(eventually { link.snapshot.value.desktop?.runningSessionCount == 2 })
            assertEquals(listOf("10.0.0.2:43117"), link.snapshot.value.desktop?.lanEndpoints)
        }

    private fun CoroutineScope.launchCollect(link: DesktopLink, onSequence: (Long) -> Unit) {
        launch(start = CoroutineStart.UNDISPATCHED) { link.events.collect { onSequence(it.sequence) } }
    }
}

private class ClosedTransport : RemoteTransport {
    override val incoming = emptyFlow<RemoteFrame>()

    override suspend fun connect() = Unit

    override suspend fun send(frame: RemoteFrame) = Unit

    override suspend fun close() = Unit
}

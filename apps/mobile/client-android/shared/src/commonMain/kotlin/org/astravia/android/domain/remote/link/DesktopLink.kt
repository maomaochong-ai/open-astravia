package org.astravia.android.domain.remote.link

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Job
import kotlinx.coroutines.cancelChildren
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.isActive
import kotlinx.coroutines.joinAll
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import org.astravia.android.domain.remote.RemoteApi
import org.astravia.android.domain.remote.connection.NoopRemoteLogger
import org.astravia.android.domain.remote.connection.RemoteConnection
import org.astravia.android.domain.remote.connection.RemoteConnectionEvent
import org.astravia.android.domain.remote.connection.RemoteConnectionOptions
import org.astravia.android.domain.remote.connection.RemoteConnectionState
import org.astravia.android.domain.remote.connection.RemoteLogger
import org.astravia.android.domain.remote.connection.RemoteRequestException
import org.astravia.android.domain.remote.connection.RemoteTransport
import org.astravia.android.domain.remote.connection.UnknownPairingException
import org.astravia.android.domain.remote.lanControlUrl
import org.astravia.android.domain.remote.pairing.DesktopRecord
import org.astravia.android.domain.remote.relayControlUrl
import org.astravia.android.domain.remote.protocol.RemoteCapabilities
import org.astravia.android.domain.remote.protocol.RemoteCrypto
import org.astravia.android.domain.remote.protocol.RemoteErrorCode
import org.astravia.android.domain.remote.protocol.RemoteEvent
import org.astravia.android.domain.remote.protocol.RemoteEventName
import org.astravia.android.domain.remote.protocol.RemoteIdentityKeyPair
import org.astravia.android.domain.remote.protocol.RemoteRequestMethod
import org.astravia.android.domain.remote.protocol.RemoteRole
import kotlin.random.Random

/** Opens a socket to `url`, authenticated with the pairing's secret; null asks for a manual pairing. */
typealias RemoteTransportFactory = (url: String, pairingSecret: String?) -> RemoteTransport
typealias P2pRemoteTransportFactory = (target: String) -> RemoteTransport

data class DesktopLinkOptions(
    val desktop: DesktopRecord,
    val identity: RemoteIdentityKeyPair,
    val deviceId: String,
    val deviceName: String,
    val createTransport: RemoteTransportFactory,
    val createP2pTransport: P2pRemoteTransportFactory? = null,
    val p2pTarget: String? = null,
    val now: () -> Long,
    val onSequence: (Long) -> Unit = {},
    val onLanEndpoints: (List<String>) -> Unit = {},
    /** How long each local-network address gets before the relay is tried. */
    val lanBudgetMs: Long = 1_500,
    val relayTimeoutMs: Long = 8_000,
    /** While on the relay in the foreground, how often the local network is tried again. */
    val lanProbeIntervalMs: Long = 20_000,
    val p2pTimeoutMs: Long = 12_000,
    /** The wait after the first failed P2P attempt; it doubles with each further failure. */
    val p2pProbeIntervalMs: Long = 20_000,
    /** The longest wait between P2P attempts while they keep failing (cellular behind a strict NAT, say). */
    val p2pMaxProbeIntervalMs: Long = 300_000,
    val requestTimeoutMs: Long = 30_000,
    val maxBackoffMs: Long = 30_000,
    /**
     * In the foreground, how often the round trip is measured: often enough that the figure
     * is current whenever someone looks, for a request of under a kilobyte.
     */
    val rttSampleIntervalMs: Long = 2_000,
    /**
     * How long a latency probe, or the check on returning to the foreground, waits for the
     * desktop's answer. The desktop answers it from memory, so a link that misses this is dead.
     */
    val probeTimeoutMs: Long = 5_000,
    /** How long a request waits for a recovering connection to catch up. */
    val recoveryWaitMs: Long = 3_000,
    val logger: RemoteLogger = NoopRemoteLogger,
)

/**
 * One logical link to one desktop (port of the iOS `ChannelManager.swift`):
 * connects, reconnects with backoff, and keeps the event sequence across
 * connections so a reconnect never replays or drops an event.
 *
 * The desktop's local-network addresses are raced first and the relay is the
 * bootstrap fallback. Once either is online, the link upgrades to the WebRTC
 * control DataChannel. A failed P2P link falls back and is retried in the
 * foreground.
 *
 * Every member must be used from [scope], which has to be confined to one
 * thread at a time; the state is not otherwise synchronised.
 */
class DesktopLink(
    private val options: DesktopLinkOptions,
    private val scope: CoroutineScope,
) {
    private class Candidate(val channel: LinkChannel, val connection: RemoteConnection) {
        val jobs = mutableListOf<Job>()
        var disposed = false
        var unauthorized = false

        /** The desktop's local server answered that it does not know this pairing. */
        var unknownPairing = false
    }

    private val _snapshot = MutableStateFlow(LinkSnapshot.Offline)
    val snapshot: StateFlow<LinkSnapshot> = _snapshot.asStateFlow()

    private val _events = MutableSharedFlow<RemoteEvent>(extraBufferCapacity = EVENT_BUFFER)
    val events: SharedFlow<RemoteEvent> = _events.asSharedFlow()

    /** The last event delivered; a new connection resumes after it. */
    var sequence: Long = options.desktop.lastEventSequence
        private set

    private var lanEndpoints = options.desktop.lanEndpoints
    private var active: Candidate? = null
    private var generation = 0
    private var lanForgotPairing = false
    private var running = false
    private var foreground = true
    private var attemptJob: Job? = null
    private var reconnectJob: Job? = null
    private var rttJob: Job? = null
    private val rttWindow = RttWindow()
    private var checkJob: Job? = null

    /** Probes in a row the desktop left unanswered on the active channel. */
    private var unansweredProbes = 0
    private var probeJob: Job? = null
    private var p2pJob: Job? = null

    /** P2P attempts failed in a row since the last success, foreground return or network change. */
    private var p2pFailures = 0

    /** Between two P2P attempts, waiting out the exponential backoff. */
    private var p2pWaiting = false

    /** The local-network or relay connection opened beside P2P for requests too large for it. */
    private var side: Candidate? = null
    private var sideIdleJob: Job? = null
    private val sideMutex = Mutex()
    private var backoffMs = INITIAL_BACKOFF_MS
    private var reconnectAttempt = 0

    val activeChannel: LinkChannel?
        get() = active?.channel

    fun start() {
        if (running) return
        running = true
        launchAttempt()
    }

    /**
     * App came to the foreground or the network changed: reconnect now instead of after the
     * backoff, and check that a link that looks online still reaches the desktop.
     */
    fun refresh() {
        foreground = true
        if (!running) return
        clearReconnect()
        backoffMs = INITIAL_BACKOFF_MS
        p2pFailures = 0
        if (_snapshot.value.status == LinkStatus.Online) {
            launchCheck()
            if (active?.channel == LinkChannel.Relay) launchProbe()
            if (active?.channel != LinkChannel.P2p) {
                clearP2pProbe()
                launchP2pProbe()
            }
            return
        }
        launchAttempt()
    }

    fun setForeground(value: Boolean) {
        foreground = value
        if (!value) {
            clearProbe()
            clearP2pProbe()
        } else {
            if (active?.channel == LinkChannel.Relay && probeJob?.isActive != true) scheduleProbe()
            if (active != null && active?.channel != LinkChannel.P2p) {
                p2pFailures = 0
                launchP2pProbe()
            }
        }
    }

    /**
     * The person opened something only P2P carries, the desktop's screen: after failed
     * attempts the next may be minutes away, so try now. An attempt under way goes on.
     */
    fun tryP2pNow() {
        if (!p2pWaiting) return
        p2pFailures = 0
        clearP2pProbe()
        launchP2pProbe()
    }

    fun stop() {
        running = false
        generation += 1
        clearReconnect()
        attemptJob?.cancel()
        attemptJob = null
        clearProbe()
        clearP2pProbe()
        stopRttSampling()
        closeSide()
        active?.let(::dispose)
        active = null
        publish(LinkSnapshot.Offline)
    }

    /** @throws LinkOfflineException when there is no usable channel. */
    suspend fun request(
        method: RemoteRequestMethod,
        payload: JsonElement? = null,
        sessionId: String? = null,
    ): JsonElement? {
        val candidate = active
        if (candidate == null || !_snapshot.value.isUsable) throw LinkOfflineException()
        val beside = candidate.channel == LinkChannel.P2p && payload != null && payload.toString().encodeToByteArray().size > MAX_P2P_PAYLOAD_BYTES
        val connection = if (beside) connectionBesideP2p() else candidate.connection
        // A sequence gap puts the connection into `recovering` until the desktop
        // replays the missing tail, which is typical right after a (re)connect.
        // The link is still up, so wait for the replay instead of failing.
        if (connection.state.value == RemoteConnectionState.Recovering) {
            withTimeoutOrNull(options.recoveryWaitMs) {
                connection.state.first { it != RemoteConnectionState.Recovering }
            }
        }
        if (connection.state.value != RemoteConnectionState.Online) throw LinkOfflineException()
        // Not taken as the latency: a request's round trip includes the desktop's work on it,
        // hundreds of milliseconds for a session list, which made the figure jump.
        return try {
            connection.request(method, payload, sessionId)
        } finally {
            if (beside) scheduleSideClose()
        }
    }

    /**
     * The local-network or relay connection for a request P2P cannot carry, such as a picture.
     * The desktop answers on the link a request came in on, and events keep to P2P. It stays
     * open a little while, so several attachments share one.
     */
    private suspend fun connectionBesideP2p(): RemoteConnection =
        sideMutex.withLock {
            sideIdleJob?.cancel()
            side?.takeIf { it.connection.state.value in USABLE }?.let { return it.connection }
            closeSide()
            val current = generation
            val opened = raceLan(current) ?: connectRelay(current) ?: throw LinkOfflineException()
            if (current != generation) {
                dispose(opened)
                throw LinkOfflineException()
            }
            side = opened
            opened.connection
        }

    private fun scheduleSideClose() {
        sideIdleJob?.cancel()
        sideIdleJob =
            scope.launch {
                delay(SIDE_IDLE_MS)
                // Another request may still be on it.
                while ((side?.connection?.snapshot()?.pendingRequestCount ?: 0) > 0) delay(RETIRE_POLL_MS)
                side?.let(::dispose)
                side = null
            }
    }

    private fun closeSide() {
        sideIdleJob?.cancel()
        sideIdleJob = null
        side?.let(::dispose)
        side = null
    }

    private fun launchAttempt() {
        if (attemptJob?.isActive == true) return
        attemptJob = scope.launch { attempt() }
    }

    private suspend fun attempt() {
        if (!running) return
        val current = generation
        publish(_snapshot.value.copy(status = LinkStatus.Connecting, channel = null, reconnectAttempt = reconnectAttempt))
        val lan = raceLan(current)
        if (current != generation) {
            lan?.let(::dispose)
            return
        }
        if (lan != null) {
            adopt(lan)
            return
        }
        val relay = connectRelay(current)
        if (current != generation) {
            relay?.let(::dispose)
            return
        }
        if (relay != null) {
            adopt(relay)
            scheduleProbe()
            return
        }
        // The local server no longer knows this phone and the relay cannot reach the desktop
        // either: most likely unpaired there. Only a hint, since another computer may now hold
        // the old address; a desktop reached over the relay still knows the pairing.
        scheduleReconnect(if (lanForgotPairing) UNKNOWN_PAIRING else "unreachable")
    }

    /** Tries every local-network address at once; the first to come online wins. */
    private suspend fun raceLan(current: Int): Candidate? {
        if (lanEndpoints.isEmpty()) return null
        val candidates =
            lanEndpoints.map {
                buildCandidate(
                    LinkChannel.Lan,
                    options.createTransport(lanControlUrl(it, options.desktop.pairingId), options.desktop.mobileSecret),
                )
            }
        var winner: Candidate? = null
        try {
            winner =
                coroutineScope {
                    val first = CompletableDeferred<Candidate?>()
                    val racers =
                        candidates.map { candidate ->
                            launch { if (waitOnline(candidate, options.lanBudgetMs)) first.complete(candidate) }
                        }
                    launch {
                        racers.joinAll()
                        first.complete(null)
                    }
                    first.await().also { coroutineContext.cancelChildren() }
                }?.takeIf { current == generation }
            return winner
        } finally {
            lanForgotPairing = winner == null && candidates.any { it.unknownPairing }
            candidates.filter { it !== winner }.forEach(::dispose)
        }
    }

    /** Probes the local network now, unless a probe or an attempt is already under way. */
    private fun launchProbe() {
        if (attemptJob?.isActive == true) return
        clearProbe()
        probeJob = scope.launch { probeLan() }
    }

    private fun scheduleProbe() {
        clearProbe()
        if (!foreground || !running || lanEndpoints.isEmpty()) return
        probeJob =
            scope.launch {
                delay(options.lanProbeIntervalMs)
                probeLan()
            }
    }

    /** On the relay: tries the local network again and moves over when it answers. */
    private suspend fun probeLan() {
        if (!running || active?.channel != LinkChannel.Relay) return
        val current = generation
        val lan = raceLan(current)
        if (lan != null && running && current == generation && active?.channel == LinkChannel.Relay) {
            adopt(lan)
            return
        }
        lan?.let(::dispose)
        if (active?.channel == LinkChannel.Relay) {
            // A fresh job, so that clearing the old one does not cancel the new schedule.
            scope.launch { scheduleProbe() }
        }
    }

    private fun clearProbe() {
        val job = probeJob
        probeJob = null
        job?.cancel()
    }

    private suspend fun connectRelay(current: Int): Candidate? {
        val relay = options.desktop.relayBaseUrl?.takeIf(String::isNotEmpty) ?: return null
        val candidate =
            buildCandidate(
                LinkChannel.Relay,
                options.createTransport(relayControlUrl(relay, options.desktop.pairingId), options.desktop.mobileSecret),
            )
        var adopted = false
        try {
            adopted = waitOnline(candidate, options.relayTimeoutMs) && current == generation
            return if (adopted) candidate else null
        } finally {
            if (!adopted) dispose(candidate)
        }
    }

    private fun buildCandidate(channel: LinkChannel, transport: RemoteTransport): Candidate {
        val connection =
            RemoteConnection(
                transport = transport,
                options =
                    RemoteConnectionOptions(
                        role = RemoteRole.Mobile,
                        deviceId = options.deviceId,
                        deviceName = options.deviceName,
                        // `screen`: the desktop captures only while the remote screen is open.
                        capabilities = RemoteCapabilities(chat = true, sessionRead = true, screen = true),
                        identity = options.identity,
                        expectedPeerIdentityKey = RemoteCrypto.decodePublicKey(options.desktop.desktopIdentityKey),
                        connectionId = "mobile-${Random.nextLong().toULong().toString(16)}",
                        requestTimeoutMs = options.requestTimeoutMs,
                        resumeFrom = sequence,
                    ),
                scope = scope,
                logger = options.logger,
                now = options.now,
            )
        val candidate = Candidate(channel, connection)
        // Subscribed before connecting: the desktop replays from `resumeFrom` right
        // after the handshake, and those events must not be lost.
        candidate.jobs +=
            scope.launch(start = CoroutineStart.UNDISPATCHED) {
                connection.events.collect { event -> onConnectionEvent(candidate, event) }
            }
        candidate.jobs +=
            scope.launch(start = CoroutineStart.UNDISPATCHED) {
                connection.state.collect { state -> onConnectionState(candidate, state) }
            }
        return candidate
    }

    /**
     * Upgrades an established bootstrap link to the WebRTC control DataChannel, waiting twice
     * as long after each failure up to `p2pMaxProbeIntervalMs`. Only in the foreground and only
     * with a desktop that captures on demand: an older one streams its screen for as long as
     * the link is up (ADR-0140).
     */
    private fun launchP2pProbe() {
        if (!running || !foreground || active == null || active?.channel == LinkChannel.P2p || p2pJob?.isActive == true) return
        if (_snapshot.value.desktop?.screen != true) return
        val factory = options.createP2pTransport ?: return
        val target = options.p2pTarget ?: return
        val current = generation
        p2pJob =
            scope.launch {
                val candidate = buildCandidate(LinkChannel.P2p, factory(target))
                var adopted = false
                try {
                    adopted =
                        waitOnline(candidate, options.p2pTimeoutMs) &&
                            running &&
                            foreground &&
                            current == generation &&
                            active != null &&
                            active?.channel != LinkChannel.P2p
                    if (adopted) {
                        p2pFailures = 0
                        p2pWaiting = false
                        p2pJob = null
                        adopt(candidate)
                        return@launch
                    }
                    dispose(candidate)
                    val wait = (options.p2pProbeIntervalMs shl p2pFailures.coerceAtMost(4)).coerceAtMost(options.p2pMaxProbeIntervalMs)
                    p2pWaiting = true
                    p2pFailures += 1
                    delay(wait)
                    p2pWaiting = false
                    p2pJob = null
                    launchP2pProbe()
                } finally {
                    if (!adopted) dispose(candidate)
                }
            }
    }

    private fun clearP2pProbe() {
        p2pWaiting = false
        val job = p2pJob
        p2pJob = null
        job?.cancel()
    }

    private suspend fun onConnectionEvent(candidate: Candidate, event: RemoteConnectionEvent) {
        when (event) {
            is RemoteConnectionEvent.EventReceived -> if (!candidate.disposed) deliver(event.event)
            is RemoteConnectionEvent.PeerStatusChanged ->
                if (active === candidate) publish(_snapshot.value.copy(peerOnline = event.online))
            is RemoteConnectionEvent.ErrorReceived ->
                if (event.error.code == RemoteErrorCode.Unauthorized) {
                    candidate.unauthorized = true
                    if (active === candidate) publish(_snapshot.value.copy(lastError = UNAUTHORIZED))
                }
            is RemoteConnectionEvent.RequestReceived -> Unit
        }
    }

    private fun onConnectionState(candidate: Candidate, state: RemoteConnectionState) {
        if (active !== candidate) return
        when (state) {
            RemoteConnectionState.Reconnecting,
            RemoteConnectionState.Failed,
            RemoteConnectionState.Closed,
            -> dropActive(candidate, dropReason(candidate, state))
            RemoteConnectionState.Online ->
                if (_snapshot.value.status != LinkStatus.Online) {
                    publish(_snapshot.value.copy(status = LinkStatus.Online, peerOnline = true))
                }
            else -> Unit
        }
    }

    private suspend fun waitOnline(candidate: Candidate, timeoutMs: Long): Boolean {
        candidate.jobs +=
            scope.launch {
                try {
                    candidate.connection.connect()
                } catch (error: CancellationException) {
                    throw error
                } catch (error: Throwable) {
                    // The connection reports the failure through its state.
                    if (generateSequence(error) { it.cause }.any { it is UnknownPairingException }) candidate.unknownPairing = true
                    options.logger.info(
                        "remote link attempt failed",
                        mapOf("channel" to candidate.channel.name, "unknownPairing" to candidate.unknownPairing, "error" to (error.message ?: error::class.simpleName)),
                    )
                }
            }
        val reached =
            withTimeoutOrNull(timeoutMs) {
                candidate.connection.state.first { it == RemoteConnectionState.Online || it in TERMINAL }
            }
        return reached == RemoteConnectionState.Online
    }

    private fun adopt(candidate: Candidate) {
        val previous = active
        active = candidate
        backoffMs = INITIAL_BACKOFF_MS
        reconnectAttempt = 0
        clearReconnect()
        if (candidate.channel == LinkChannel.Lan) clearProbe()
        previous?.let(::retire)
        val current = _snapshot.value
        publish(
            LinkSnapshot(
                status = LinkStatus.Online,
                channel = candidate.channel,
                peerOnline = true,
                desktop = current.desktop,
                diagnostics = current.diagnostics,
                // Moving from the relay to the local network continues the same session.
                rttMs = if (previous != null) current.rttMs else null,
                onlineSince = current.onlineSince?.takeIf { previous != null } ?: options.now(),
            ),
        )
        // The connection may have dropped between coming online and being adopted.
        val state = candidate.connection.state.value
        if (state != RemoteConnectionState.Online) {
            onConnectionState(candidate, state)
            return
        }
        startRttSampling()
        if (candidate.channel != LinkChannel.P2p) launchP2pProbe()
    }

    private fun dropActive(candidate: Candidate, reason: String) {
        if (active !== candidate) return
        active = null
        clearProbe()
        clearP2pProbe()
        stopRttSampling()
        dispose(candidate)
        publish(_snapshot.value.copy(status = LinkStatus.Offline, channel = null, peerOnline = false, lastError = reason, onlineSince = null))
        scheduleReconnect(reason)
    }

    private suspend fun deliver(event: RemoteEvent) {
        if (event.name != RemoteEventName.SessionResync && event.sequence <= sequence) return
        sequence = event.sequence
        options.onSequence(event.sequence)
        if (event.name == RemoteEventName.DeviceStatus) {
            RemoteApi.readDeviceStatus(event.payload)?.let { status ->
                if (status.lanEndpoints.isNotEmpty() && status.lanEndpoints != lanEndpoints) {
                    lanEndpoints = status.lanEndpoints
                    options.onLanEndpoints(status.lanEndpoints)
                    if (active?.channel == LinkChannel.Relay && probeJob?.isActive != true) scheduleProbe()
                }
                publish(_snapshot.value.copy(desktop = status))
                if (status.screen) launchP2pProbe() else if (active?.channel != LinkChannel.P2p) clearP2pProbe()
            }
        }
        _events.emit(event)
    }

    private fun scheduleReconnect(reason: String) {
        if (!running || reconnectJob?.isActive == true) return
        reconnectAttempt += 1
        val delayMs = backoffMs
        backoffMs = minOf(options.maxBackoffMs, backoffMs * 2)
        publish(
            _snapshot.value.copy(
                status = LinkStatus.Offline,
                channel = null,
                peerOnline = false,
                lastError = reason,
                reconnectAttempt = reconnectAttempt,
                onlineSince = null,
            ),
        )
        reconnectJob =
            scope.launch {
                delay(delayMs)
                reconnectJob = null
                launchAttempt()
            }
    }

    private fun clearReconnect() {
        reconnectJob?.cancel()
        reconnectJob = null
    }

    /**
     * A socket whose path died while the app was away still looks open, and the transport
     * would take up to half a minute to notice; one probe tells at once.
     */
    private fun launchCheck() {
        if (checkJob?.isActive == true || !_snapshot.value.isUsable) return
        checkJob = scope.launch { sampleRtt(check = true) }
    }

    /** A new channel starts a new window: its route, and so its latency, differs. */
    private fun startRttSampling() {
        stopRttSampling()
        rttWindow.clear()
        unansweredProbes = 0
        rttJob =
            scope.launch {
                sampleRtt()
                while (isActive) {
                    delay(options.rttSampleIntervalMs)
                    if (foreground && _snapshot.value.isUsable) sampleRtt()
                }
            }
    }

    /**
     * One `diagnostics.snapshot`: its round trip is the latency, its payload the desktop's facts.
     * The desktop answers it from memory, so the round trip is the link's own.
     */
    private suspend fun sampleRtt(check: Boolean = false) {
        val candidate = active ?: return
        val startedAt = options.now()
        val result =
            try {
                candidate.connection.request(RemoteRequestMethod.DiagnosticsSnapshot, timeoutMs = options.probeTimeoutMs)
            } catch (error: CancellationException) {
                throw error
            } catch (error: Throwable) {
                // Only an unanswered probe says the link is dead. A connection that is recovering
                // or a desktop the relay reports away fails it at once, and that is no reason to
                // reconnect: a sleeping desktop would otherwise cause a reconnect loop.
                if ((error as? RemoteRequestException)?.remoteError?.code == RemoteErrorCode.RequestTimeout) onUnanswered(candidate, check)
                return
            }
        if (active !== candidate) return
        unansweredProbes = 0
        publish(
            _snapshot.value.copy(
                rttMs = rttWindow.add(maxOf(0, options.now() - startedAt)),
                diagnostics = readDiagnostics(result) ?: _snapshot.value.diagnostics,
            ),
        )
    }

    /**
     * Two unanswered probes in a row, or an unanswered check on returning to the foreground: the
     * link only looks online, so it is dropped and a new one opened at once.
     */
    private fun onUnanswered(candidate: Candidate, check: Boolean) {
        if (active !== candidate || !_snapshot.value.peerOnline) return
        unansweredProbes += 1
        if (check || unansweredProbes >= UNANSWERED_PROBE_LIMIT) dropActive(candidate, UNRESPONSIVE)
    }

    private fun stopRttSampling() {
        rttJob?.cancel()
        rttJob = null
    }

    /**
     * Lets a channel that a better one replaced finish the requests already sent on it,
     * then closes it. Closing at once would fail them although the desktop may already
     * have acted on them, so they cannot simply be sent again on the new channel.
     */
    private fun retire(candidate: Candidate) {
        if (candidate.disposed) return
        candidate.disposed = true
        candidate.jobs.forEach(Job::cancel)
        candidate.jobs.clear()
        scope.launch {
            withTimeoutOrNull(RETIRE_WAIT_MS) {
                while (candidate.connection.snapshot().pendingRequestCount > 0) delay(RETIRE_POLL_MS)
            }
            candidate.connection.close()
        }
    }

    private fun dispose(candidate: Candidate) {
        if (candidate.disposed) return
        candidate.disposed = true
        candidate.jobs.forEach(Job::cancel)
        candidate.jobs.clear()
        scope.launch { candidate.connection.close() }
    }

    private fun dropReason(candidate: Candidate, state: RemoteConnectionState): String =
        if (candidate.unauthorized) UNAUTHORIZED else state.name.lowercase()

    private fun publish(next: LinkSnapshot) {
        _snapshot.value = next
    }

    companion object {
        /** `lastError` when the desktop no longer accepts this phone's pairing. */
        const val UNAUTHORIZED = "unauthorized"
        const val UNKNOWN_PAIRING = "unknown_pairing"

        /**
         * Largest serialized payload sent over P2P. A WebRTC data channel fails for good on a
         * message over 256 KiB, and sealing a request makes it 4/3 of its size on the wire.
         */
        const val MAX_P2P_PAYLOAD_BYTES = 190_000

        private const val SIDE_IDLE_MS = 10_000L
        private val USABLE = setOf(RemoteConnectionState.Online, RemoteConnectionState.Recovering)
        private const val INITIAL_BACKOFF_MS = 1_000L
        private const val UNRESPONSIVE = "unresponsive"
        private const val UNANSWERED_PROBE_LIMIT = 2
        private const val RETIRE_WAIT_MS = 10_000L
        private const val RETIRE_POLL_MS = 50L
        private const val EVENT_BUFFER = 256
        private val TERMINAL =
            setOf(RemoteConnectionState.Failed, RemoteConnectionState.Reconnecting, RemoteConnectionState.Closed)

        private fun readDiagnostics(value: JsonElement?): DesktopDiagnostics? {
            val obj = value as? JsonObject ?: return null
            fun text(key: String) = (obj[key] as? JsonPrimitive)?.takeIf { it.isString }?.content
            return DesktopDiagnostics(osLabel = text("osLabel"), cpu = text("cpu"), ram = text("ram"))
        }
    }
}

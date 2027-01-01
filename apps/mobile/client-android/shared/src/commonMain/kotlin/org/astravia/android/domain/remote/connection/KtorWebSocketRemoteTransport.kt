package org.astravia.android.domain.remote.connection

import io.ktor.client.HttpClient
import io.ktor.client.plugins.websocket.DefaultClientWebSocketSession
import io.ktor.client.plugins.websocket.WebSockets
import io.ktor.client.plugins.websocket.webSocketSession
import io.ktor.http.HttpHeaders
import io.ktor.http.takeFrom
import io.ktor.websocket.Frame
import io.ktor.websocket.close
import io.ktor.websocket.readText
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.receiveAsFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import org.astravia.android.core.net.platformHttpClientEngine
import org.astravia.android.domain.remote.protocol.RemoteFrame
import org.astravia.android.domain.remote.protocol.RemoteProtocol
import kotlin.time.TimeSource

/**
 * One WebSocket to the desktop or the relay. The subprotocol header carries the
 * pairing secret; without one ([pairingSecret] null) the socket asks for a
 * manual pairing, which the desktop only accepts on its `/v2/lan/pair` path.
 *
 * While open it sends `ping` every [keepaliveIntervalMs] and ends the link once nothing has
 * arrived for [silenceTimeoutMs] (see [SilenceWatch]); the desktop and the relay answer `pong`.
 * The desktop watches a socket for silence once its phone has pinged, so the pings must go on
 * for as long as the socket is open.
 */
class KtorWebSocketRemoteTransport(
    private val url: String,
    private val pairingSecret: String?,
    private val scope: CoroutineScope,
    private val client: HttpClient = HttpClient(platformHttpClientEngine()) { install(WebSockets) },
    private val keepaliveIntervalMs: Long = SilenceWatch.KEEPALIVE_INTERVAL_MS,
    private val silenceTimeoutMs: Long = SilenceWatch.SILENCE_TIMEOUT_MS,
    private val now: () -> Long = monotonicClock(),
) : RemoteTransport {
    private val incomingChannel = Channel<RemoteFrame>(Channel.UNLIMITED)
    private var session: DefaultClientWebSocketSession? = null
    private var readerJob: Job? = null

    override val incoming: Flow<RemoteFrame> = incomingChannel.receiveAsFlow()

    override var closeReason: String? = null
        private set

    override suspend fun connect() {
        val socket =
            try {
                client.webSocketSession {
                    url.takeFrom(this@KtorWebSocketRemoteTransport.url)
                    val protocols = mutableListOf(PROTOCOL)
                    if (pairingSecret != null) {
                        protocols += "$PAIRING_PREFIX$pairingSecret"
                    } else {
                        protocols += MANUAL
                    }
                    headers.append(HttpHeaders.SecWebSocketProtocol, protocols.joinToString(", "))
                }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Throwable) {
                // The desktop's local server answers 404 for a pairing it does not have.
                if (generateSequence(error) { it.cause }.any { NOT_FOUND.containsMatchIn(it.message.orEmpty()) }) throw UnknownPairingException(error)
                throw error
            }
        session = socket
        readerJob?.cancel()
        val watch = SilenceWatch(now(), keepaliveIntervalMs, silenceTimeoutMs)
        readerJob =
            scope.launch {
                try {
                    coroutineScope {
                        val watcher =
                            launch {
                                keepAlive(socket, watch)
                                // A dead peer never closes the socket nor answers a closing
                                // handshake; failing here ends the read below at once.
                                throw IllegalStateException(SILENT)
                            }
                        for (frame in socket.incoming) {
                            watch.onInbound(now())
                            if (frame is Frame.Text) {
                                for (line in frame.readText().split('\n').filter(String::isNotBlank)) {
                                    if (line == KEEPALIVE_PING || line == KEEPALIVE_PONG) continue
                                    incomingChannel.send(RemoteProtocol.decode(line))
                                }
                            }
                        }
                        watcher.cancel()
                    }
                    // Recorded before `incoming` ends, so whoever sees the end can read it.
                    closeReason = withTimeoutOrNull(CLOSE_REASON_WAIT_MS) { socket.closeReason.await() }?.message
                } catch (error: Throwable) {
                    // Only cancelling this reader stops it; a dropped network or a silent peer fails
                    // the read, and that is this link closing, not a crash.
                    if (!isActive) throw error
                    closeReason = error.message ?: "remote websocket failed"
                } finally {
                    incomingChannel.close()
                }
            }
    }

    /** Pings every [keepaliveIntervalMs]; returns once the peer has gone silent. */
    private suspend fun keepAlive(socket: DefaultClientWebSocketSession, watch: SilenceWatch) {
        while (true) {
            delay(keepaliveIntervalMs)
            if (watch.tick(now()) == SilenceWatch.Verdict.Drop) return
            try {
                socket.send(Frame.Text(KEEPALIVE_PING))
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Throwable) {
                // A failing send ends the read as well, which closes the link.
            }
        }
    }

    override suspend fun send(frame: RemoteFrame) {
        session?.send(Frame.Text(RemoteProtocol.encode(frame)))
            ?: error("remote websocket is not connected")
    }

    override suspend fun close() {
        readerJob?.cancel()
        readerJob = null
        session?.close()
        session = null
        client.close()
    }

    private companion object {
        const val PROTOCOL = "astravia.remote.v2"
        const val PAIRING_PREFIX = "astravia.pairing."
        const val MANUAL = "astravia.manual"
        const val CLOSE_REASON_WAIT_MS = 500L
        const val KEEPALIVE_PING = "ping"
        const val KEEPALIVE_PONG = "pong"
        const val SILENT = "remote websocket went silent"
        val NOT_FOUND = Regex("\\b404\\b")
    }
}

/** Milliseconds on a clock that never jumps with the wall time. */
private fun monotonicClock(): () -> Long {
    val start = TimeSource.Monotonic.markNow()
    return { start.elapsedNow().inWholeMilliseconds }
}

/** The desktop reached over the local network does not know this phone's pairing. */
class UnknownPairingException(cause: Throwable) : IllegalStateException("the desktop does not know this pairing", cause)

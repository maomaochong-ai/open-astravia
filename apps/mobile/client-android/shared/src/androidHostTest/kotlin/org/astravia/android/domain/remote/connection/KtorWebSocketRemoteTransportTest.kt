package org.astravia.android.domain.remote.connection

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.collect
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeoutOrNull
import java.io.DataInputStream
import java.io.OutputStream
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.security.MessageDigest
import java.util.Base64
import java.util.concurrent.atomic.AtomicInteger
import kotlin.concurrent.thread
import kotlin.test.AfterTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** The real Ktor transport over a loopback socket, with the keepalive scaled down to milliseconds. */
class KtorWebSocketRemoteTransportTest {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)

    @AfterTest
    fun tearDown() {
        scope.cancel()
    }

    private fun transport(server: KeepaliveServer) =
        KtorWebSocketRemoteTransport(server.url, "secret", scope, keepaliveIntervalMs = 100, silenceTimeoutMs = 300)

    @Test
    fun endsALinkWhosePeerStopsAnswering() =
        runBlocking {
            KeepaliveServer(answerPings = false).use { server ->
                val transport = transport(server)
                transport.connect()
                val ended = withTimeoutOrNull(3_000) { transport.incoming.collect() }
                assertEquals(Unit, ended, "incoming ends although the peer never closes the socket")
                assertEquals("remote websocket went silent", transport.closeReason)
                assertTrue(server.pings.get() >= 1, "the phone pinged before giving up")
                transport.close()
            }
        }

    @Test
    fun keepsALinkWhosePeerAnswersEachPing() =
        runBlocking {
            KeepaliveServer(answerPings = true).use { server ->
                val transport = transport(server)
                transport.connect()
                val ended = withTimeoutOrNull(1_500) { transport.incoming.collect() }
                assertNull(ended, "pongs keep a link with no other traffic open")
                assertNull(transport.closeReason)
                assertTrue(server.pings.get() >= 10, "a ping every interval while open, got ${server.pings.get()}")
                transport.close()
            }
        }
}

/**
 * A WebSocket server for one client that reads its text frames and either answers `ping` with
 * `pong`, as the desktop and the relay do, or stays silent like a peer whose path died.
 */
private class KeepaliveServer(private val answerPings: Boolean) : AutoCloseable {
    private val server = ServerSocket(0, 1, InetAddress.getLoopbackAddress())
    private var client: Socket? = null
    val pings = AtomicInteger()
    val url = "ws://127.0.0.1:${server.localPort}/v2/lan/pair-1"

    init {
        thread(isDaemon = true) {
            runCatching {
                val socket = server.accept().also { client = it }
                val input = DataInputStream(socket.getInputStream())
                val output = socket.getOutputStream()
                upgrade(input, output)
                while (true) {
                    val text = readFrame(input) ?: break
                    if (text != "ping") continue
                    pings.incrementAndGet()
                    if (answerPings) output.write(byteArrayOf(0x81.toByte(), 4) + "pong".toByteArray())
                }
            }
        }
    }

    private fun upgrade(input: DataInputStream, output: OutputStream) {
        val headers = generateSequence { readLine(input) }.takeWhile(String::isNotEmpty).toList()
        val key = headers.first { it.startsWith("Sec-WebSocket-Key:", ignoreCase = true) }.substringAfter(':').trim()
        val accept = Base64.getEncoder().encodeToString(MessageDigest.getInstance("SHA-1").digest("${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11".toByteArray()))
        output.write(
            (
                "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n" +
                    "Sec-WebSocket-Accept: $accept\r\nSec-WebSocket-Protocol: astravia.remote.v2\r\n\r\n"
            ).toByteArray(),
        )
    }

    private fun readLine(input: DataInputStream): String {
        val line = StringBuilder()
        while (true) {
            val byte = input.read()
            if (byte < 0 || byte == '\n'.code) return line.toString().trimEnd('\r')
            line.append(byte.toChar())
        }
    }

    /** One client frame, unmasked; null once the client closes. */
    private fun readFrame(input: DataInputStream): String? {
        val opcode = input.readUnsignedByte() and 0x0f
        val second = input.readUnsignedByte()
        val length =
            when (val short = second and 0x7f) {
                126 -> input.readUnsignedShort().toLong()
                127 -> input.readLong()
                else -> short.toLong()
            }
        val mask = ByteArray(4).also(input::readFully)
        val payload = ByteArray(length.toInt()).also(input::readFully)
        for (index in payload.indices) payload[index] = (payload[index].toInt() xor mask[index % 4].toInt()).toByte()
        return if (opcode == 0x8) null else payload.decodeToString()
    }

    override fun close() {
        runCatching { client?.close() }
        server.close()
    }
}

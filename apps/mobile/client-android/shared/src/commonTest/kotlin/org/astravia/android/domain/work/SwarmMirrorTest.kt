package org.astravia.android.domain.work

import com.russhwolf.settings.MapSettings
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import kotlinx.serialization.json.putJsonObject
import org.astravia.android.data.remote.MemorySessionCache
import org.astravia.android.domain.remote.pairing.SettingsSecretStore
import org.astravia.android.domain.remote.protocol.RemoteEventName
import org.astravia.android.domain.remote.protocol.RemoteRequestMethod
import org.astravia.android.domain.swarm.SwarmPhase

/** The session's swarm end to end over the fake desktop: gated on `swarm`, pushed, cleared by `{swarm:null}`. */
class SwarmMirrorTest {
    private fun swarm(phase: String = "running") =
        buildJsonObject {
            putJsonObject("swarm") {
                put("phase", phase)
                put("costTotal", 1.25)
                putJsonArray("members") {
                    add(buildJsonObject { put("name", "api"); put("colorIndex", 0); putJsonObject("state") { put("kind", "working") }; put("costTotal", 1.25) })
                }
            }
        }

    private val none = buildJsonObject { put("swarm", kotlinx.serialization.json.JsonNull) }

    private fun TestScope.setup(current: () -> JsonObject): Pair<FakeDesktop, DesktopMirror> {
        val desktop = FakeDesktop(backgroundScope)
        desktop.handler = { request ->
            when (request.method) {
                RemoteRequestMethod.SessionSwarm -> respond(request.requestId, current())
                RemoteRequestMethod.SessionList -> respond(request.requestId, buildJsonObject { put("sessions", JsonArray(emptyList())) })
                else -> respond(request.requestId, buildJsonObject {})
            }
        }
        val mirror =
            DesktopMirror(
                MirrorPlatform(
                    settings = MapSettings(),
                    secrets = SettingsSecretStore(MapSettings()),
                    cache = MemorySessionCache(),
                    createTransport = desktop.createTransport,
                    deviceName = "Pixel",
                    now = { testScheduler.currentTime },
                ),
                backgroundScope,
            ).also { it.start() }
        return desktop to mirror
    }

    private suspend fun TestScope.connect(desktop: FakeDesktop, mirror: DesktopMirror, swarm: Boolean) {
        assertTrue(mirror.pairWithCode(desktop.invite()))
        assertTrue(eventually { mirror.state.value.online })
        desktop.emit(RemoteEventName.DeviceStatus, buildJsonObject { put("deviceName", "MacBook Pro"); if (swarm) put("swarm", true) })
        runCurrent()
    }

    @Test
    fun neverAsksAnOlderDesktopForASwarm() =
        runTest {
            val (desktop, mirror) = setup { swarm() }
            connect(desktop, mirror, swarm = false)
            mirror.openSession("s1")
            runCurrent()
            assertEquals(0, desktop.requests.count { it.method == RemoteRequestMethod.SessionSwarm }, "an older desktop would drop the link on it")
            desktop.emit(RemoteEventName.SessionSwarm, swarm(), sessionId = "s1")
            runCurrent()
            assertNull(mirror.state.value.swarm("s1"))
        }

    @Test
    fun asksOnOpeningAChatAndFollowsPushesUntilItEnds() =
        runTest {
            val (desktop, mirror) = setup { swarm() }
            connect(desktop, mirror, swarm = true)
            mirror.openSession("s1")
            assertTrue(eventually { mirror.state.value.swarm("s1") != null })
            assertEquals("s1", desktop.requests.last { it.method == RemoteRequestMethod.SessionSwarm }.sessionId)
            assertEquals(SwarmPhase.Running, mirror.state.value.swarm("s1")?.phase)
            assertNull(mirror.state.value.swarm("s2"), "swarms are kept per session")

            desktop.emit(RemoteEventName.SessionSwarm, swarm("paused"), sessionId = "s1")
            assertTrue(eventually { mirror.state.value.swarm("s1")?.phase == SwarmPhase.Paused })

            desktop.emit(RemoteEventName.SessionSwarm, none, sessionId = "s1")
            assertTrue(eventually { mirror.state.value.swarm("s1") == null })
        }

    @Test
    fun asksAgainWhenTheDesktopReconnects() =
        runTest {
            val (desktop, mirror) = setup { swarm() }
            connect(desktop, mirror, swarm = true)
            mirror.openSession("s1")
            assertTrue(eventually { mirror.state.value.swarm("s1") != null })
            val before = desktop.requests.count { it.method == RemoteRequestMethod.SessionSwarm }
            desktop.emit(RemoteEventName.DeviceStatus, buildJsonObject { put("deviceName", "MacBook Pro"); put("swarm", true) })
            assertTrue(eventually { desktop.requests.count { it.method == RemoteRequestMethod.SessionSwarm } > before })
        }

    @Test
    fun forgetsSwarmsWhenTheDesktopStopsServingThem() =
        runTest {
            val (desktop, mirror) = setup { swarm() }
            connect(desktop, mirror, swarm = true)
            mirror.openSession("s1")
            assertTrue(eventually { mirror.state.value.swarm("s1") != null })
            desktop.emit(RemoteEventName.DeviceStatus, buildJsonObject { put("deviceName", "MacBook Pro") })
            assertTrue(eventually { mirror.state.value.swarms.isEmpty() })
        }

    @Test
    fun stoppingASwarmIsTheSessionsAbort() =
        runTest {
            val (desktop, mirror) = setup { swarm() }
            connect(desktop, mirror, swarm = true)
            mirror.abort("s1")
            runCurrent()
            assertEquals("s1", desktop.requests.last { it.method == RemoteRequestMethod.SessionAbort }.sessionId)
            assertEquals(0, desktop.requests.count { it.method == RemoteRequestMethod.SessionSwarm })
        }
}

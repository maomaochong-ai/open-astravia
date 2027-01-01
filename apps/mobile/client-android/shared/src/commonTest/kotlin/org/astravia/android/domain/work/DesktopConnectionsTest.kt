package org.astravia.android.domain.work

import com.russhwolf.settings.MapSettings
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.astravia.android.data.remote.MemorySessionCache
import org.astravia.android.domain.remote.pairing.DesktopRecord
import org.astravia.android.domain.remote.pairing.PairingStore
import org.astravia.android.domain.remote.pairing.SettingsSecretStore
import org.astravia.android.domain.remote.protocol.RemoteCrypto

class DesktopConnectionsTest {
    private fun TestScope.platform(settings: MapSettings, secrets: MapSettings): MirrorPlatform =
        MirrorPlatform(
            settings = settings,
            secrets = SettingsSecretStore(secrets),
            cache = MemorySessionCache(),
            createTransport = { _, _ -> error("links stay offline in this test") },
            deviceName = "Pixel",
            now = { testScheduler.currentTime },
        )

    private fun desktop(key: String, name: String): DesktopRecord {
        val identity = RemoteCrypto.toBase64Url(RemoteCrypto.generateIdentityKeyPair().publicKey)
        return DesktopRecord(
            desktopIdentityKey = identity,
            desktopName = name,
            pairingId = key,
            mobileSecret = "secret-$key",
            lanEndpoints = emptyList(),
            relayBaseUrl = null,
            pairedAt = 1,
            lastSeenAt = 1,
        )
    }

    @Test
    fun keepsEveryDesktopMirrorAndSwitchesWithoutDroppingTheOthers() =
        runTest {
            val settings = MapSettings()
            val secrets = MapSettings()
            val store = PairingStore(settings, SettingsSecretStore(secrets)).also { it.load() }
            val windows = desktop("pair-windows", "Windows PC")
            val mac = desktop("pair-mac", "MacBook Pro")
            store.save(windows)
            store.save(mac)

            val connections = DesktopConnections(platform(settings, secrets), backgroundScope)
            connections.start()
            runCurrent()

            assertEquals(mac.desktopIdentityKey, connections.activeDesktopKey.value)
            assertEquals("MacBook Pro", connections.activeMirror.state.value.desktop?.desktopName)
            assertEquals(listOf("MacBook Pro", "Windows PC"), connections.desktops.value.map { it.name })
            assertEquals(setOf(mac.desktopIdentityKey, windows.desktopIdentityKey), connections.states.value.keys)
            assertTrue(connections.desktops.value.first { it.current }.id == mac.desktopIdentityKey)

            connections.selectDesktop(windows.desktopIdentityKey)
            runCurrent()
            assertEquals(windows.desktopIdentityKey, connections.activeDesktopKey.value)
            assertEquals("Windows PC", connections.activeMirror.state.value.desktop?.desktopName)
            assertEquals(2, connections.desktops.value.size)
            val persisted = PairingStore(settings, SettingsSecretStore(secrets)).also { it.load() }
            assertEquals(windows.desktopIdentityKey, persisted.getCurrent()?.desktopIdentityKey)

            connections.unpair(windows.desktopIdentityKey)
            runCurrent()
            assertEquals(listOf("MacBook Pro"), connections.desktops.value.map { it.name })
            assertEquals(setOf(mac.desktopIdentityKey), connections.states.value.keys)
            assertEquals(mac.desktopIdentityKey, connections.activeDesktopKey.value)
            assertEquals("MacBook Pro", connections.activeMirror.state.value.desktop?.desktopName)

            connections.unpair(mac.desktopIdentityKey)
            runCurrent()
            assertTrue(connections.desktops.value.isEmpty())
            assertNotNull(connections.activeMirror.state.value.unlinked, "the last computer stays readable after unpairing")
            assertNull(PairingStore(settings, SettingsSecretStore(secrets)).also { it.load() }.getCurrent())
        }
}

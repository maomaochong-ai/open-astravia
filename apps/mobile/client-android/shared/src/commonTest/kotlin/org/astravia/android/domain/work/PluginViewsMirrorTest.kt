package org.astravia.android.domain.work

import com.russhwolf.settings.MapSettings
import java.io.File
import java.nio.file.Files
import java.util.Base64
import kotlin.test.AfterTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue
import kotlinx.coroutines.async
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import kotlinx.serialization.json.putJsonObject
import org.astravia.android.data.remote.MemorySessionCache
import org.astravia.android.domain.pluginviews.PluginAssetKey
import org.astravia.android.domain.pluginviews.PluginCallMethod
import org.astravia.android.domain.remote.TranscriptItem
import org.astravia.android.domain.remote.pairing.SettingsSecretStore
import org.astravia.android.domain.remote.protocol.RemoteErrorCode
import org.astravia.android.domain.remote.protocol.RemoteEventName
import org.astravia.android.domain.remote.protocol.RemoteRequestMethod

/** Plugin tool-call views end to end over the fake desktop (ADR-0173). */
class PluginViewsMirrorTest {
    private val dir: File = Files.createTempDirectory("plugin-views").toFile()

    @AfterTest
    fun cleanUp() {
        dir.deleteRecursively()
    }

    private fun TestScope.mirror(desktop: FakeDesktop, settings: MapSettings = MapSettings()): DesktopMirror =
        DesktopMirror(
            MirrorPlatform(
                settings = settings,
                secrets = SettingsSecretStore(MapSettings()),
                cache = MemorySessionCache(),
                createTransport = desktop.createTransport,
                deviceName = "Pixel",
                now = { testScheduler.currentTime },
                pluginViewsDir = dir,
                pluginViewsDispatcher = StandardTestDispatcher(testScheduler),
            ),
            backgroundScope,
        ).also { it.start() }

    private fun bundle(revision: String) =
        buildJsonObject {
            put("id", "astravia-generative-ui")
            put("version", "1.2.0")
            put("revision", revision)
            put("remoteName", "astraviaGenerativeUi")
            put("expose", "./tool-views")
            put("entry", "dist/mf-manifest.json")
            putJsonArray("styles") { }
            putJsonObject("locales") { put("en", "locales/en.json") }
            put("defaultLocale", "en")
            putJsonArray("permissions") { add(JsonPrimitive("storage")) }
        }

    private fun views(hostVersion: String = "host-1", revision: String = "1.2.0") =
        buildJsonObject {
            put("hostVersion", hostVersion)
            putJsonArray("views") {
                add(buildJsonObject { put("toolName", "render_ui"); put("plugin", bundle(revision)) })
            }
        }

    /** What the desktop currently lists, and the files it serves. */
    private class Desktop(var views: JsonObject, val files: MutableMap<String, ByteArray> = mutableMapOf()) {
        var staleAssets = false
    }

    private fun TestScope.paired(model: Desktop, status: Boolean = true): Pair<FakeDesktop, DesktopMirror> {
        val desktop = FakeDesktop(backgroundScope)
        desktop.handler = { request ->
            val payload = request.payload as? JsonObject
            when (request.method) {
                RemoteRequestMethod.PluginViews -> respond(request.requestId, model.views)
                RemoteRequestMethod.PluginAsset ->
                    if (model.staleAssets) {
                        fail(request.requestId, RemoteErrorCode.FileChanged, "revision is stale")
                    } else {
                        val path = payload?.get("path")?.jsonPrimitive?.content.orEmpty()
                        val bytes = model.files[path]
                        if (bytes == null) {
                            fail(request.requestId, RemoteErrorCode.NotFound, "no such file")
                        } else {
                            val offset = payload?.get("offset")?.jsonPrimitive?.content?.toInt() ?: 0
                            val end = minOf(bytes.size, offset + 4)
                            respond(
                                request.requestId,
                                buildJsonObject {
                                    put("data", Base64.getEncoder().encodeToString(bytes.copyOfRange(offset, end)))
                                    put("offset", offset)
                                    put("size", bytes.size)
                                    put("mimeType", "text/javascript")
                                },
                            )
                        }
                    }
                RemoteRequestMethod.ToolCall ->
                    respond(
                        request.requestId,
                        buildJsonObject {
                            put("toolCallId", payload?.get("toolCallId")?.jsonPrimitive?.content.orEmpty())
                            put("toolName", "render_ui")
                            put("args", """{"title":"完整视图"}""")
                            put("result", "ok")
                        },
                    )
                RemoteRequestMethod.PluginCall -> respond(request.requestId, buildJsonObject { put("result", "stored") })
                RemoteRequestMethod.SessionPrompt -> respond(request.requestId, buildJsonObject { put("accepted", true) })
                RemoteRequestMethod.SessionList -> respond(request.requestId, buildJsonObject { put("sessions", JsonArray(emptyList())) })
                else -> respond(request.requestId, buildJsonObject {})
            }
        }
        val mirror = mirror(desktop)
        return desktop to mirror
    }

    private suspend fun TestScope.connect(desktop: FakeDesktop, mirror: DesktopMirror, pluginViews: Boolean) {
        assertTrue(mirror.pairWithCode(desktop.invite()))
        assertTrue(eventually { mirror.state.value.online })
        desktop.emit(RemoteEventName.DeviceStatus, buildJsonObject { put("deviceName", "MacBook Pro"); if (pluginViews) put("pluginViews", true) })
        runCurrent()
    }

    @Test
    fun asksForViewsOnlyFromADesktopThatDeclaresThem() =
        runTest {
            val (desktop, mirror) = paired(Desktop(views()))
            connect(desktop, mirror, pluginViews = false)
            assertEquals(0, desktop.requests.count { it.method == RemoteRequestMethod.PluginViews }, "an older desktop would drop the link on it")
            assertNull(mirror.state.value.pluginViews)
            assertNull(mirror.state.value.pluginViewFor("render_ui"))

            desktop.emit(RemoteEventName.DeviceStatus, buildJsonObject { put("deviceName", "MacBook Pro"); put("pluginViews", true) })
            assertTrue(eventually { mirror.state.value.pluginViews != null })
            assertEquals("host-1", mirror.state.value.pluginViews?.hostVersion)
            assertEquals("1.2.0", mirror.state.value.pluginViewFor("render_ui")?.plugin?.revision)
            assertNull(mirror.state.value.pluginViewFor("bash"))
        }

    @Test
    fun followsTheDesktopsViewListWhenItChanges() =
        runTest {
            val model = Desktop(views())
            val (desktop, mirror) = paired(model)
            connect(desktop, mirror, pluginViews = true)
            assertTrue(eventually { mirror.state.value.pluginViews?.hostVersion == "host-1" })

            desktop.emit(RemoteEventName.PluginViews, views(hostVersion = "host-2", revision = "1.3.0"))
            assertTrue(eventually { mirror.state.value.pluginViews?.hostVersion == "host-2" })
            assertEquals("1.3.0", mirror.state.value.pluginViewFor("render_ui")?.plugin?.revision)

            desktop.emit(RemoteEventName.PluginViews, buildJsonObject { put("hostVersion", "host-2"); put("views", JsonArray(emptyList())) })
            assertTrue(eventually { mirror.state.value.pluginViewFor("render_ui") == null })
        }

    @Test
    fun forgetsTheViewsWhenTheDesktopStopsServingThem() =
        runTest {
            val (desktop, mirror) = paired(Desktop(views()))
            connect(desktop, mirror, pluginViews = true)
            assertTrue(eventually { mirror.state.value.pluginViews != null })
            desktop.emit(RemoteEventName.DeviceStatus, buildJsonObject { put("deviceName", "MacBook Pro") })
            assertTrue(eventually { mirror.state.value.pluginViews == null })
            assertNull(mirror.state.value.shownPluginViews)
        }

    @Test
    fun fetchesAFileThroughPluginAssetOnceAndKeepsIt() =
        runTest {
            val model = Desktop(views(), mutableMapOf("assets/app.js" to "export const x = 1".encodeToByteArray(), "dist/mf-manifest.json" to "{}".encodeToByteArray()))
            val (desktop, mirror) = paired(model)
            connect(desktop, mirror, pluginViews = true)
            val source = assertNotNull(mirror.pluginViewSource("s1"))

            val asset = async { source.assets.get(PluginAssetKey.Host("host-1", "assets/app.js")) }
            assertTrue(eventually { asset.isCompleted })
            assertEquals("export const x = 1", asset.await()?.file?.readText())
            val requests = desktop.requests.filter { it.method == RemoteRequestMethod.PluginAsset }
            assertEquals(5, requests.size, "18 bytes in 4-byte chunks")
            assertEquals(listOf("host-1"), requests.map { it.payload?.jsonObject?.get("revision")?.jsonPrimitive?.content }.distinct())
            assertNull(requests.first().payload?.jsonObject?.get("pluginId"), "a host file names no plugin")
            assertNull(requests.first().payload?.jsonObject?.get("length"), "off the P2P channel the desktop's own chunk size is used")

            val manifest = async { source.assets.get(PluginAssetKey.Plugin("astravia-generative-ui", "1.2.0", "dist/mf-manifest.json")) }
            assertTrue(eventually { manifest.isCompleted })
            val pluginRequest = desktop.requests.last { it.method == RemoteRequestMethod.PluginAsset }.payload?.jsonObject
            assertEquals("astravia-generative-ui", pluginRequest?.get("pluginId")?.jsonPrimitive?.content)
            assertEquals("1.2.0", pluginRequest?.get("revision")?.jsonPrimitive?.content)

            val again = async { source.assets.get(PluginAssetKey.Host("host-1", "assets/app.js")) }
            assertTrue(eventually { again.isCompleted })
            assertEquals(6, desktop.requests.count { it.method == RemoteRequestMethod.PluginAsset }, "the second read of the page's script is from disk")
        }

    @Test
    fun aMissingFileIsNullAndAStaleRevisionRefreshesTheViews() =
        runTest {
            val model = Desktop(views())
            val (desktop, mirror) = paired(model)
            connect(desktop, mirror, pluginViews = true)
            assertTrue(eventually { mirror.state.value.pluginViews != null })
            val source = assertNotNull(mirror.pluginViewSource("s1"))

            val missing = async { source.assets.get(PluginAssetKey.Host("host-1", "nope.js")) }
            assertTrue(eventually { missing.isCompleted })
            assertNull(missing.await())

            val before = desktop.requests.count { it.method == RemoteRequestMethod.PluginViews }
            model.staleAssets = true
            model.views = views(hostVersion = "host-2")
            val stale = async { source.assets.get(PluginAssetKey.Host("host-1", "assets/app.js")) }
            assertTrue(eventually { stale.isCompleted })
            assertNull(stale.await())
            assertTrue(eventually { mirror.state.value.pluginViews?.hostVersion == "host-2" })
            assertEquals(before + 1, desktop.requests.count { it.method == RemoteRequestMethod.PluginViews })
        }

    @Test
    fun readsAToolCallInItsSessionAndForwardsStorageCalls() =
        runTest {
            val (desktop, mirror) = paired(Desktop(views()))
            connect(desktop, mirror, pluginViews = true)
            val source = assertNotNull(mirror.pluginViewSource("s1"))

            val call = async { source.toolCall("t-9") }
            assertTrue(eventually { call.isCompleted })
            assertEquals("""{"title":"完整视图"}""", call.await().args)
            val request = desktop.requests.last { it.method == RemoteRequestMethod.ToolCall }
            assertEquals("s1", request.sessionId)
            assertEquals("t-9", request.payload?.jsonObject?.get("toolCallId")?.jsonPrimitive?.content)

            val stored = async { source.call("astravia-generative-ui", PluginCallMethod.StorageReadFile, listOf(JsonPrimitive("form.json"))) }
            assertTrue(eventually { stored.isCompleted })
            assertEquals(JsonPrimitive("stored"), stored.await())
            val forwarded = desktop.requests.last { it.method == RemoteRequestMethod.PluginCall }.payload?.jsonObject
            assertEquals("storage.readFile", forwarded?.get("method")?.jsonPrimitive?.content)
            assertEquals("astravia-generative-ui", forwarded?.get("pluginId")?.jsonPrimitive?.content)
        }

    @Test
    fun aPromptFromAViewIsTheUsersMessageInThatSession() =
        runTest {
            val (desktop, mirror) = paired(Desktop(views()))
            connect(desktop, mirror, pluginViews = true)
            val source = assertNotNull(mirror.pluginViewSource("s1"))

            val sent = async { source.sendPrompt("已提交：张三") }
            assertTrue(eventually { sent.isCompleted })
            assertTrue(sent.await())
            val prompt = desktop.requests.last { it.method == RemoteRequestMethod.SessionPrompt }
            assertEquals("s1", prompt.sessionId)
            assertEquals("已提交：张三", prompt.payload?.jsonObject?.get("text")?.jsonPrimitive?.content)
            val shown = mirror.state.value.transcript("s1").items.filterIsInstance<TranscriptItem.User>().map { it.text }
            assertEquals(listOf("已提交：张三"), shown, "it shows in the chat like a message the user typed")
        }

    @Test
    fun aPromptThatCannotGoOutSaysSo() =
        runTest {
            val (desktop, mirror) = paired(Desktop(views()))
            connect(desktop, mirror, pluginViews = true)
            val source = assertNotNull(mirror.pluginViewSource("s1"))
            desktop.dropConnections()
            desktop.reachable = false
            val sent = async { source.sendPrompt("还在吗") }
            assertTrue(eventually { sent.isCompleted })
            assertEquals(false, sent.await())
        }

    @Test
    fun aPhoneWithNoPluginFolderShowsPlainCards() =
        runTest {
            val desktop = FakeDesktop(backgroundScope)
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
            assertNull(mirror.pluginViewSource("s1"))
        }

    @Test
    fun filesFromAnotherComputerAreDroppedWhenPairingWithThisOne() =
        runTest {
            val settings = MapSettings()
            File(dir, "host/old-host").mkdirs()
            File(dir, "host/old-host/index.html").writeText("old")
            settings.putString("astravia.pluginFilesOwner", "another-computer")
            val desktop = FakeDesktop(backgroundScope)
            val mirror = mirror(desktop, settings)
            assertTrue(mirror.pairWithCode(desktop.invite()))
            assertTrue(eventually { !File(dir, "host/old-host/index.html").exists() })
        }
}

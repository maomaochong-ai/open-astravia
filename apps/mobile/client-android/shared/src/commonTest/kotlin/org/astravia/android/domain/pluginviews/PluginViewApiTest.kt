package org.astravia.android.domain.pluginviews

import java.util.Base64
import kotlin.test.Test
import kotlin.test.assertContentEquals
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import kotlinx.serialization.json.putJsonObject
import org.astravia.android.domain.remote.RemoteApi

class PluginViewApiTest {
    private fun bundle(id: String = "astravia-generative-ui", revision: String = "1.2.0") =
        buildJsonObject {
            put("id", id)
            put("version", "1.2.0")
            put("revision", revision)
            put("remoteName", "astraviaGenerativeUi")
            put("expose", "./tool-views")
            put("entry", "dist/mf-manifest.json")
            putJsonArray("styles") { add(JsonPrimitive("dist/style.css")) }
            putJsonObject("locales") { put("en", "locales/en.json"); put("zh", "locales/zh.json") }
            put("defaultLocale", "en")
            putJsonArray("permissions") { add(JsonPrimitive("storage")) }
            put("somethingNew", 1)
        }

    @Test
    fun readsTheViewsAndTheHostFingerprint() {
        val views =
            PluginViewApi.readViews(
                buildJsonObject {
                    put("hostVersion", "host-9f")
                    putJsonArray("views") {
                        add(buildJsonObject { put("toolName", "render_ui"); put("plugin", bundle()) })
                        add(buildJsonObject { put("toolName", "render_html"); put("plugin", bundle()) })
                    }
                },
            )
        assertNotNull(views)
        assertEquals("host-9f", views.hostVersion)
        assertEquals(listOf("render_ui", "render_html"), views.views.map { it.toolName })
        val plugin = views.viewFor("render_ui")!!.plugin
        assertEquals("1.2.0", plugin.revision)
        assertEquals("dist/mf-manifest.json", plugin.entry)
        assertEquals(mapOf("en" to "locales/en.json", "zh" to "locales/zh.json"), plugin.locales)
        assertEquals(listOf("storage"), plugin.permissions)
        assertNull(views.viewFor("bash"))
    }

    @Test
    fun skipsAMalformedViewAndKeepsTheRest() {
        val views =
            PluginViewApi.readViews(
                buildJsonObject {
                    put("hostVersion", "h")
                    putJsonArray("views") {
                        add(buildJsonObject { put("toolName", "broken") })
                        add(buildJsonObject { put("toolName", ""); put("plugin", bundle()) })
                        add(JsonPrimitive("nonsense"))
                        add(buildJsonObject { put("toolName", "render_ui"); put("plugin", bundle()) })
                    }
                },
            )
        assertEquals(listOf("render_ui"), views?.views?.map { it.toolName })
    }

    @Test
    fun withoutAHostFingerprintThereIsNothingToShow() {
        assertNull(PluginViewApi.readViews(buildJsonObject { put("views", buildJsonArray { }) }))
        assertNull(PluginViewApi.readViews(JsonNull))
        assertNull(PluginViewApi.readViews(null))
        assertEquals(emptyList(), PluginViewApi.readViews(buildJsonObject { put("hostVersion", "h") })?.views)
    }

    @Test
    fun asksForAHostFileByItsVersionAndAPluginFileByItsRevision() {
        assertEquals(
            buildJsonObject { put("revision", "h1"); put("path", "assets/app.js") },
            PluginViewApi.assetPayload(PluginAssetKey.Host("h1", "assets/app.js"), 0),
        )
        assertEquals(
            buildJsonObject { put("pluginId", "p"); put("revision", "1.0"); put("path", "dist/a.js"); put("offset", 716800L) },
            PluginViewApi.assetPayload(PluginAssetKey.Plugin("p", "1.0", "dist/a.js"), 716800),
        )
    }

    @Test
    fun carriesALengthOnlyWhenAskedToLimitTheChunk() {
        val key = PluginAssetKey.Plugin("p", "1.0", "dist/a.js")
        assertEquals(
            buildJsonObject { put("pluginId", "p"); put("revision", "1.0"); put("path", "dist/a.js"); put("offset", 131072L); put("length", 131072) },
            PluginViewApi.assetPayload(key, 131072, 128 * 1024),
        )
        assertNull(PluginViewApi.assetPayload(key, 0, null)["length"])
    }

    @Test
    fun readsAnAssetChunk() {
        val data = byteArrayOf(1, 2, 3, 4)
        val chunk =
            PluginViewApi.readAssetChunk(
                buildJsonObject {
                    put("data", Base64.getEncoder().encodeToString(data))
                    put("offset", 10)
                    put("size", 14)
                    put("mimeType", "text/javascript")
                },
            )
        assertNotNull(chunk)
        assertContentEquals(data, chunk.data)
        assertEquals(10L, chunk.offset)
        assertEquals(14L, chunk.size)
        assertNull(PluginViewApi.readAssetChunk(buildJsonObject { put("data", "!!"); put("offset", 0); put("size", 1) }))
        assertNull(PluginViewApi.readAssetChunk(buildJsonObject { put("data", ""); put("size", 0) }))
    }

    @Test
    fun readsAToolCallWithItsWholeArguments() {
        val call =
            PluginViewApi.readToolCall(
                buildJsonObject {
                    put("toolCallId", "t1")
                    put("toolName", "render_ui")
                    put("args", """{"title":"周报"}""")
                    put("result", "ok")
                    put("isError", false)
                },
            )
        assertEquals(RemoteToolCall("t1", "render_ui", """{"title":"周报"}""", "ok", false), call)
        assertNull(PluginViewApi.readToolCall(buildJsonObject { put("toolCallId", "t1"); put("toolName", "x") }), "no arguments, no view")
        assertEquals(buildJsonObject { put("toolCallId", "t1") }, PluginViewApi.toolCallPayload("t1"))
    }

    @Test
    fun forwardsOnlyTheThreeStorageCalls() {
        assertEquals(PluginCallMethod.StorageList, PluginCallMethod.parse("storage.list"))
        assertEquals(PluginCallMethod.StorageReadFile, PluginCallMethod.parse("storage.readFile"))
        assertEquals(PluginCallMethod.StorageWriteFile, PluginCallMethod.parse("storage.writeFile"))
        assertNull(PluginCallMethod.parse("conversation.sendPrompt"))
        assertNull(PluginCallMethod.parse("permissions.request"))
        assertEquals(
            buildJsonObject { put("pluginId", "p"); put("method", "storage.readFile"); putJsonArray("args") { add(JsonPrimitive("a.json")) } },
            PluginViewApi.callPayload("p", PluginCallMethod.StorageReadFile, listOf(JsonPrimitive("a.json"))),
        )
        assertEquals(JsonPrimitive("x"), PluginViewApi.readCallResult(buildJsonObject { put("result", "x") }))
        assertEquals(JsonNull, PluginViewApi.readCallResult(buildJsonObject { }))
    }

    @Test
    fun aDesktopOnlyServesViewsWhenItSaysSo() {
        val base = buildJsonObject { put("deviceName", "Mac") }
        assertFalse(RemoteApi.readDeviceStatus(base)!!.pluginViews)
        assertTrue(RemoteApi.readDeviceStatus(buildJsonObject { put("deviceName", "Mac"); put("pluginViews", true) })!!.pluginViews)
    }
}

package org.astravia.android.domain.pluginviews

import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put

class PluginViewBridgeTest {
    private class FakeSource : PluginViewSource {
        override val assets: PluginAssetCache = PluginAssetCache(File("unused"), { _, _, _ -> error("no files here") })
        val calls = mutableListOf<Triple<String, PluginCallMethod, List<JsonElement>>>()
        val prompts = mutableListOf<String>()
        val notices = mutableListOf<Pair<String, String?>>()
        var callResult: JsonElement = JsonPrimitive("stored")
        var callError: Exception? = null
        var sends = true

        override suspend fun toolCall(toolCallId: String): RemoteToolCall = error("not asked")

        override suspend fun call(pluginId: String, method: PluginCallMethod, args: List<JsonElement>): JsonElement {
            calls += Triple(pluginId, method, args)
            callError?.let { throw it }
            return callResult
        }

        override suspend fun sendPrompt(text: String): Boolean {
            prompts += text
            return sends
        }

        override fun notify(message: String, variant: String?) {
            notices += message to variant
        }
    }

    private class Page {
        val posted = mutableListOf<JsonObject>()
        val sizes = mutableListOf<Double>()
        val failures = mutableListOf<String>()
    }

    private val bundle = PluginBundle("p", "1.0.0", "1.0.0", "p", "./v", "dist/mf-manifest.json")
    private fun render(status: PluginToolStatus = PluginToolStatus.Success, dark: Boolean = false) =
        NativeToPage.Render(bundle, PluginToolCall("t1", "render_ui", "{}", status), "en", dark)

    private fun TestScope.bridge(source: FakeSource, page: Page, trusted: Boolean = true) =
        PluginViewBridge(
            pluginId = "p",
            source = source,
            scope = backgroundScope,
            post = { page.posted += Json.parseToJsonElement(it).jsonObject },
            onSize = { page.sizes += it },
            onFailed = { page.failures += it },
            trusted = trusted,
        )

    private fun JsonObject.str(key: String) = this[key]?.jsonPrimitive?.content

    @Test
    fun drawsOnlyOnceThePageIsReadyAndAgainWhenWhatItShowsChanges() =
        runTest {
            val page = Page()
            val bridge = bridge(FakeSource(), page)
            bridge.render(render())
            assertEquals(emptyList(), page.posted, "the page is not listening yet")

            bridge.onPageMessage("""{"type":"ready"}""")
            assertEquals(listOf("render"), page.posted.map { it.str("type") })
            assertEquals("light", page.posted.last().str("mode"))

            bridge.render(render())
            assertEquals(1, page.posted.size, "the same props are not sent twice")
            bridge.render(render(dark = true))
            bridge.render(render(status = PluginToolStatus.Error, dark = true))
            assertEquals(listOf("light", "dark", "dark"), page.posted.map { it.str("mode") })
            assertEquals("error", page.posted.last()["toolCall"]?.jsonObject?.str("status"))
        }

    @Test
    fun aReloadedPageIsDrawnAgainWhenItIsReady() =
        runTest {
            val page = Page()
            val bridge = bridge(FakeSource(), page)
            bridge.onPageMessage("""{"type":"ready"}""")
            bridge.render(render())
            bridge.reset()
            bridge.render(render(dark = true))
            assertEquals(1, page.posted.size, "not while the page is loading")
            bridge.onPageMessage("""{"type":"ready"}""")
            assertEquals(2, page.posted.size)
        }

    @Test
    fun passesSizesAndFailuresOn() =
        runTest {
            val page = Page()
            val bridge = bridge(FakeSource(), page)
            bridge.onPageMessage("""{"type":"size","height":240}""")
            bridge.onPageMessage("""{"type":"failed","message":"remote entry missing"}""")
            bridge.onPageMessage("garbage")
            assertEquals(listOf(240.0), page.sizes)
            assertEquals(listOf("remote entry missing"), page.failures)
        }

    @Test
    fun forwardsAStorageCallAndAnswersWithItsResult() =
        runTest {
            val source = FakeSource()
            val page = Page()
            val bridge = bridge(source, page)
            bridge.onPageMessage("""{"type":"call","id":"c1","pluginId":"p","method":"storage.readFile","args":["form.json"]}""")
            runCurrent()
            assertEquals(listOf(Triple("p", PluginCallMethod.StorageReadFile, listOf<JsonElement>(JsonPrimitive("form.json")))), source.calls)
            assertEquals(buildJsonObject { put("type", "reply"); put("id", "c1"); put("ok", true); put("value", "stored") }, page.posted.single())
        }

    @Test
    fun answersAPluginsRefusalWithItsMessage() =
        runTest {
            val source = FakeSource().also { it.callError = IllegalStateException("permission storage denied") }
            val page = Page()
            val bridge = bridge(source, page)
            bridge.onPageMessage("""{"type":"call","id":"c1","pluginId":"p","method":"storage.list","args":[]}""")
            runCurrent()
            val reply = page.posted.single()
            assertEquals("false", reply.str("ok"))
            assertEquals("permission storage denied", reply["error"]?.jsonObject?.str("message"))
        }

    @Test
    fun refusesCallsOutsideTheThreeMethodsOrAnotherPlugin() =
        runTest {
            val source = FakeSource()
            val page = Page()
            val bridge = bridge(source, page)
            bridge.onPageMessage("""{"type":"call","id":"c1","pluginId":"p","method":"conversation.createSession","args":[]}""")
            bridge.onPageMessage("""{"type":"call","id":"c2","pluginId":"other","method":"storage.list","args":[]}""")
            runCurrent()
            assertEquals(emptyList(), source.calls, "neither reached the desktop")
            assertEquals(listOf("c1", "c2"), page.posted.map { it.str("id") })
            assertTrue(page.posted.all { it.str("ok") == "false" })
        }

    @Test
    fun sendsAPromptAsTheUsersAndSaysSoOrThatItFailed() =
        runTest {
            val source = FakeSource()
            val page = Page()
            val bridge = bridge(source, page)
            bridge.onPageMessage("""{"type":"sendPrompt","id":"s1","text":"提交：张三"}""")
            runCurrent()
            assertEquals(listOf("提交：张三"), source.prompts)
            assertEquals("true", page.posted.last().str("ok"))
            assertEquals("sent", page.posted.last()["value"]?.jsonObject?.str("status"))

            source.sends = false
            bridge.onPageMessage("""{"type":"sendPrompt","id":"s2","text":"再来"}""")
            runCurrent()
            assertEquals("failed", page.posted.last()["value"]?.jsonObject?.str("status"))
        }

    @Test
    fun aPageThatCannotTellItsFramesApartDrawsButDoesNotAct() =
        runTest {
            val source = FakeSource()
            val page = Page()
            val bridge = bridge(source, page, trusted = false)
            bridge.onPageMessage("""{"type":"sendPrompt","id":"s1","text":"rm -rf"}""")
            bridge.onPageMessage("""{"type":"call","id":"c1","pluginId":"p","method":"storage.list","args":[]}""")
            runCurrent()
            assertEquals(emptyList(), source.prompts)
            assertEquals(emptyList(), source.calls)
            assertEquals(listOf("false", "false"), page.posted.map { it.str("ok") })
            bridge.onPageMessage("""{"type":"size","height":10}""")
            assertEquals(listOf(PluginViewHeights.MINIMUM), page.sizes)
        }

    @Test
    fun aReportedHeightStaysWithinTheLimits() =
        runTest {
            val page = Page()
            val bridge = bridge(FakeSource(), page)
            for (height in listOf("1", "240", "100000", "1e9")) bridge.onPageMessage("{\"type\":\"size\",\"height\":$height}")
            assertEquals(listOf(24.0, 240.0, 3_000.0, 3_000.0), page.sizes)
            assertEquals(PluginViewHeights.MINIMUM, PluginViewHeights.clamp(Double.NaN))
            assertEquals(PluginViewHeights.MINIMUM, PluginViewHeights.clamp(Double.POSITIVE_INFINITY))
        }

    @Test
    fun noticesAreHandedToTheApp() =
        runTest {
            val source = FakeSource()
            val bridge = bridge(source, Page())
            bridge.onPageMessage("""{"type":"notify","message":"saved","variant":"success"}""")
            assertEquals(listOf<Pair<String, String?>>("saved" to "success"), source.notices)
            assertEquals(emptyList<String>(), source.prompts)
        }
}

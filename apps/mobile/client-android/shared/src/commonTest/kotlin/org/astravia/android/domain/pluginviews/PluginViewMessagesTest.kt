package org.astravia.android.domain.pluginviews

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put

class PluginViewMessagesTest {
    private val bundle =
        PluginBundle(
            id = "astravia-generative-ui",
            version = "1.2.0",
            revision = "1.2.0",
            remoteName = "astraviaGenerativeUi",
            expose = "./tool-views",
            entry = "dist/mf-manifest.json",
        )

    private fun render(args: String = """{"title":"周报","fields":[1,2]}""", status: PluginToolStatus = PluginToolStatus.Success, dark: Boolean = true) =
        NativeToPage.Render(
            view = bundle,
            toolCall = PluginToolCall("t1", "render_ui", args, status, result = "ok", isError = null),
            locale = "zh",
            dark = dark,
        )

    private fun parse(text: String): JsonObject = Json.parseToJsonElement(text).jsonObject

    @Test
    fun renderCarriesTheBundleTheCallAndHowToDrawIt() {
        val message = parse(PluginViewMessages.encode(render()))
        assertEquals("render", message["type"]?.jsonPrimitive?.content)
        val view = message["view"]!!.jsonObject
        assertEquals("astravia-generative-ui", view["id"]?.jsonPrimitive?.content)
        assertEquals("dist/mf-manifest.json", view["entry"]?.jsonPrimitive?.content)
        assertEquals(JsonArray(emptyList()), view["styles"], "a field the plugin has no value for is still there for the page")
        assertEquals("en", view["defaultLocale"]?.jsonPrimitive?.content)
        val call = message["toolCall"]!!.jsonObject
        assertEquals("t1", call["toolCallId"]?.jsonPrimitive?.content)
        assertEquals("render_ui", call["toolName"]?.jsonPrimitive?.content)
        assertEquals("周报", call["args"]?.jsonObject?.get("title")?.jsonPrimitive?.content, "arguments arrive as an object, not as text")
        assertEquals(2, call["args"]?.jsonObject?.get("fields")?.jsonArray?.size)
        assertEquals("success", call["status"]?.jsonPrimitive?.content)
        assertEquals("ok", call["result"]?.jsonPrimitive?.content)
        assertNull(call["isError"], "left out when unknown")
        assertEquals("zh", message["locale"]?.jsonPrimitive?.content)
        assertEquals("dark", message["mode"]?.jsonPrimitive?.content)
        assertEquals("light", parse(PluginViewMessages.encode(render(dark = false)))["mode"]?.jsonPrimitive?.content)
    }

    @Test
    fun argumentsThatAreNotAnObjectReachThePageAsAnEmptyOne() {
        for (args in listOf("", "[1]", "\"x\"", "{broken", "null")) {
            val call = parse(PluginViewMessages.encode(render(args)))["toolCall"]!!.jsonObject
            assertEquals(JsonObject(emptyMap()), call["args"], args)
        }
    }

    @Test
    fun aFailedCallIsSentAsAnError() {
        val call = NativeToPage.Render(bundle, PluginToolCall("t1", "render_ui", "{}", PluginToolStatus.Error, "boom", true), "en", false)
        val sent = parse(PluginViewMessages.encode(call))["toolCall"]!!.jsonObject
        assertEquals("error", sent["status"]?.jsonPrimitive?.content)
        assertEquals("true", sent["isError"]?.jsonPrimitive?.content)
    }

    @Test
    fun repliesCarryTheValueOrTheMessage() {
        val ok = parse(PluginViewMessages.encode(NativeToPage.Reply("c1", NativeToPage.Reply.Outcome.Value(JsonPrimitive(3)))))
        assertEquals(buildJsonObject { put("type", "reply"); put("id", "c1"); put("ok", true); put("value", 3) }, ok)
        val failed = parse(PluginViewMessages.encode(NativeToPage.Reply("c2", NativeToPage.Reply.Outcome.Failure("denied"))))
        assertEquals("false", failed["ok"]?.jsonPrimitive?.content)
        assertEquals("denied", failed["error"]?.jsonObject?.get("message")?.jsonPrimitive?.content)
    }

    @Test
    fun readsEveryMessageThePageSends() {
        assertEquals(PageToNative.Ready, PluginViewMessages.decode("""{"type":"ready"}"""))
        assertEquals(PageToNative.Size(312.5), PluginViewMessages.decode("""{"type":"size","height":312.5}"""))
        assertEquals(
            PageToNative.Call("c1", "p", "storage.readFile", listOf(JsonPrimitive("a.json"), JsonPrimitive(2))),
            PluginViewMessages.decode("""{"type":"call","id":"c1","pluginId":"p","method":"storage.readFile","args":["a.json",2]}"""),
        )
        assertEquals(PageToNative.Call("c1", "p", "storage.list", emptyList()), PluginViewMessages.decode("""{"type":"call","id":"c1","pluginId":"p","method":"storage.list"}"""))
        assertEquals(PageToNative.SendPrompt("s1", "提交了表单"), PluginViewMessages.decode("""{"type":"sendPrompt","id":"s1","text":"提交了表单"}"""))
        assertEquals(PageToNative.Notify("saved", "success"), PluginViewMessages.decode("""{"type":"notify","message":"saved","variant":"success"}"""))
        assertEquals(PageToNative.Notify("hi", null), PluginViewMessages.decode("""{"type":"notify","message":"hi"}"""))
        assertEquals(PageToNative.Failed("no entry"), PluginViewMessages.decode("""{"type":"failed","message":"no entry"}"""))
    }

    @Test
    fun ignoresWhatIsNotAMessage() {
        for (raw in listOf("", "nope", "[]", "{}", """{"type":"fly"}""", """{"type":"size","height":-1}""", """{"type":"size"}""", """{"type":"call","id":"c"}""", """{"type":"sendPrompt","id":"s"}""")) {
            assertNull(PluginViewMessages.decode(raw), raw)
        }
    }

    @Test
    fun theScriptHandsTheMessageToTheHostAndSurvivesLineSeparators() {
        val script = PluginViewMessages.receiveScript("{\"a\":\"x y z\"}")
        assertTrue(script.startsWith("window.__astraviaHost&&window.__astraviaHost.receive("))
        assertTrue(script.endsWith(")"))
        assertTrue(' ' !in script && ' ' !in script)
        assertTrue("\\u2028" in script && "\\u2029" in script)
    }

    @Test
    fun aSendPromptResultSaysSentOrFailed() {
        assertEquals(buildJsonObject { put("status", "sent") }, PluginViewMessages.sendPromptResult(true))
        val failed = PluginViewMessages.sendPromptResult(false, "offline").jsonObject
        assertEquals("failed", failed["status"]?.jsonPrimitive?.content)
        assertEquals("offline", failed["error"]?.jsonObject?.get("message")?.jsonPrimitive?.content)
    }
}

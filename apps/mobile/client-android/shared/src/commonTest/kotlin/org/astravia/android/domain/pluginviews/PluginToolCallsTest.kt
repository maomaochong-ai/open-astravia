package org.astravia.android.domain.pluginviews

import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.JsonElement
import org.astravia.android.domain.remote.ToolCard
import org.astravia.android.domain.remote.ToolCardStatus

class PluginToolCallsTest {
    private class Source(val call: RemoteToolCall? = null) : PluginViewSource {
        override val assets = PluginAssetCache(File("unused"), { _, _, _ -> error("no files here") })
        val asked = mutableListOf<String>()

        override suspend fun toolCall(toolCallId: String): RemoteToolCall {
            asked += toolCallId
            return call ?: throw IllegalStateException("desktop is offline")
        }

        override suspend fun call(pluginId: String, method: PluginCallMethod, args: List<JsonElement>): JsonElement = error("unused")

        override suspend fun sendPrompt(text: String): Boolean = error("unused")

        override fun notify(message: String, variant: String?) = Unit
    }

    private fun card(status: ToolCardStatus, args: String? = """{"preview":"…"}""") = ToolCard("t1", "render_ui", status, args = args)

    @Test
    fun aCallBeingWrittenOrRunHasNoViewYet() {
        assertTrue(PluginToolCalls.isPending(card(ToolCardStatus.Generating)))
        assertTrue(PluginToolCalls.isPending(card(ToolCardStatus.Running)))
        assertFalse(PluginToolCalls.isPending(card(ToolCardStatus.Done)))
        assertFalse(PluginToolCalls.isPending(card(ToolCardStatus.Failed)))
    }

    @Test
    fun aFinishedCallIsFetchedWholeNotTakenFromThePreview() =
        runTest {
            val source = Source(RemoteToolCall("t1", "render_ui", """{"title":"完整参数"}""", "rendered", false))
            val call = PluginToolCalls.load(source, card(ToolCardStatus.Done))
            assertEquals(listOf("t1"), source.asked)
            assertEquals("""{"title":"完整参数"}""", call.args)
            assertEquals(PluginToolStatus.Success, call.status)
            assertEquals("rendered", call.result)
            assertNull(call.isError)
        }

    @Test
    fun aFailedCallIsShownAsAnError() =
        runTest {
            val failed = PluginToolCalls.load(Source(RemoteToolCall("t1", "render_ui", "{}", "boom", true)), card(ToolCardStatus.Failed))
            assertEquals(PluginToolStatus.Error, failed.status)
            assertEquals(true, failed.isError)
            val flagged = PluginToolCalls.load(Source(RemoteToolCall("t1", "render_ui", "{}", "boom", true)), card(ToolCardStatus.Done))
            assertEquals(PluginToolStatus.Error, flagged.status, "the desktop's word counts too")
        }

    @Test
    fun noDesktopNoView() =
        runTest {
            assertFailsWith<IllegalStateException> { PluginToolCalls.load(Source(), card(ToolCardStatus.Done)) }
        }
}

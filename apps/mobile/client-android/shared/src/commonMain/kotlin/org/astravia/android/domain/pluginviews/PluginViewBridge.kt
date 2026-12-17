package org.astravia.android.domain.pluginviews

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonElement

/**
 * What a plugin view card needs from the app for one chat session. The cache serves the
 * WebView's files; the rest answers what the page asks through the bridge.
 */
interface PluginViewSource {
    val assets: PluginAssetCache

    /** The call's whole arguments and result. Throws when the desktop cannot be reached or has no such call. */
    suspend fun toolCall(toolCallId: String): RemoteToolCall

    /** A storage call of a plugin on the desktop; throws with the plugin's own message when it refuses. */
    suspend fun call(pluginId: String, method: PluginCallMethod, args: List<JsonElement>): JsonElement

    /** Sends `text` as the user's message in this chat; false when it did not go out. */
    suspend fun sendPrompt(text: String): Boolean

    fun notify(message: String, variant: String?)
}

/** The height a plugin view may take, whatever the page reports (the same limits as the iPhone's). */
object PluginViewHeights {
    const val MINIMUM = 24.0
    const val MAXIMUM = 3_000.0

    /**
     * A page that reports nothing sensible keeps its box small, and one that grows without end
     * (`min-height: 100vh` feeds the box back into the page's own viewport) stops at the maximum.
     */
    fun clamp(height: Double): Double = if (height.isFinite()) height.coerceIn(MINIMUM, MAXIMUM) else MINIMUM
}

/**
 * The native end of one view host page's message channel (ADR-0173): decodes what the page
 * posts and answers it. Everything runs on [scope], the app's main-thread scope, because the
 * desktop mirror behind [source] is confined to it; the platform view only moves strings in
 * and out through [post].
 */
class PluginViewBridge(
    private val pluginId: String,
    private val source: PluginViewSource,
    private val scope: CoroutineScope,
    /** Hands an encoded [NativeToPage] to the page. */
    private val post: (String) -> Unit,
    private val onSize: (Double) -> Unit,
    private val onFailed: (String) -> Unit,
    /**
     * False where the platform cannot tell the host page's own messages from a frame inside it,
     * such as the sandboxed HTML a plugin shows: such a page may draw, but not act for the user.
     */
    private val trusted: Boolean = true,
) {
    private var ready = false
    private var render: NativeToPage.Render? = null

    /** What the page should show now; sent at once when the page is ready, else once it says so. */
    fun render(next: NativeToPage.Render) {
        if (next == render) return
        render = next
        if (ready) post(PluginViewMessages.encode(next))
    }

    /** The page was reloaded: it will say `ready` again. */
    fun reset() {
        ready = false
    }

    fun onPageMessage(raw: String) {
        when (val message = PluginViewMessages.decode(raw) ?: return) {
            PageToNative.Ready -> {
                ready = true
                render?.let { post(PluginViewMessages.encode(it)) }
            }
            is PageToNative.Size -> onSize(PluginViewHeights.clamp(message.height))
            is PageToNative.Call -> reply(message.id) { call(message) }
            is PageToNative.SendPrompt ->
                reply(message.id) {
                    if (!trusted) throw IllegalStateException("Not available on the phone")
                    val sent = source.sendPrompt(message.text)
                    PluginViewMessages.sendPromptResult(sent, if (sent) null else "The message was not sent")
                }
            is PageToNative.Notify -> source.notify(message.message, message.variant)
            is PageToNative.Failed -> onFailed(message.message)
        }
    }

    private suspend fun call(message: PageToNative.Call): JsonElement {
        if (!trusted) throw IllegalStateException("Not available on the phone")
        // The page hosts one plugin and may reach only that plugin's own storage.
        if (message.pluginId != pluginId) throw IllegalArgumentException("Not available on the phone")
        val method = PluginCallMethod.parse(message.method) ?: throw IllegalArgumentException("Not available on the phone: ${message.method}")
        return source.call(pluginId, method, message.args)
    }

    private fun reply(id: String, work: suspend () -> JsonElement) {
        scope.launch {
            val outcome =
                try {
                    NativeToPage.Reply.Outcome.Value(work())
                } catch (error: CancellationException) {
                    throw error
                } catch (error: Exception) {
                    NativeToPage.Reply.Outcome.Failure(error.message ?: "Request failed")
                }
            post(PluginViewMessages.encode(NativeToPage.Reply(id, outcome)))
        }
    }
}

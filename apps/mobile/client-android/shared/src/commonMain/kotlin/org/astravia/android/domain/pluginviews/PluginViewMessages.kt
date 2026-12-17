package org.astravia.android.domain.pluginviews

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.put

/** How far the tool call a page renders has got: the desktop's `pending | success | error | cancelled`. */
enum class PluginToolStatus(val wire: String) {
    Pending("pending"),
    Success("success"),
    Error("error"),
    Cancelled("cancelled"),
}

/** The tool call as the plugin's component receives it. */
data class PluginToolCall(
    val toolCallId: String,
    val toolName: String,
    /** The complete arguments as JSON text; anything but a JSON object reaches the page as an empty one. */
    val args: String,
    val status: PluginToolStatus,
    val result: String? = null,
    val isError: Boolean? = null,
)

/** What native sends the view host page (`window.__astraviaHost.receive`). */
sealed interface NativeToPage {
    /** Draws the call; sent again whenever its props change, and the plugin is activated only once. */
    data class Render(
        val view: PluginBundle,
        val toolCall: PluginToolCall,
        /** "zh" or "en". */
        val locale: String,
        val dark: Boolean,
    ) : NativeToPage

    /** The answer to a page's `call` or `sendPrompt`, by its id. */
    data class Reply(val id: String, val outcome: Outcome) : NativeToPage {
        sealed interface Outcome {
            data class Value(val value: JsonElement) : Outcome

            data class Failure(val message: String) : Outcome
        }
    }
}

/** What the view host page sends native (`window.AstraviaHostAndroid.postMessage`). */
sealed interface PageToNative {
    data object Ready : PageToNative

    /** The page's content height in CSS pixels. */
    data class Size(val height: Double) : PageToNative

    data class Call(val id: String, val pluginId: String, val method: String, val args: List<JsonElement>) : PageToNative

    data class SendPrompt(val id: String, val text: String) : PageToNative

    data class Notify(val message: String, val variant: String?) : PageToNative

    /** The page could not load or render the plugin. */
    data class Failed(val message: String) : PageToNative
}

object PluginViewMessages {
    private val json = Json { encodeDefaults = true }

    fun encode(message: NativeToPage): String = json.encodeToString(JsonObject.serializer(), toJson(message))

    fun toJson(message: NativeToPage): JsonObject =
        when (message) {
            is NativeToPage.Render ->
                buildJsonObject {
                    put("type", "render")
                    put("view", json.encodeToJsonElement(PluginBundle.serializer(), message.view))
                    put(
                        "toolCall",
                        buildJsonObject {
                            val call = message.toolCall
                            put("toolCallId", call.toolCallId)
                            put("toolName", call.toolName)
                            put("args", argsObject(call.args))
                            put("status", call.status.wire)
                            call.result?.let { put("result", it) }
                            call.isError?.let { put("isError", it) }
                        },
                    )
                    put("locale", message.locale)
                    put("mode", if (message.dark) "dark" else "light")
                }
            is NativeToPage.Reply ->
                buildJsonObject {
                    put("type", "reply")
                    put("id", message.id)
                    when (val outcome = message.outcome) {
                        is NativeToPage.Reply.Outcome.Value -> {
                            put("ok", true)
                            put("value", outcome.value)
                        }
                        is NativeToPage.Reply.Outcome.Failure -> {
                            put("ok", false)
                            put("error", buildJsonObject { put("message", outcome.message) })
                        }
                    }
                }
        }

    /** Null for anything that is not a message of the protocol, which native then ignores. */
    fun decode(raw: String): PageToNative? {
        val obj = runCatching { json.parseToJsonElement(raw) }.getOrNull() as? JsonObject ?: return null
        return when (obj.string("type")) {
            "ready" -> PageToNative.Ready
            "size" -> obj.number("height")?.takeIf { it.isFinite() && it >= 0 }?.let(PageToNative::Size)
            "call" ->
                PageToNative.Call(
                    id = obj.string("id") ?: return null,
                    pluginId = obj.string("pluginId") ?: return null,
                    method = obj.string("method") ?: return null,
                    args = (obj["args"] as? JsonArray)?.toList().orEmpty(),
                )
            "sendPrompt" -> PageToNative.SendPrompt(obj.string("id") ?: return null, obj.string("text") ?: return null)
            "notify" -> PageToNative.Notify(obj.string("message").orEmpty(), obj.string("variant"))
            "failed" -> PageToNative.Failed(obj.string("message").orEmpty())
            else -> null
        }
    }

    /** The script that hands an encoded message to the page; U+2028 and U+2029 are escaped for older engines. */
    fun receiveScript(encoded: String): String =
        "window.__astraviaHost&&window.__astraviaHost.receive(${encoded.replace("\u2028", "\\u2028").replace("\u2029", "\\u2029")})"

    /** `{ status: "sent" }`, or `{ status: "failed", error }`: the plugin SDK's `SendPromptResult`. */
    fun sendPromptResult(sent: Boolean, error: String? = null): JsonElement =
        buildJsonObject {
            put("status", if (sent) "sent" else "failed")
            if (!sent) put("error", buildJsonObject { put("message", error.orEmpty()) })
        }

    private fun argsObject(args: String): JsonElement =
        runCatching { json.parseToJsonElement(args) }.getOrNull()?.takeIf { it is JsonObject } ?: JsonObject(emptyMap())

    private fun JsonObject.string(key: String): String? = (this[key] as? JsonPrimitive)?.takeIf { it.isString }?.content

    private fun JsonObject.number(key: String): Double? = (this[key] as? JsonPrimitive)?.takeUnless { it.isString }?.doubleOrNull
}

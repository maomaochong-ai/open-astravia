package org.astravia.android.domain.pluginviews

import java.util.Base64
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.put

/*
 * Payloads of the plugin view requests (ADR-0173): `plugin.views` (request and event),
 * `plugin.asset`, `tool.call` and `plugin.call`. A plugin renders on the desktop through
 * its own tool-call slot; the phone only runs the desktop's view host page in a WebView
 * and feeds it these.
 */

/** One installed plugin's Module Federation bundle, as the view host page needs it to load the plugin. */
@Serializable
data class PluginBundle(
    val id: String,
    val version: String,
    /** Opaque cache key: an installed plugin's version, or a dev-linked plugin's with its reload token. */
    val revision: String,
    val remoteName: String,
    val expose: String,
    /** Path inside the plugin directory, e.g. `dist/mf-manifest.json`. */
    val entry: String,
    val styles: List<String> = emptyList(),
    /** Language code to a path inside the plugin directory. */
    val locales: Map<String, String> = emptyMap(),
    val defaultLocale: String = "en",
    val permissions: List<String> = emptyList(),
)

/** A tool whose call row a plugin replaces with its own component. */
@Serializable
data class PluginView(val toolName: String, val plugin: PluginBundle)

/** The desktop's plugin views and the fingerprint of its view host page build. */
data class PluginViews(val hostVersion: String, val views: List<PluginView>) {
    private val byTool = views.associateBy { it.toolName }

    fun viewFor(toolName: String): PluginView? = byTool[toolName]

    /** Every tool name that has a view, for the chat to lay those calls out as cards. */
    val toolNames: Set<String> = byTool.keys
}

/** One chunk of a host page or plugin file. */
class PluginAssetChunk(val data: ByteArray, val offset: Long, val size: Long, val mimeType: String)

/** One tool call with its whole arguments and result, which events and history carry only as a preview. */
data class RemoteToolCall(
    val toolCallId: String,
    val toolName: String,
    /** The complete arguments as JSON text. */
    val args: String,
    val result: String? = null,
    val isError: Boolean = false,
)

/** The only plugin `ctx` methods a phone's view host may reach. */
enum class PluginCallMethod(val wire: String) {
    StorageList("storage.list"),
    StorageReadFile("storage.readFile"),
    StorageWriteFile("storage.writeFile"),
    ;

    companion object {
        fun parse(wire: String): PluginCallMethod? = entries.firstOrNull { it.wire == wire }
    }
}

object PluginViewApi {
    private val json = Json { ignoreUnknownKeys = true }

    /** `plugin.views` response or event; a malformed view is skipped, a missing host fingerprint voids the list. */
    fun readViews(value: JsonElement?): PluginViews? {
        val obj = value as? JsonObject ?: return null
        val hostVersion = obj.text("hostVersion") ?: return null
        val views =
            (obj["views"] as? JsonArray).orEmpty().mapNotNull { element ->
                runCatching { json.decodeFromJsonElement(PluginView.serializer(), element) }.getOrNull()?.takeIf { it.toolName.isNotEmpty() }
            }
        return PluginViews(hostVersion, views)
    }

    fun assetPayload(key: PluginAssetKey, offset: Long, length: Int? = null): JsonObject =
        buildJsonObject {
            when (key) {
                is PluginAssetKey.Host -> put("revision", key.version)
                is PluginAssetKey.Plugin -> {
                    put("pluginId", key.pluginId)
                    put("revision", key.revision)
                }
            }
            put("path", key.path)
            if (offset > 0) put("offset", offset)
            length?.let { put("length", it) }
        }

    fun readAssetChunk(value: JsonElement?): PluginAssetChunk? {
        val obj = value as? JsonObject ?: return null
        val data = obj.string("data")?.let { runCatching { Base64.getDecoder().decode(it) }.getOrNull() } ?: return null
        return PluginAssetChunk(
            data = data,
            offset = obj.double("offset")?.toLong() ?: return null,
            size = obj.double("size")?.toLong() ?: return null,
            mimeType = obj.string("mimeType").orEmpty(),
        )
    }

    fun toolCallPayload(toolCallId: String): JsonObject = buildJsonObject { put("toolCallId", toolCallId) }

    fun readToolCall(value: JsonElement?): RemoteToolCall? {
        val obj = value as? JsonObject ?: return null
        return RemoteToolCall(
            toolCallId = obj.text("toolCallId") ?: return null,
            toolName = obj.text("toolName") ?: return null,
            args = obj.string("args") ?: return null,
            result = obj.string("result"),
            isError = obj.bool("isError") == true,
        )
    }

    fun callPayload(pluginId: String, method: PluginCallMethod, args: List<JsonElement>): JsonObject =
        buildJsonObject {
            put("pluginId", pluginId)
            put("method", method.wire)
            put("args", JsonArray(args))
        }

    /** `plugin.call` response: whatever the plugin's `ctx` method returned. */
    fun readCallResult(value: JsonElement?): JsonElement = (value as? JsonObject)?.get("result") ?: kotlinx.serialization.json.JsonNull

    private fun JsonObject.string(key: String): String? = (this[key] as? JsonPrimitive)?.takeIf { it.isString }?.content

    private fun JsonObject.text(key: String): String? = string(key)?.takeIf(String::isNotEmpty)

    private fun JsonObject.double(key: String): Double? = (this[key] as? JsonPrimitive)?.takeUnless { it.isString }?.doubleOrNull

    private fun JsonObject.bool(key: String): Boolean? = (this[key] as? JsonPrimitive)?.takeUnless { it.isString }?.booleanOrNull
}

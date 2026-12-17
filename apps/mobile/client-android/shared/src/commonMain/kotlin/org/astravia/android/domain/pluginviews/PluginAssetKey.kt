package org.astravia.android.domain.pluginviews

/** The origin the view host page and the plugin files are served from; the phone answers it itself. */
const val PLUGIN_VIEW_ORIGIN = "https://astravia-view.local"

/**
 * What a request path of the view origin names (ADR-0173): a file of the host page build,
 * `/host/<hostVersion>/<path>`, or of one plugin revision, `/plugins/<id>/<revision>/<path>`.
 * [path] is relative, with no `..` or empty parts, so it can never leave its revision's folder.
 */
sealed interface PluginAssetKey {
    val path: String

    data class Host(val version: String, override val path: String) : PluginAssetKey

    data class Plugin(val pluginId: String, val revision: String, override val path: String) : PluginAssetKey

    /** No part can name another folder, so the file is inside its revision's folder; [parse] only returns such keys. */
    val isSafe: Boolean
        get() = names().all(::safeName)

    /** The MIME type a page expects for the file: module scripts are refused unless served as JavaScript. */
    val mimeType: String
        get() = PluginMimeTypes.forPath(path)

    companion object {
        fun hostIndexUrl(hostVersion: String): String = "$PLUGIN_VIEW_ORIGIN/host/${encodeSegment(hostVersion)}/index.html"

        /**
         * `encodedPath` is the URL's path as sent, so a `%2F` inside one part stays a part
         * of that name instead of splitting it. Null for anything that is not one of the two layouts.
         */
        fun parse(encodedPath: String): PluginAssetKey? {
            if (!encodedPath.startsWith("/")) return null
            val parts = encodedPath.removePrefix("/").split('/').map { decodeSegment(it) ?: return null }
            // An escaped slash stays part of one name, which can then never be a folder.
            if (parts.any { part -> part.any { it == '/' || it == '\\' || it == '\u0000' } }) return null
            return when (parts.firstOrNull()) {
                "host" -> parts.getOrNull(1)?.let { version -> build(parts.drop(2)) { Host(version, it) } }
                "plugins" -> {
                    val id = parts.getOrNull(1)
                    val revision = parts.getOrNull(2)
                    if (id == null || revision == null) null else build(parts.drop(3)) { Plugin(id, revision, it) }
                }
                else -> null
            }?.takeIf { it.isSafe }
        }

        /** A folder-style path such as `/host/<v>/` means its `index.html`. */
        private fun build(rest: List<String>, make: (String) -> PluginAssetKey): PluginAssetKey {
            val parts =
                when {
                    rest.isEmpty() -> listOf("index.html")
                    rest.last().isEmpty() -> rest.dropLast(1) + "index.html"
                    else -> rest
                }
            return make(parts.joinToString("/"))
        }

        private fun encodeSegment(value: String): String =
            buildString {
                for (byte in value.encodeToByteArray()) {
                    val c = byte.toInt() and 0xff
                    val plain = c < 0x80 && (c.toChar().isLetterOrDigit() || c.toChar() in "-._~")
                    if (plain) append(c.toChar()) else append('%').append(HEX[c shr 4]).append(HEX[c and 15])
                }
            }

        /** Percent decoding as URLs have it, where `+` stays a plus; null for a broken escape. */
        private fun decodeSegment(segment: String): String? {
            if ('%' !in segment) return segment
            val raw = segment.encodeToByteArray()
            val out = ArrayList<Byte>(raw.size)
            var i = 0
            while (i < raw.size) {
                if (raw[i] == '%'.code.toByte()) {
                    val hi = raw.getOrNull(i + 1)?.toInt()?.toChar()?.digitToIntOrNull(16) ?: return null
                    val lo = raw.getOrNull(i + 2)?.toInt()?.toChar()?.digitToIntOrNull(16) ?: return null
                    out += (hi * 16 + lo).toByte()
                    i += 3
                } else {
                    out += raw[i]
                    i += 1
                }
            }
            return out.toByteArray().decodeToString()
        }

        private const val HEX = "0123456789ABCDEF"
    }
}

private fun PluginAssetKey.names(): List<String> =
    when (this) {
        is PluginAssetKey.Host -> listOf(version) + path.split('/')
        is PluginAssetKey.Plugin -> listOf(pluginId, revision) + path.split('/')
    }

/** Nothing that could name another folder, or is not a name at all. */
private fun safeName(name: String): Boolean =
    name.isNotEmpty() && name != "." && name != ".." && name.none { it == '/' || it == '\\' || it == '\u0000' }

object PluginMimeTypes {
    fun forPath(path: String): String {
        val extension = path.substringAfterLast('/').substringAfterLast('.', "").lowercase()
        return TYPES[extension] ?: "application/octet-stream"
    }

    private val TYPES =
        mapOf(
            "html" to "text/html",
            "htm" to "text/html",
            "js" to "text/javascript",
            "mjs" to "text/javascript",
            "cjs" to "text/javascript",
            "css" to "text/css",
            "json" to "application/json",
            "map" to "application/json",
            "wasm" to "application/wasm",
            "svg" to "image/svg+xml",
            "png" to "image/png",
            "jpg" to "image/jpeg",
            "jpeg" to "image/jpeg",
            "gif" to "image/gif",
            "webp" to "image/webp",
            "avif" to "image/avif",
            "ico" to "image/x-icon",
            "woff" to "font/woff",
            "woff2" to "font/woff2",
            "ttf" to "font/ttf",
            "otf" to "font/otf",
            "txt" to "text/plain",
            "md" to "text/markdown",
            "xml" to "application/xml",
            "mp3" to "audio/mpeg",
            "mp4" to "video/mp4",
            "webm" to "video/webm",
        )
}

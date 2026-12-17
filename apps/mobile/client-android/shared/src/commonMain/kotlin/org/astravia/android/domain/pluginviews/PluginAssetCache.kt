package org.astravia.android.domain.pluginviews

import java.io.File
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import java.util.concurrent.ConcurrentHashMap
import kotlin.random.Random
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.withContext

/** Where a file of the host page or a plugin comes from when the phone does not have it yet. */
fun interface PluginAssetSource {
    /**
     * The chunk of `key` starting at [offset], of at most [length] bytes when given, else the
     * desktop's own size. Throws [PluginAssetException].
     */
    suspend fun read(key: PluginAssetKey, offset: Long, length: Int?): PluginAssetChunk
}

class PluginAssetException(val kind: Kind, message: String? = null, cause: Throwable? = null) : Exception(message, cause) {
    enum class Kind {
        /** The desktop's revision moved on (`file_changed`): the views must be asked for again. */
        Stale,
        NotFound,
        Failed,
    }
}

/** A file on the phone's disk and the type to serve it as. */
class CachedAsset(val file: File, val mimeType: String)

/**
 * The files of the desktop's view host page and of its plugins, kept on disk by revision
 * (ADR-0173): `host/<hostVersion>/…` and `plugins/<id>/<revision>/…`. A file that is not on disk
 * is fetched whole through [source], written aside and moved into place, so a reader never sees
 * half a file. Several requests for one file share one fetch, which runs in the cache's own
 * scope and so survives a request that gives up.
 */
class PluginAssetCache(
    root: File,
    private val source: PluginAssetSource,
    private val dispatcher: CoroutineDispatcher = Dispatchers.Default,
    /** The desktop answered `file_changed`: its views changed under the phone. */
    private val onStale: () -> Unit = {},
    private val log: (String) -> Unit = {},
    /** Bytes the next chunk may carry on the channel in use now, null for the desktop's own size; asked before every chunk. */
    private val chunkBytes: () -> Int? = { null },
    private val maxFileBytes: Long = MAX_FILE_BYTES,
) {
    private val root: File = root.absoluteFile
    private val scope = CoroutineScope(SupervisorJob() + dispatcher)
    private val inflight = ConcurrentHashMap<PluginAssetKey, Deferred<CachedAsset?>>()

    /** The file, from disk or fetched; null when it does not exist or cannot be fetched now. */
    suspend fun get(key: PluginAssetKey): CachedAsset? {
        val target = fileFor(key) ?: return null
        existing(key, target)?.let { return it }
        val fetch =
            inflight.computeIfAbsent(key) {
                scope.async(start = CoroutineStart.LAZY) { existing(key, target) ?: fetch(key, target) }
                    .also { job -> job.invokeOnCompletion { inflight.remove(key, job) } }
            }
        fetch.start()
        return fetch.await()
    }

    /**
     * Drops every host build and plugin revision the desktop no longer lists, and any file
     * a crash left half written. `plugins` pairs a plugin id with its current revision.
     */
    suspend fun retain(hostVersion: String, plugins: Set<Pair<String, String>>) =
        withContext(dispatcher) {
            val host = File(root, HOST)
            host.listFiles()?.filter { it.name != hostVersion }?.forEach { it.deleteRecursively() }
            val pluginRoot = File(root, PLUGINS)
            for (plugin in pluginRoot.listFiles().orEmpty()) {
                for (revision in plugin.listFiles().orEmpty()) {
                    if (plugin.name to revision.name !in plugins) revision.deleteRecursively()
                }
                if (plugin.list().isNullOrEmpty()) plugin.delete()
            }
            root.walkTopDown().filter { it.isFile && it.name.endsWith(PART) }.forEach { it.delete() }
        }

    /** Forgets everything, as when the phone is paired with another computer. */
    suspend fun clear() = withContext(dispatcher) { root.deleteRecursively() }

    private fun existing(key: PluginAssetKey, target: File): CachedAsset? =
        if (target.isFile) CachedAsset(target, key.mimeType) else null

    private suspend fun fetch(key: PluginAssetKey, target: File): CachedAsset? {
        val temp = File(target.parentFile, "${target.name}.${Random.nextLong().toULong().toString(36)}$PART")
        return try {
            target.parentFile.mkdirs()
            var offset = 0L
            var total = -1L
            temp.outputStream().use { out ->
                while (true) {
                    val chunk = source.read(key, offset, chunkBytes())
                    if (chunk.offset != offset) throw PluginAssetException(PluginAssetException.Kind.Failed, "chunk out of order")
                    // A file that changes size between chunks was replaced under the read.
                    if (total >= 0 && chunk.size != total) throw PluginAssetException(PluginAssetException.Kind.Stale, "file changed")
                    total = chunk.size
                    if (total > maxFileBytes) throw PluginAssetException(PluginAssetException.Kind.Failed, "file too large")
                    if (chunk.data.isEmpty() && offset < total) throw PluginAssetException(PluginAssetException.Kind.Failed, "empty chunk")
                    out.write(chunk.data)
                    offset += chunk.data.size
                    if (offset > total) throw PluginAssetException(PluginAssetException.Kind.Failed, "chunk past the end")
                    if (offset == total) break
                }
            }
            Files.move(temp.toPath(), target.toPath(), StandardCopyOption.REPLACE_EXISTING)
            CachedAsset(target, key.mimeType)
        } catch (error: CancellationException) {
            throw error
        } catch (error: PluginAssetException) {
            log("plugin asset ${error.kind}: ${key.path}")
            if (error.kind == PluginAssetException.Kind.Stale) onStale()
            null
        } catch (error: Exception) {
            log("plugin asset failed: ${key.path}: ${error.message}")
            null
        } finally {
            temp.delete()
        }
    }

    /** The cache path of `key`, which can never be outside the cache folder. */
    private fun fileFor(key: PluginAssetKey): File? {
        if (!key.isSafe) return null
        val file =
            when (key) {
                is PluginAssetKey.Host -> File(File(File(root, HOST), key.version), key.path)
                is PluginAssetKey.Plugin -> File(File(File(File(root, PLUGINS), key.pluginId), key.revision), key.path)
            }
        return file.takeIf { it.toPath().normalize().startsWith(root.toPath()) }
    }

    companion object {
        private const val HOST = "host"
        private const val PLUGINS = "plugins"
        private const val PART = ".part"

        /** Larger than any plugin bundle; stops a corrupt size from filling the disk. */
        const val MAX_FILE_BYTES = 64L * 1024 * 1024
    }
}

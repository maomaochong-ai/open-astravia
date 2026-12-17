package org.astravia.android.domain.pluginviews

import java.io.File
import java.nio.file.Files
import kotlin.test.AfterTest
import kotlin.test.Test
import kotlin.test.assertContentEquals
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.delay
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runTest

class PluginAssetCacheTest {
    private val dir: File = Files.createTempDirectory("plugin-assets").toFile()

    @AfterTest
    fun cleanUp() {
        dir.deleteRecursively()
    }

    /** A desktop with files in memory that serves them `chunkSize` bytes at a time. */
    private class DesktopFiles(val chunkSize: Int = 4) : PluginAssetSource {
        val files = mutableMapOf<PluginAssetKey, ByteArray>()
        val reads = mutableListOf<Pair<PluginAssetKey, Long>>()
        val lengths = mutableListOf<Int?>()
        var error: PluginAssetException? = null
        var delayMs = 0L

        override suspend fun read(key: PluginAssetKey, offset: Long, length: Int?): PluginAssetChunk {
            reads += key to offset
            lengths += length
            if (delayMs > 0) delay(delayMs)
            error?.let { throw it }
            val data = files[key] ?: throw PluginAssetException(PluginAssetException.Kind.NotFound, "no such file")
            val end = minOf(data.size.toLong(), offset + chunkSize).toInt()
            return PluginAssetChunk(data.copyOfRange(offset.toInt(), end), offset, data.size.toLong(), "application/octet-stream")
        }
    }

    private fun TestScope.cache(files: PluginAssetSource, onStale: () -> Unit = {}, chunkBytes: () -> Int? = { null }) =
        PluginAssetCache(dir, files, StandardTestDispatcher(testScheduler), onStale, chunkBytes = chunkBytes)

    private val app = PluginAssetKey.Host("h1", "assets/app.js")
    private val manifest = PluginAssetKey.Plugin("p", "1.0.0", "dist/mf-manifest.json")

    @Test
    fun fetchesAllChunksOnceAndServesLaterRequestsFromDisk() =
        runTest {
            val desktop = DesktopFiles().also { it.files[app] = "console.log('hello')".encodeToByteArray() }
            val cache = cache(desktop)

            val first = cache.get(app)
            assertNotNull(first)
            assertEquals("console.log('hello')", first.file.readText())
            assertEquals("text/javascript", first.mimeType)
            assertEquals(listOf(0L, 4L, 8L, 12L, 16L), desktop.reads.map { it.second }, "every chunk, in order")

            val again = cache.get(app)
            assertEquals(first.file, again?.file)
            assertEquals(5, desktop.reads.size, "nothing is fetched twice")
        }

    @Test
    fun asksForSmallChunksWhileTheChannelNeedsThemAndTheDesktopsOwnOtherwise() =
        runTest {
            val desktop = DesktopFiles(chunkSize = 4).also { it.files[app] = ByteArray(12) }
            val limits = ArrayDeque(listOf<Int?>(128 * 1024, null, null))
            val cache = cache(desktop, chunkBytes = { limits.removeFirst() })
            assertNotNull(cache.get(app))
            assertEquals(listOf(128 * 1024, null, null), desktop.lengths, "asked again before every chunk, as the channel can change mid-file")
        }

    @Test
    fun aRestartedAppFindsTheFilesItAlreadyHas() =
        runTest {
            val desktop = DesktopFiles().also { it.files[manifest] = """{"id":"p"}""".encodeToByteArray() }
            assertNotNull(cache(desktop).get(manifest))
            val after = DesktopFiles()
            val cached = cache(after).get(manifest)
            assertEquals("""{"id":"p"}""", cached?.file?.readText())
            assertEquals(emptyList(), after.reads)
            assertEquals("application/json", cached?.mimeType)
        }

    @Test
    fun concurrentRequestsForOneFileShareOneFetch() =
        runTest {
            val desktop = DesktopFiles(chunkSize = 100).also { it.files[app] = ByteArray(250) { it.toByte() }; it.delayMs = 50 }
            val cache = cache(desktop)
            val results = (1..5).map { async { cache.get(app) } }.awaitAll()
            assertTrue(results.all { it?.file?.length() == 250L })
            assertEquals(3, desktop.reads.size, "250 bytes in 100-byte chunks, fetched by one request among the five")
        }

    @Test
    fun anEmptyFileIsAFile() =
        runTest {
            val desktop = DesktopFiles().also { it.files[app] = ByteArray(0) }
            assertEquals(0L, cache(desktop).get(app)?.file?.length())
        }

    @Test
    fun aMissingFileIsNullAndLeavesNothingBehind() =
        runTest {
            val desktop = DesktopFiles()
            val cache = cache(desktop)
            assertNull(cache.get(app))
            assertEquals(emptyList(), dir.walkTopDown().filter { it.isFile }.toList())
        }

    @Test
    fun aFetchThatFailsHalfwayLeavesNoHalfFile() =
        runTest {
            val desktop =
                object : PluginAssetSource {
                    override suspend fun read(key: PluginAssetKey, offset: Long, length: Int?): PluginAssetChunk {
                        if (offset > 0) throw PluginAssetException(PluginAssetException.Kind.Failed, "link dropped")
                        return PluginAssetChunk(ByteArray(4), 0, 10, "")
                    }
                }
            val cache = cache(desktop)
            assertNull(cache.get(app))
            assertEquals(emptyList(), dir.walkTopDown().filter { it.isFile }.toList(), "neither the file nor its temporary copy")
            assertFalse(File(dir, "host/h1/assets/app.js").exists())
        }

    @Test
    fun aStaleRevisionAsksForTheViewsAgain() =
        runTest {
            val desktop = DesktopFiles().also { it.error = PluginAssetException(PluginAssetException.Kind.Stale, "file_changed") }
            var stale = 0
            val cache = cache(desktop, onStale = { stale += 1 })
            assertNull(cache.get(manifest))
            assertEquals(1, stale)
        }

    @Test
    fun aFileThatChangesSizeBetweenChunksIsStale() =
        runTest {
            var calls = 0
            val desktop =
                PluginAssetSource { _, offset, _ ->
                    calls += 1
                    PluginAssetChunk(ByteArray(4), offset, if (calls == 1) 8 else 12, "")
                }
            var stale = 0
            assertNull(cache(desktop, onStale = { stale += 1 }).get(app))
            assertEquals(1, stale)
        }

    @Test
    fun refusesWhatCouldNotBeTheFileAskedFor() =
        runTest {
            val desktop =
                PluginAssetSource { _, offset, _ ->
                    when (offset) {
                        0L -> PluginAssetChunk(ByteArray(4), 0, 8, "")
                        else -> PluginAssetChunk(ByteArray(0), 4, 8, "")
                    }
                }
            assertNull(cache(desktop).get(app), "an empty chunk before the end would never finish")
            val outOfOrder = PluginAssetSource { _, _, _ -> PluginAssetChunk(ByteArray(4), 99, 8, "") }
            assertNull(cache(outOfOrder).get(app))
            val tooBig = PluginAssetSource { _, _, _ -> PluginAssetChunk(ByteArray(4), 0, PluginAssetCache.MAX_FILE_BYTES + 1, "") }
            assertNull(cache(tooBig).get(app))
        }

    @Test
    fun neverWritesOutsideItsFolder() =
        runTest {
            val desktop = DesktopFiles().also { it.files[PluginAssetKey.Host("h", "a/b.js")] = ByteArray(1) }
            val cache = cache(desktop)
            // A key that could only come from a path that was not checked.
            assertNull(cache.get(PluginAssetKey.Host("h", "../../escape.js")))
            assertNull(cache.get(PluginAssetKey.Plugin("..", "x", "y.js")))
            assertEquals(emptyList(), desktop.reads, "not even asked for")
            assertFalse(File(dir.parentFile, "escape.js").exists())
        }

    @Test
    fun dropsRevisionsTheDesktopNoLongerLists() =
        runTest {
            val oldHost = PluginAssetKey.Host("h0", "index.html")
            val newHost = PluginAssetKey.Host("h1", "index.html")
            val oldPlugin = PluginAssetKey.Plugin("p", "0.9.0", "a.js")
            val newPlugin = PluginAssetKey.Plugin("p", "1.0.0", "a.js")
            val removedPlugin = PluginAssetKey.Plugin("gone", "1.0.0", "a.js")
            val desktop = DesktopFiles().also { files -> listOf(oldHost, newHost, oldPlugin, newPlugin, removedPlugin).forEach { files.files[it] = ByteArray(2) } }
            val cache = cache(desktop)
            listOf(oldHost, newHost, oldPlugin, newPlugin, removedPlugin).forEach { assertNotNull(cache.get(it)) }
            File(dir, "plugins/p/1.0.0/leftover.js.abc.part").writeText("half")

            cache.retain("h1", setOf("p" to "1.0.0"))

            assertEquals(
                listOf("host/h1/index.html", "plugins/p/1.0.0/a.js"),
                dir.walkTopDown().filter { it.isFile }.map { it.relativeTo(dir).path }.sorted().toList(),
            )
            assertFalse(File(dir, "plugins/gone").exists(), "a plugin's emptied folder goes too")
        }

    @Test
    fun clearForgetsEverything() =
        runTest {
            val desktop = DesktopFiles().also { it.files[app] = ByteArray(2) }
            val cache = cache(desktop)
            assertNotNull(cache.get(app))
            cache.clear()
            assertFalse(dir.exists())
            assertNotNull(cache.get(app), "and it fetches again when asked")
            assertContentEquals(ByteArray(2), File(dir, "host/h1/assets/app.js").readBytes())
        }
}

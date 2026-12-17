package org.astravia.android.domain.pluginviews

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

class PluginAssetKeyTest {
    @Test
    fun readsAHostFileAndAPluginFile() {
        assertEquals(PluginAssetKey.Host("abc123", "assets/app.js"), PluginAssetKey.parse("/host/abc123/assets/app.js"))
        assertEquals(
            PluginAssetKey.Plugin("astravia-generative-ui", "1.2.0", "dist/mf-manifest.json"),
            PluginAssetKey.parse("/plugins/astravia-generative-ui/1.2.0/dist/mf-manifest.json"),
        )
    }

    @Test
    fun aFolderPathMeansItsIndexPage() {
        assertEquals(PluginAssetKey.Host("v1", "index.html"), PluginAssetKey.parse("/host/v1/"))
        assertEquals(PluginAssetKey.Host("v1", "index.html"), PluginAssetKey.parse("/host/v1"))
        assertEquals(PluginAssetKey.Host("v1", "docs/index.html"), PluginAssetKey.parse("/host/v1/docs/"))
    }

    @Test
    fun decodesPercentEscapesPerPartWithoutTurningPlusIntoSpace() {
        assertEquals(PluginAssetKey.Plugin("p", "1.0.0+dev 7", "a b/c.js"), PluginAssetKey.parse("/plugins/p/1.0.0+dev%207/a%20b/c.js"))
        assertEquals(PluginAssetKey.Host("v", "文件.js"), PluginAssetKey.parse("/host/v/%E6%96%87%E4%BB%B6.js"))
    }

    @Test
    fun refusesAnythingThatCouldLeaveItsFolder() {
        assertNull(PluginAssetKey.parse("/host/v1/../secret"))
        assertNull(PluginAssetKey.parse("/host/v1/a/./b.js"))
        assertNull(PluginAssetKey.parse("/plugins/p/1.0/%2e%2e/%2e%2e/x"))
        assertNull(PluginAssetKey.parse("/plugins/p/1.0/a%2Fb.js"), "an escaped slash is not a folder separator")
        assertNull(PluginAssetKey.parse("/plugins/p/1.0/a%5Cb.js"))
        assertNull(PluginAssetKey.parse("/host/v1//x.js"))
        assertNull(PluginAssetKey.parse("/host/../x"))
        assertNull(PluginAssetKey.parse("/plugins/p/../x.js"))
        assertNull(PluginAssetKey.parse("/host/v1/a%00b"))
    }

    @Test
    fun refusesPathsOutsideTheTwoLayouts() {
        assertNull(PluginAssetKey.parse(""))
        assertNull(PluginAssetKey.parse("/"))
        assertNull(PluginAssetKey.parse("/favicon.ico"))
        assertNull(PluginAssetKey.parse("/host"))
        assertNull(PluginAssetKey.parse("/plugins/p"))
        assertNull(PluginAssetKey.parse("/host/v1/%zz"))
        assertNull(PluginAssetKey.parse("host/v1/index.html"))
    }

    @Test
    fun theHostPageUrlEscapesItsVersionAndReadsBack() {
        assertEquals("https://astravia-view.local/host/abc/index.html", PluginAssetKey.hostIndexUrl("abc"))
        val url = PluginAssetKey.hostIndexUrl("a b+1")
        assertEquals("https://astravia-view.local/host/a%20b%2B1/index.html", url)
        assertEquals(PluginAssetKey.Host("a b+1", "index.html"), PluginAssetKey.parse(url.removePrefix(PLUGIN_VIEW_ORIGIN)))
    }

    @Test
    fun servesScriptsAsJavaScriptSoModulesLoad() {
        assertEquals("text/javascript", PluginAssetKey.Host("v", "assets/app.mjs").mimeType)
        assertEquals("text/javascript", PluginAssetKey.Plugin("p", "1", "dist/remoteEntry.js").mimeType)
        assertEquals("application/json", PluginAssetKey.Plugin("p", "1", "dist/mf-manifest.json").mimeType)
        assertEquals("text/css", PluginAssetKey.Host("v", "a/b.CSS").mimeType)
        assertEquals("font/woff2", PluginAssetKey.Host("v", "f.woff2").mimeType)
        assertEquals("application/octet-stream", PluginAssetKey.Host("v", "LICENSE").mimeType)
    }
}

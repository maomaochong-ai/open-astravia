package org.astravia.android.ui.work

import android.annotation.SuppressLint
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Color
import android.view.View
import android.webkit.JavascriptInterface
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.viewinterop.AndroidView
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import java.io.ByteArrayInputStream
import java.io.FileInputStream
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.runBlocking
import org.astravia.android.domain.pluginviews.NativeToPage
import org.astravia.android.domain.pluginviews.PLUGIN_VIEW_ORIGIN
import org.astravia.android.domain.pluginviews.PluginAssetKey
import org.astravia.android.domain.pluginviews.PluginToolCall
import org.astravia.android.domain.pluginviews.PluginView
import org.astravia.android.domain.pluginviews.PluginViewBridge
import org.astravia.android.domain.pluginviews.PluginViewMessages
import org.astravia.android.domain.pluginviews.PluginViewSource

@Composable
actual fun PluginViewWebView(
    source: PluginViewSource,
    hostVersion: String,
    view: PluginView,
    toolCall: PluginToolCall,
    onSize: (Float) -> Unit,
    onFailed: (String) -> Unit,
    modifier: Modifier,
) {
    // What the page is told besides the call: the app's own light or dark, and the phone's language.
    val dark = MaterialTheme.colorScheme.background.luminance() < 0.5f
    val locale = if (LocalConfiguration.current.locales.get(0)?.language == "zh") "zh" else "en"
    val render = NativeToPage.Render(view.plugin, toolCall, locale, dark)
    val scope = rememberCoroutineScope()
    val latestSize = rememberUpdatedState(onSize)
    val latestFailed = rememberUpdatedState(onFailed)
    AndroidView(
        modifier = modifier,
        factory = { context ->
            PluginPage(
                context = context,
                source = source,
                hostVersion = hostVersion,
                pluginId = view.plugin.id,
                scope = scope,
                onSize = { latestSize.value(it.toFloat()) },
                onFailed = { latestFailed.value(it) },
            ).also { it.webView.tag = it }.webView
        },
        update = { (it.tag as PluginPage).bridge.render(render) },
        onRelease = { (it.tag as PluginPage).destroy() },
    )
}

/**
 * One WebView running the desktop's view host page (ADR-0173). Everything under
 * [PLUGIN_VIEW_ORIGIN] is answered from the phone's own cache of the desktop's files, and the page
 * talks to the app through one message channel named `AstraviaHostAndroid`. The page and the plugin
 * in it get nothing else of the phone: no file access, no other bridge.
 */
@SuppressLint("SetJavaScriptEnabled")
private class PluginPage(
    context: Context,
    private val source: PluginViewSource,
    hostVersion: String,
    pluginId: String,
    scope: CoroutineScope,
    onSize: (Double) -> Unit,
    private val onFailed: (String) -> Unit,
) {
    val webView = WebView(context)
    private var destroyed = false

    /**
     * Where the channel can tell the page's own messages from those of a frame inside it, a
     * message is taken from the page only. Without that (an old WebView), every frame of the
     * page, including the sandboxed HTML a plugin shows, could post as it, so such a page may
     * draw but cannot act.
     */
    private val framesTold = WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)

    val bridge =
        PluginViewBridge(
            pluginId = pluginId,
            source = source,
            scope = scope,
            post = { message -> if (!destroyed) webView.evaluateJavascript(PluginViewMessages.receiveScript(message), null) },
            onSize = onSize,
            onFailed = { fail(it) },
            trusted = framesTold,
        )

    init {
        with(webView) {
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.allowFileAccess = false
            settings.allowContentAccess = false
            settings.setSupportZoom(false)
            settings.setSupportMultipleWindows(false)
            settings.javaScriptCanOpenWindowsAutomatically = false
            setBackgroundColor(Color.TRANSPARENT)
            overScrollMode = View.OVER_SCROLL_NEVER
            isVerticalScrollBarEnabled = false
            isHorizontalScrollBarEnabled = false
            webViewClient = Client()
            // Before the page loads: the channel is put into the pages loaded after it.
            if (framesTold) {
                WebViewCompat.addWebMessageListener(this, CHANNEL, setOf(PLUGIN_VIEW_ORIGIN)) { _, message, _, isMainFrame, _ ->
                    if (isMainFrame) message.data?.let(bridge::onPageMessage)
                }
            } else {
                addJavascriptInterface(Channel(), CHANNEL)
            }
            loadUrl(PluginAssetKey.hostIndexUrl(hostVersion))
        }
    }

    fun destroy() {
        destroyed = true
        webView.stopLoading()
        webView.destroy()
    }

    private fun fail(message: String) {
        if (!destroyed) onFailed(message)
    }

    /** The channel where the WebView cannot tell frames apart; it is called on a thread of its own. */
    private inner class Channel {
        @JavascriptInterface
        fun postMessage(message: String) {
            webView.post { if (!destroyed) bridge.onPageMessage(message) }
        }
    }

    private inner class Client : WebViewClient() {
        override fun onPageStarted(view: WebView, url: String?, favicon: Bitmap?) {
            bridge.reset()
        }

        /** Answers the view origin from the cache; anything else the page asks for goes to the network as usual. */
        override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
            val url = request.url
            if (!url.scheme.equals("https", ignoreCase = true) || !url.host.equals(VIEW_HOST, ignoreCase = true)) return null
            if (request.method != "GET") return response(405, "Method Not Allowed")
            val key = PluginAssetKey.parse(url.encodedPath.orEmpty()) ?: return response(404, "Not Found")
            // On a thread of the WebView's own, which may wait for the desktop to hand the file over.
            val asset = runBlocking { source.assets.get(key) } ?: return response(404, "Not Found")
            val stream = runCatching { FileInputStream(asset.file) }.getOrNull() ?: return response(404, "Not Found")
            return WebResourceResponse(asset.mimeType, charsetOf(asset.mimeType), 200, "OK", emptyMap(), stream)
        }

        /** The page never navigates away: a tapped web or mail link opens in its own app, nothing else loads. */
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
            if (!request.isForMainFrame) return false
            if (!request.hasGesture()) return true
            val url = request.url
            if (url.scheme?.lowercase() in setOf("http", "https", "mailto") && !url.host.equals(VIEW_HOST, ignoreCase = true)) {
                try {
                    view.context.startActivity(Intent(Intent.ACTION_VIEW, url))
                } catch (_: ActivityNotFoundException) {
                    // Nothing on the phone handles it; the tap does nothing.
                }
            }
            return true
        }

        override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
            if (request.isForMainFrame) fail("load error ${error.errorCode}")
        }

        override fun onReceivedHttpError(view: WebView, request: WebResourceRequest, errorResponse: WebResourceResponse) {
            if (request.isForMainFrame) fail("load error ${errorResponse.statusCode}")
        }

        /** The renderer died (out of memory): the card falls back instead of taking the app with it. */
        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
            fail("renderer gone")
            return true
        }
    }

    private fun response(status: Int, reason: String) =
        WebResourceResponse("text/plain", "utf-8", status, reason, emptyMap(), ByteArrayInputStream(ByteArray(0)))

    private fun charsetOf(mimeType: String): String? =
        if (mimeType.startsWith("text/") || mimeType == "application/json" || mimeType == "image/svg+xml") "utf-8" else null

    private companion object {
        const val CHANNEL = "AstraviaHostAndroid"
        const val VIEW_HOST = "astravia-view.local"
    }
}

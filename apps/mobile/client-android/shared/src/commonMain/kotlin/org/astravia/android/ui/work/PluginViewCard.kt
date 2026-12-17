package org.astravia.android.ui.work

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import org.jetbrains.compose.resources.stringResource
import org.astravia.android.domain.pluginviews.PluginToolCall
import org.astravia.android.domain.pluginviews.PluginToolCalls
import org.astravia.android.domain.pluginviews.PluginView
import org.astravia.android.domain.pluginviews.PluginViewSource
import org.astravia.android.domain.pluginviews.PluginViews
import org.astravia.android.domain.remote.ToolCard
import org.astravia.android.resources.Res
import org.astravia.android.resources.plugin_view_generating
import org.astravia.android.resources.plugin_view_loading
import org.astravia.android.resources.plugin_view_unavailable
import org.astravia.android.ui.theme.astraviaExtra

/**
 * What one chat remembers about its plugin views, so that a card the list scrolled away and
 * built again does not jump in height or try a page that already failed once. A failure
 * belongs to the build of the host page and plugin that failed: a new build gets its own try.
 */
class PluginViewMemory {
    private val heights = mutableStateMapOf<String, Float>()
    private val failures = mutableStateMapOf<String, Failure>()

    private data class Failure(val message: String, val build: String)

    fun height(toolCallId: String): Float? = heights[toolCallId]

    fun setHeight(toolCallId: String, height: Float) {
        heights[toolCallId] = height
    }

    /** Why the call's page failed in [build] (host version and plugin revision), or null when it has not. */
    fun failure(toolCallId: String, build: String): String? = failures[toolCallId]?.takeIf { it.build == build }?.message

    fun fail(toolCallId: String, build: String, message: String) {
        failures[toolCallId] = Failure(message, build)
    }

    /** Forgets the call's failure so its page is tried again (the card's retry action). */
    fun clearFailure(toolCallId: String) {
        failures.remove(toolCallId)
    }

    companion object {
        fun build(hostVersion: String, revision: String): String = "$hostVersion/$revision"
    }
}

/** The plugin views a chat may draw, with where their files and answers come from (ADR-0173). */
class PluginViewContext(
    val views: PluginViews,
    val source: PluginViewSource,
    val memory: PluginViewMemory,
) {
    fun viewFor(toolName: String): PluginView? = views.viewFor(toolName)
}

/**
 * A tool call that a plugin draws itself, as the desktop does: a placeholder while the call is
 * being written, then the plugin's component in a WebView. When the page cannot be shown the
 * card says so and keeps the arguments and result one tap away, like any tool card.
 */
@Composable
fun PluginViewCard(tool: ToolCard, view: PluginView, context: PluginViewContext) {
    val build = PluginViewMemory.build(context.views.hostVersion, view.plugin.revision)
    val failure = context.memory.failure(tool.toolCallId, build)
    // Bumped by the retry of a failed card, so the call is fetched again.
    var attempt by remember(tool.toolCallId) { mutableIntStateOf(0) }
    if (PluginToolCalls.isPending(tool)) {
        PluginViewPlaceholder(stringResource(Res.string.plugin_view_generating))
        return
    }
    if (failure != null) {
        ToolCardView(
            tool,
            note = stringResource(Res.string.plugin_view_unavailable),
            onRetry = {
                context.memory.clearFailure(tool.toolCallId)
                attempt++
            },
        )
        return
    }
    // The full call: events and history carry only a preview of the arguments.
    val loaded by produceState<LoadedCall>(LoadedCall.Loading, tool.toolCallId, tool.status, context.source, attempt) {
        if (value == LoadedCall.Unavailable) value = LoadedCall.Loading
        value =
            try {
                LoadedCall.Ready(PluginToolCalls.load(context.source, tool))
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                LoadedCall.Unavailable
            }
    }
    when (val call = loaded) {
        LoadedCall.Loading -> PluginViewPlaceholder(stringResource(Res.string.plugin_view_loading))
        LoadedCall.Unavailable -> ToolCardView(tool, note = stringResource(Res.string.plugin_view_unavailable), onRetry = { attempt++ })
        is LoadedCall.Ready -> MountedPluginView(call.call, view, build, context)
    }
}

private sealed interface LoadedCall {
    data object Loading : LoadedCall

    data object Unavailable : LoadedCall

    data class Ready(val call: PluginToolCall) : LoadedCall
}

@Composable
private fun MountedPluginView(call: PluginToolCall, view: PluginView, build: String, context: PluginViewContext) {
    val memory = context.memory
    var height by remember(call.toolCallId) { mutableStateOf(memory.height(call.toolCallId)) }
    // Until the page reports a size the card keeps its last height, or a small one with a spinner.
    val shownHeight = height ?: PENDING_HEIGHT
    LaunchedEffect(call.toolCallId, height != null) {
        if (height == null) {
            delay(PAGE_TIMEOUT_MS)
            memory.fail(call.toolCallId, build, "timeout")
        }
    }
    Box(
        Modifier
            .fillMaxWidth()
            .padding(bottom = 8.dp)
            .clip(RoundedCornerShape(16.dp))
            .background(MaterialTheme.colorScheme.surface)
            .testTag("plugin.view.${call.toolCallId}"),
    ) {
        // A new build of the page or of the plugin starts a page of its own.
        key(context.views.hostVersion, view.plugin.revision) {
            PluginViewWebView(
                source = context.source,
                hostVersion = context.views.hostVersion,
                view = view,
                toolCall = call,
                onSize = { next ->
                    if (height == null || kotlin.math.abs((height ?: 0f) - next) >= 1f) {
                        height = next
                        memory.setHeight(call.toolCallId, next)
                    }
                },
                onFailed = { memory.fail(call.toolCallId, build, it) },
                modifier = Modifier.fillMaxWidth().height(shownHeight.dp),
            )
        }
        if (height == null) {
            CircularProgressIndicator(Modifier.align(Alignment.Center).size(18.dp), strokeWidth = 1.5.dp)
        }
    }
}

@Composable
private fun PluginViewPlaceholder(text: String) {
    Row(
        Modifier
            .fillMaxWidth()
            .padding(bottom = 8.dp)
            .clip(RoundedCornerShape(16.dp))
            .background(MaterialTheme.colorScheme.surface)
            .padding(horizontal = 14.dp, vertical = 14.dp)
            .testTag("plugin.view.placeholder"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        CircularProgressIndicator(Modifier.size(14.dp), strokeWidth = 1.5.dp)
        Text(text, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.astraviaExtra.secondaryText)
    }
}

private const val PENDING_HEIGHT = 72f

/** A page that has not reported a size by then is not coming: its files could not be fetched or it hung. */
private const val PAGE_TIMEOUT_MS = 60_000L

/** The platform's WebView running the desktop's view host page for one tool call (ADR-0173). */
@Composable
expect fun PluginViewWebView(
    source: PluginViewSource,
    hostVersion: String,
    view: PluginView,
    toolCall: PluginToolCall,
    onSize: (Float) -> Unit,
    onFailed: (String) -> Unit,
    modifier: Modifier,
)

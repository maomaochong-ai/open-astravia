package org.astravia.android.domain.pluginviews

import org.astravia.android.domain.remote.ToolCard
import org.astravia.android.domain.remote.ToolCardStatus

object PluginToolCalls {
    /** A call the model is still writing or the tool is still running has no view to show yet. */
    fun isPending(tool: ToolCard): Boolean = tool.status == ToolCardStatus.Generating || tool.status == ToolCardStatus.Running

    /**
     * The finished call as its plugin's component takes it. Events and history carry only a
     * preview of the arguments, and a view's arguments are the whole view, so the full call is
     * fetched. Throws when the desktop cannot be reached or no longer has the call.
     */
    suspend fun load(source: PluginViewSource, tool: ToolCard): PluginToolCall {
        val call = source.toolCall(tool.toolCallId)
        val failed = tool.status == ToolCardStatus.Failed || call.isError
        return PluginToolCall(
            toolCallId = tool.toolCallId,
            toolName = tool.toolName,
            args = call.args,
            status = if (failed) PluginToolStatus.Error else PluginToolStatus.Success,
            result = call.result,
            isError = if (failed) true else null,
        )
    }
}

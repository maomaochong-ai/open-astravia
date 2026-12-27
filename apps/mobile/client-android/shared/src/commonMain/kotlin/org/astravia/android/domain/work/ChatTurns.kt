package org.astravia.android.domain.work

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import org.astravia.android.domain.remote.AssistantTurn
import org.astravia.android.domain.remote.ToolCard
import org.astravia.android.domain.remote.ToolCardStatus
import org.astravia.android.domain.remote.TranscriptAttachment
import org.astravia.android.domain.remote.TranscriptItem

/** One step of an agent's work, shown as a row inside a folded work group. */
sealed interface WorkStep {
    val id: String

    data class Thinking(override val id: String, val text: String) : WorkStep

    data class Tool(val card: ToolCard) : WorkStep {
        override val id: String
            get() = card.toolCallId
    }

    val pending: Boolean
        get() = this is Tool && (card.status == ToolCardStatus.Running || card.status == ToolCardStatus.Generating)
}

/**
 * The stage a work group belongs to, as the agent named it through the desktop's `progress` tool (ADR-0047).
 * A stage that a plugin's view interrupts spans several groups, which share its `id`.
 * `label` is what the stage is doing, written when it starts; `summary` what it achieved,
 * written by the call that starts the next one.
 */
data class WorkStage(val id: String, val label: String, val summary: String? = null) {
    val title: String
        get() = summary ?: label
}

/**
 * A piece of a turn in display order: thinking and tools fold together until
 * the agent writes text, which closes the group (as the desktop's work stages do).
 */
sealed interface TurnSegment {
    val id: String

    data class Work(override val id: String, val steps: List<WorkStep>, val stage: WorkStage? = null) : TurnSegment

    /** A tool call a plugin draws with its own view (ADR-0173): a card of its own, not a step of a folded group. */
    data class View(val card: ToolCard) : TurnSegment {
        override val id: String
            get() = card.toolCallId
    }

    data class Text(override val id: String, val text: String) : TurnSegment

    /** `count` > 1 when the same failure repeated, e.g. over automatic retries. */
    data class Error(override val id: String, val message: String, val count: Int) : TurnSegment
}

/** Everything the agent did between two user messages, merged into one turn. */
data class AgentTurn(
    val id: String,
    val segments: List<TurnSegment>,
    val streaming: Boolean,
    val startedAt: Long?,
    /** The stage the next step joins. */
    internal val stage: WorkStage? = null,
    /**
     * Texts that answered: written by a finished reply that called no tool. Whatever follows one is
     * another run, e.g. the agent woken by a background task.
     */
    internal val answers: Set<String> = emptySet(),
) {
    /** The closing answer, for the copy button: the text after the last work group. */
    val conclusion: String
        get() {
            val texts = ArrayDeque<String>()
            for (segment in segments.asReversed()) {
                when (segment) {
                    is TurnSegment.Text -> texts.addFirst(segment.text)
                    is TurnSegment.Error -> continue
                    is TurnSegment.Work, is TurnSegment.View -> break
                }
            }
            return texts.joinToString("\n\n")
        }

    /** What the agent is doing right now, for the live group title. */
    val activity: WorkStep?
        get() {
            if (!streaming) return null
            val work = segments.lastOrNull() as? TurnSegment.Work ?: return null
            return work.steps.lastOrNull { it.pending } ?: work.steps.lastOrNull()
        }

    /**
     * The segments that led to an answer, folded away once it is there. Each run folds on its own,
     * so a reply woken again keeps its earlier answer; the run still going stays open.
     */
    val process: Set<String>
        get() {
            val hidden = mutableSetOf<String>()
            var run = mutableListOf<TurnSegment>()
            for (segment in segments) {
                run += segment
                if (segment.id in answers) {
                    hidden += TurnFold.process(run)
                    run = mutableListOf()
                }
            }
            if (!streaming) hidden += TurnFold.process(run)
            return hidden
        }
}

/** Where a finished run splits into process and answer, as the desktop's `getAssistantFoldData` does. */
internal object TurnFold {
    private val structured = Regex("""```|^\s{0,3}#{1,6}\s|^\s*[-*+]\s|^\s*\d+[.)]\s|\|.+\|""", RegexOption.MULTILINE)

    /** Ids of the segments to fold; empty when there is no answer to leave in their place. */
    fun process(run: List<TurnSegment>): Set<String> {
        val lastWork = run.indexOfLast { it is TurnSegment.Work }
        if (lastWork < 0) return emptySet()
        var start = lastWork + 1
        // A plugin's view is part of the answer, together with the words that introduce it.
        val view = run.indexOfFirst { it is TurnSegment.View }
        if (view >= 0) start = minOf(start, run.subList(0, view).indexOfLast { it is TurnSegment.Work } + 1)
        val answer = run.drop(start)
        val hasView = answer.any { it is TurnSegment.View }
        val texts = answer.filterIsInstance<TurnSegment.Text>()
        if (!hasView && texts.isEmpty()) return emptySet()
        val hidden = run.take(start).map { it.id }.toMutableSet()
        // The answer, then a todo ticked off, then a short closing line: the answer stays.
        val before = run.getOrNull(lastWork - 1) as? TurnSegment.Text
        if (!hasView && before != null && before.text.trim().length >= 160 && isTodoUpdate(run[lastWork]) && isShortEpilogue(texts)) {
            hidden -= before.id
        }
        return hidden
    }

    private fun isTodoUpdate(segment: TurnSegment): Boolean {
        val card = ((segment as? TurnSegment.Work)?.steps?.singleOrNull() as? WorkStep.Tool)?.card ?: return false
        return "todo" in card.toolName.lowercase() && ToolArguments.text(card.args, "action") == "update"
    }

    private fun isShortEpilogue(texts: List<TurnSegment.Text>): Boolean {
        val text = texts.singleOrNull()?.text?.trim() ?: return false
        return text.length <= 80 && !structured.containsMatchIn(text)
    }
}

/** Reads a tool call's arguments, which arrive as JSON text cut to a preview: a long one no longer parses. */
object ToolArguments {
    /** A text argument, trimmed; null when missing or blank. */
    fun text(args: String?, key: String): String? {
        if (args.isNullOrEmpty()) return null
        val value = runCatching { Json.parseToJsonElement(args) as? JsonObject }.getOrNull()?.get(key) as? JsonPrimitive
        return value?.takeIf { it.isString }?.content?.trim()?.takeIf { it.isNotEmpty() }
    }
}

sealed interface ChatBlock {
    val id: String

    data class User(
        override val id: String,
        val text: String,
        val at: Long?,
        val attachments: List<TranscriptAttachment>,
    ) : ChatBlock

    data class Marker(override val id: String, val text: String, val at: Long?) : ChatBlock

    data class Turn(val turn: AgentTurn) : ChatBlock {
        override val id: String
            get() = turn.id
    }
}

object ChatTurns {
    /** The turn shown while a session works but has written nothing yet. */
    const val PENDING_TURN_ID = "pending-turn"

    /** Names the stages of the work and does nothing else, so it is never shown as a step. */
    private const val PROGRESS_TOOL = "progress"

    /**
     * Merges consecutive assistant items into one turn. A user message or a
     * marker (e.g. compaction) ends the turn; errors stay inside it. `waiting`
     * means the session is working: a turn with nothing to show yet still
     * appears, so a sent message never sits there without feedback.
     * `viewTools` names the tools whose calls a plugin draws as a card of their own; each ends the
     * work group before it, and the tools after it start another, so the chat keeps the order of the work.
     */
    fun build(items: List<TranscriptItem>, waiting: Boolean = false, viewTools: Set<String> = emptySet()): List<ChatBlock> {
        val blocks = mutableListOf<ChatBlock>()
        for (item in items) {
            when (item) {
                is TranscriptItem.User -> blocks += ChatBlock.User(item.id, item.text, item.at, item.attachments)
                is TranscriptItem.Marker -> blocks += ChatBlock.Marker(item.id, item.text, item.at)
                is TranscriptItem.Assistant -> {
                    val reply = item.turn
                    val existing = blocks.lastOrNull() as? ChatBlock.Turn
                    if (existing != null) blocks.removeAt(blocks.lastIndex)
                    val turn = existing?.turn ?: AgentTurn(reply.id, emptyList(), false, reply.at)
                    blocks += ChatBlock.Turn(append(reply, turn, viewTools).copy(streaming = reply.streaming))
                }
            }
        }
        if (waiting) {
            val last = blocks.lastOrNull()
            if (last is ChatBlock.Turn) {
                blocks[blocks.lastIndex] = ChatBlock.Turn(last.turn.copy(streaming = true))
            } else {
                blocks += ChatBlock.Turn(AgentTurn(PENDING_TURN_ID, emptyList(), true, null))
            }
        }
        return blocks
    }

    private fun append(reply: AssistantTurn, turn: AgentTurn, viewTools: Set<String>): AgentTurn {
        val segments = turn.segments.toMutableList()
        val steps = mutableListOf<WorkStep>()
        if (reply.thinking.isNotBlank()) steps += WorkStep.Thinking("${reply.id}-thinking", reply.thinking)
        steps += reply.tools.map(WorkStep::Tool)
        val hasText = reply.text.isNotBlank()
        var stage = turn.stage
        var answers = turn.answers

        fun appendText() {
            if (!hasText) return
            val id = "${reply.id}-text"
            segments += TurnSegment.Text(id, reply.text)
            stage = null
            if (reply.tools.isEmpty() && reply.error == null && !reply.streaming) answers = answers + id
        }
        if (steps.isNotEmpty() || hasText) {
            // New output means the attempts that failed before it were retried
            // successfully; like the desktop, those failures are dropped.
            while (segments.lastOrNull() is TurnSegment.Error) segments.removeAt(segments.lastIndex)
        }
        // A model writes its text before it calls tools.
        val thought = steps.size - reply.tools.size
        steps.forEachIndexed { index, step ->
            if (index == thought) appendText()
            val previous = segments.lastOrNull() as? TurnSegment.Work
            when {
                step is WorkStep.Tool && step.card.toolName == PROGRESS_TOOL -> stage = advance(step.card, stage, segments)
                step is WorkStep.Tool && step.card.toolName in viewTools -> segments += TurnSegment.View(step.card)
                previous != null && previous.stage?.id == stage?.id -> segments[segments.lastIndex] = previous.copy(steps = previous.steps + step)
                // The first group of a reply keeps its plain id; later ones, split off by a view, are told apart by where they start.
                else -> segments += TurnSegment.Work(if (index == 0) "${reply.id}-work" else "${reply.id}-work-$index", listOf(step), stage)
            }
        }
        if (reply.tools.isEmpty()) appendText()
        val error = reply.error
        if (error != null) {
            val previous = segments.lastOrNull() as? TurnSegment.Error
            if (previous != null && previous.message == error) {
                segments[segments.lastIndex] = previous.copy(count = previous.count + 1)
            } else {
                segments += TurnSegment.Error("${reply.id}-error", error, 1)
            }
        }
        return turn.copy(segments = segments, stage = stage, answers = answers)
    }

    /**
     * A `progress` call: titles the stage that ends with what it achieved, and returns the next one.
     * Until its arguments have streamed in there is nothing to change.
     */
    private fun advance(card: ToolCard, current: WorkStage?, segments: MutableList<TurnSegment>): WorkStage? {
        val summary = ToolArguments.text(card.args, "summary")
        val label = ToolArguments.text(card.args, "label")
        if (summary == null && label == null) return current
        if (summary != null && current != null) {
            segments.forEachIndexed { index, segment ->
                if (segment is TurnSegment.Work && segment.stage?.id == current.id) {
                    segments[index] = segment.copy(stage = segment.stage.copy(summary = summary))
                }
            }
        }
        val next = label?.let { WorkStage(card.toolCallId, it) }
        if (next != null) segments += TurnSegment.Work("${next.id}-stage", emptyList(), next)
        return next
    }
}

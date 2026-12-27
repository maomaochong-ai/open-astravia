package org.astravia.android.domain.work

import org.astravia.android.domain.remote.AssistantTurn
import org.astravia.android.domain.remote.ToolCard
import org.astravia.android.domain.remote.ToolCardStatus
import org.astravia.android.domain.remote.TranscriptItem
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

class ChatTurnsTest {
    private fun reply(
        id: String,
        text: String = "",
        thinking: String = "",
        tools: List<ToolCard> = emptyList(),
        streaming: Boolean = false,
        error: String? = null,
    ): TranscriptItem = TranscriptItem.Assistant(AssistantTurn(id, text, thinking, tools, streaming, 1, error))

    private fun tool(id: String, status: ToolCardStatus = ToolCardStatus.Done) = ToolCard(id, "bash", status)

    private fun user(id: String, text: String) = TranscriptItem.User(id, text, 1)

    private fun turns(blocks: List<ChatBlock>): List<AgentTurn> = blocks.filterIsInstance<ChatBlock.Turn>().map { it.turn }

    @Test
    fun mergesEveryReplyBetweenTwoUserMessagesIntoOneTurn() {
        val blocks =
            ChatTurns.build(
                listOf(
                    user("u1", "查一下"),
                    reply("a1", thinking = "先看看", tools = listOf(tool("t1"))),
                    reply("a2", tools = listOf(tool("t2"))),
                    reply("a3", text = "查到了"),
                    user("u2", "谢谢"),
                    reply("a4", text = "不客气"),
                ),
            )
        assertEquals(listOf("u1", "a1", "u2", "a4"), blocks.map { it.id })
        val first = turns(blocks)[0]
        assertEquals(
            listOf(
                TurnSegment.Work("a1-work", listOf(WorkStep.Thinking("a1-thinking", "先看看"), WorkStep.Tool(tool("t1")), WorkStep.Tool(tool("t2")))),
                TurnSegment.Text("a3-text", "查到了"),
            ),
            first.segments,
        )
        assertEquals("查到了", first.conclusion)
    }

    @Test
    fun textBetweenToolRoundsClosesTheWorkGroup() {
        val turn =
            turns(
                ChatTurns.build(
                    listOf(reply("a1", text = "我先跑测试", tools = listOf(tool("t1"))), reply("a2", text = "再改一处", tools = listOf(tool("t2"))), reply("a3", text = "修好了")),
                ),
            )[0]
        assertEquals(listOf("a1-text", "a1-work", "a2-text", "a2-work", "a3-text"), turn.segments.map { it.id })
        assertEquals("修好了", turn.conclusion, "the copy button takes the answer after the last work group")
    }

    @Test
    fun aMarkerEndsTheTurnButAnErrorStaysInside() {
        val blocks =
            ChatTurns.build(
                listOf(
                    reply("a1", text = "第一段"),
                    reply("a2", error = "rate limited"),
                    TranscriptItem.Marker("m1", "上下文已压缩", 3),
                    reply("a3", text = "继续"),
                ),
            )
        assertEquals(listOf("a1", "m1", "a3"), blocks.map { it.id })
        assertEquals(
            listOf(TurnSegment.Text("a1-text", "第一段"), TurnSegment.Error("a2-error", "rate limited", 1)),
            turns(blocks)[0].segments,
        )
    }

    @Test
    fun repeatedFailuresShowOnceWithACountAndARetryThatWorksHidesThem() {
        val failing =
            ChatTurns.build(
                listOf(
                    user("u1", "这是个什么项目"),
                    reply("a1", error = "Connection error."),
                    reply("a2", error = "Connection error."),
                    reply("a3", error = "Connection error."),
                ),
            )
        assertEquals(listOf("u1", "a1"), failing.map { it.id }, "one turn, not one per attempt")
        assertEquals(listOf(TurnSegment.Error("a1-error", "Connection error.", 3)), turns(failing)[0].segments)

        val recovered =
            ChatTurns.build(
                listOf(reply("a1", error = "Connection error."), reply("a2", error = "Connection error."), reply("a3", text = "这是一个 Electron 项目")),
            )
        assertEquals(listOf(TurnSegment.Text("a3-text", "这是一个 Electron 项目")), turns(recovered)[0].segments)
    }

    @Test
    fun aWorkingSessionAlwaysShowsATurnToWatch() {
        val justSent = ChatTurns.build(listOf(user("u1", "你好")), waiting = true)
        assertEquals(listOf("u1", ChatTurns.PENDING_TURN_ID), justSent.map { it.id })
        assertTrue(turns(justSent)[0].streaming && turns(justSent)[0].segments.isEmpty())

        val retrying = ChatTurns.build(listOf(user("u1", "你好"), reply("a1", error = "Connection error.")), waiting = true)
        assertEquals(listOf("u1", "a1"), retrying.map { it.id }, "a retry keeps the same turn, now live again")
        assertTrue(turns(retrying)[0].streaming)
        assertEquals(1, ChatTurns.build(listOf(user("u1", "你好"))).size)
    }

    @Test
    fun followsTheLiveStepWhileStreaming() {
        val running = ToolCard("t2", "web_search", ToolCardStatus.Running)
        val turn = turns(ChatTurns.build(listOf(reply("a1", tools = listOf(tool("t1"))), reply("a2", tools = listOf(running), streaming = true))))[0]
        assertTrue(turn.streaming)
        assertEquals(WorkStep.Tool(running), turn.activity)
        assertEquals("", turn.conclusion)
        assertNull(turns(ChatTurns.build(listOf(reply("a1", text = "好", tools = listOf(tool("t1"))))))[0].activity)
    }

    @Test
    fun skipsBlankThinkingAndText() {
        val turn = turns(ChatTurns.build(listOf(reply("a1", text = "  \n", thinking = " ", tools = listOf(tool("t1"))))))[0]
        assertEquals(listOf(TurnSegment.Work("a1-work", listOf(WorkStep.Tool(tool("t1"))))), turn.segments)
    }

    private fun progress(id: String, args: String) = ToolCard(id, "progress", ToolCardStatus.Done, args = args)

    private fun turn(vararg replies: TranscriptItem, viewTools: Set<String> = emptySet()) = turns(ChatTurns.build(replies.toList(), viewTools = viewTools))[0]

    @Test
    fun progressCallsNameTheStagesAndAreNoSteps() {
        val turn =
            turn(
                reply("a1", tools = listOf(progress("p1", """{"label":"查看代码"}"""), tool("t1"))),
                reply("a2", thinking = "找到了", tools = listOf(tool("t2"))),
                reply("a3", tools = listOf(progress("p2", """{"summary":"看完了代码","label":"修复问题"}"""), tool("t3")), streaming = true),
            )
        assertEquals(
            listOf(
                TurnSegment.Work(
                    "p1-stage",
                    listOf(WorkStep.Tool(tool("t1")), WorkStep.Thinking("a2-thinking", "找到了"), WorkStep.Tool(tool("t2"))),
                    WorkStage("p1", "查看代码", "看完了代码"),
                ),
                TurnSegment.Work("p2-stage", listOf(WorkStep.Tool(tool("t3"))), WorkStage("p2", "修复问题")),
            ),
            turn.segments,
        )
        assertTrue(turn.process.isEmpty(), "stays open while the agent works")
    }

    @Test
    fun aStageStillBeingWrittenChangesNothingYetAndTextClosesOne() {
        val live = turn(reply("a1", tools = listOf(progress("p1", """{"label":"查看代码"}"""), tool("t1"), named("p2", "progress", ToolCardStatus.Generating)), streaming = true))
        assertEquals(listOf("p1-stage"), live.segments.map { it.id })
        assertEquals(WorkStep.Tool(tool("t1")), live.activity)

        val closed = turn(reply("a1", tools = listOf(progress("p1", """{"label":"查看代码"}"""), tool("t1"))), reply("a2", text = "看完了，继续", tools = listOf(tool("t2"))))
        assertEquals(TurnSegment.Work("a2-work", listOf(WorkStep.Tool(tool("t2")))), closed.segments.last())
    }

    @Test
    fun aViewInterruptsAStageWhichThenGoesOn() {
        val view = named("v1", "render_ui")
        val turn =
            turn(
                reply("a1", tools = listOf(progress("p1", """{"label":"画图"}"""), tool("t1"), view, tool("t2"), progress("p2", """{"summary":"画好了"}"""))),
                reply("a2", text = "请看"),
                viewTools = setOf("render_ui"),
            )
        val stage = WorkStage("p1", "画图", "画好了")
        assertEquals(
            listOf(
                TurnSegment.Work("p1-stage", listOf(WorkStep.Tool(tool("t1"))), stage),
                TurnSegment.View(view),
                TurnSegment.Work("a1-work-3", listOf(WorkStep.Tool(tool("t2"))), stage),
                TurnSegment.Text("a2-text", "请看"),
            ),
            turn.segments,
        )
        assertEquals(setOf("p1-stage"), turn.process, "the view is part of the answer")
    }

    @Test
    fun onlyWorkThatLedToAnAnswerFolds() {
        assertTrue(turn(reply("a1", text = "你好")).process.isEmpty())
        val looking = reply("a1", text = "我看看", tools = listOf(tool("t1")))
        assertTrue(turn(looking).process.isEmpty(), "stopped before answering")
        assertEquals(setOf("a1-text", "a1-work"), turn(looking, reply("a2", text = "好了")).process)
    }

    @Test
    fun anAgentWokenAgainKeepsItsEarlierAnswerAndFold() {
        val work = reply("a1", tools = listOf(tool("t1")))
        val answer = reply("a2", text = "已在后台运行")
        assertEquals(setOf("a1-work"), turn(work, answer, reply("a3", tools = listOf(tool("t2")), streaming = true)).process)
        val done = turn(work, answer, reply("a3", tools = listOf(tool("t2"))), reply("a4", text = "跑完了"))
        assertEquals(setOf("a1-work", "a3-work"), done.process, "both answers stay")
    }

    @Test
    fun anAnswerFollowedByATickedTodoAndAShortLineStays() {
        val todo = ToolCard("t2", "todo", ToolCardStatus.Done, args = """{"action":"update"}""")
        val turn =
            turn(
                reply("a1", tools = listOf(tool("t1"))),
                reply("a2", text = "结论。".repeat(60), tools = listOf(todo)),
                reply("a3", text = "都做完了。"),
            )
        assertEquals(setOf("a1-work", "a2-work"), turn.process)
    }

    private fun named(id: String, name: String, status: ToolCardStatus = ToolCardStatus.Done) = ToolCard(id, name, status)

    @Test
    fun aViewToolBreaksOutOfTheFoldedGroupKeepingTheOrder() {
        val turn =
            turns(
                ChatTurns.build(
                    listOf(user("u1", "做个表单"), reply("a1", text = "好的", tools = listOf(tool("t1"), named("t2", "render_ui"), tool("t3")))),
                    viewTools = setOf("render_ui"),
                ),
            )[0]
        assertEquals(
            listOf(
                TurnSegment.Text("a1-text", "好的"),
                TurnSegment.Work("a1-work", listOf(WorkStep.Tool(tool("t1")))),
                TurnSegment.View(named("t2", "render_ui")),
                TurnSegment.Work("a1-work-2", listOf(WorkStep.Tool(tool("t3")))),
            ),
            turn.segments,
        )
    }

    @Test
    fun theSegmentsHoldStillWhileTheViewStreamsIn() {
        fun ids(tools: List<ToolCard>) = turns(ChatTurns.build(listOf(reply("a1", tools = tools, streaming = true)), viewTools = setOf("render_ui")))[0].segments.map { it.id }
        val before = ids(listOf(tool("t1"), named("t2", "render_ui", ToolCardStatus.Generating)))
        val after = ids(listOf(tool("t1"), named("t2", "render_ui"), tool("t3")))
        assertEquals(before, after.take(before.size))
    }

    @Test
    fun aViewToolAcrossRepliesStillSplitsTheGroup() {
        val turn =
            turns(ChatTurns.build(listOf(reply("a1", tools = listOf(tool("t1"))), reply("a2", tools = listOf(named("t2", "render_ui"), tool("t3")))), viewTools = setOf("render_ui")))[0]
        assertEquals(
            listOf(
                TurnSegment.Work("a1-work", listOf(WorkStep.Tool(tool("t1")))),
                TurnSegment.View(named("t2", "render_ui")),
                TurnSegment.Work("a2-work-1", listOf(WorkStep.Tool(tool("t3")))),
            ),
            turn.segments,
        )
    }

    @Test
    fun withoutViewToolsNothingChanges() {
        val turn = turns(ChatTurns.build(listOf(reply("a1", tools = listOf(tool("t1"), named("t2", "render_ui"))))))[0]
        assertEquals(listOf(TurnSegment.Work("a1-work", listOf(WorkStep.Tool(tool("t1")), WorkStep.Tool(named("t2", "render_ui"))))), turn.segments)
    }
}

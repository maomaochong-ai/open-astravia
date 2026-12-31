import Foundation
import Testing
@testable import AstraviaKit

@Suite struct ChatTurnsTests {
	private func reply(_ id: String, text: String = "", thinking: String = "", tools: [ToolCard] = [], streaming: Bool = false, error: String? = nil) -> TranscriptItem {
		.assistant(AssistantTurn(id: id, text: text, thinking: thinking, tools: tools, streaming: streaming, at: 1, error: error))
	}

	private func tool(_ id: String, _ status: ToolCardStatus = .done) -> ToolCard {
		ToolCard(toolCallId: id, toolName: "bash", status: status)
	}

	private func turns(_ blocks: [ChatBlock]) -> [AgentTurn] {
		blocks.compactMap { if case let .turn(turn) = $0 { return turn } else { return nil } }
	}

	@Test func mergesEveryReplyBetweenTwoUserMessagesIntoOneTurn() {
		let blocks = ChatTurns.build([
			.user(id: "u1", text: "查一下", at: 1),
			reply("a1", thinking: "先看看", tools: [tool("t1")]),
			reply("a2", tools: [tool("t2")]),
			reply("a3", text: "查到了"),
			.user(id: "u2", text: "谢谢", at: 2),
			reply("a4", text: "不客气"),
		])
		#expect(blocks.map(\.id) == ["u1", "a1", "u2", "a4"])
		let first = turns(blocks)[0]
		#expect(first.segments == [
			.work(id: "a1-work", steps: [.thinking(id: "a1-thinking", text: "先看看"), .tool(tool("t1")), .tool(tool("t2"))]),
			.text(id: "a3-text", text: "查到了"),
		])
		#expect(first.conclusion == "查到了")
	}

	@Test func latestExchangeStartsAtTheLastUserMessage() {
		let blocks = ChatTurns.build([
			.user(id: "u1", text: "查一下", at: 1),
			reply("a1", text: "查到了"),
			.user(id: "u2", text: "再查", at: 2),
			.marker(id: "m1", text: "", at: 3),
			reply("a2", text: "好"),
		], waiting: true)
		#expect(ChatTurns.latestExchange(blocks) == 2)
		#expect(ChatTurns.latestExchange(ChatTurns.build([reply("a1", text: "你好")])) == nil)
	}

	@Test func jumpToBottomShowsPastOneAndAHalfScreens() {
		#expect(!ChatScroll.offersJump(below: 900, viewport: 800))
		#expect(!ChatScroll.offersJump(below: 1200, viewport: 800))
		#expect(ChatScroll.offersJump(below: 1201, viewport: 800))
		#expect(!ChatScroll.offersJump(below: 5000, viewport: 0), "nothing measured yet")
	}

	@Test func sentMessageKeepsAScreenOfRoomBelowIt() {
		#expect(ChatScroll.minHeight(viewport: 600, sentTop: nil) == 600)
		#expect(ChatScroll.minHeight(viewport: 600, sentTop: 1000) == 1600)
		#expect(ChatScroll.minHeight(viewport: -24, sentTop: nil) == 0, "nothing measured yet")
		#expect(ChatScroll.sentTop(minY: 1000, maxY: 1060, viewport: 600) == 1000)
		#expect(ChatScroll.sentTop(minY: 1000, maxY: 1900, viewport: 600) == 1600, "a long message leaves half the screen to the reply")
	}

	@Test func lastUserRowIsTheLatestSentMessage() {
		let rows = ChatDisplayRows.build([
			.user(id: "u1", text: "查一下", at: 1),
			reply("a1", text: "查到了"),
			.user(id: "u2", text: "再查", at: 2),
			reply("a2", text: "好"),
		]).rows
		#expect(ChatScroll.lastUserRow(in: rows) == "u2")
		#expect(ChatScroll.lastUserRow(in: []) == nil)
	}

	@Test func rowsAfterTheOpenedHistoryAreRecent() {
		let history: [TranscriptItem] = [.user(id: "u1", text: "查一下", at: 1), reply("a1", text: "查到了")]
		let opened = ChatDisplayRows.build(history).rows
		let end = opened.last?.id
		#expect(ChatScroll.recentStart(in: opened, historyEnd: nil, live: false) == opened.count)
		#expect(ChatScroll.recentStart(in: opened, historyEnd: "", live: false) == 0)
		let sent = ChatDisplayRows.build(history + [.user(id: "u2", text: "再查", at: 2)], waiting: true).rows
		#expect(ChatScroll.recentStart(in: sent, historyEnd: end, live: true) == opened.count)
		let later = ChatDisplayRows.build(history + [.user(id: "u2", text: "再查", at: 2), reply("a2", text: "好"), .user(id: "u3", text: "谢谢", at: 3)]).rows
		#expect(ChatScroll.recentStart(in: later, historyEnd: end, live: true) == opened.count, "later messages do not move it")
		#expect(sent[ChatScroll.recentStart(in: sent, historyEnd: "gone", live: true)].id == "u2", "a chat opened mid-reply")
	}

	@Test func historyEndIsFixedOnlyOnceRowsExistAndRefixedWhenItWasEmpty() {
		// Nothing rendered yet: nothing to fix.
		#expect(ChatScroll.settledHistoryEnd(in: [], previous: nil, live: true) == nil)
		// A chat opened on its first live exchange (the user message is the first row) keeps it
		// all recent for now; that is what made long chats lose LazyVStack.
		let firstTurn: [ChatDisplayRow] = [
			.user(id: "u1", text: "一", attachments: []),
			.head(id: "a1", startedAt: nil, streaming: true, empty: false, ends: false),
			.liveText(id: "a1-text", text: "好", ends: true),
		]
		#expect(ChatScroll.settledHistoryEnd(in: firstTurn, previous: nil, live: true) == "")
		// Once a newer exchange arrives, the first turn becomes history instead of staying recent.
		let grown = firstTurn + [.user(id: "u2", text: "二", attachments: [])]
		let fixed = ChatScroll.settledHistoryEnd(in: grown, previous: "", live: true)
		#expect(fixed == "a1-text")
		#expect(ChatScroll.recentStart(in: grown, historyEnd: fixed, live: true) == 3)
		// A fixed end stays put while its row is there, and is recomputed if that row is gone.
		#expect(ChatScroll.settledHistoryEnd(in: grown, previous: fixed, live: false) == fixed)
		#expect(ChatScroll.settledHistoryEnd(in: firstTurn, previous: "gone", live: false) == "a1-text")
	}

	@Test func fillersAddUpToTheHeight() {
		#expect(ChatScroll.fillers(height: 0, rowHeight: 60).isEmpty)
		#expect(ChatScroll.fillers(height: 40, rowHeight: 60) == [40])
		#expect(ChatScroll.fillers(height: 150, rowHeight: 60) == [75, 75])
	}

	@Test func growthMovesTheEndOnlyPastOneScreen() {
		#expect(ChatScroll.endShift(end: -300, growth: 36, floor: -100) == 0, "a short chat stays still as lines arrive")
		#expect(ChatScroll.endShift(end: -80, growth: 36, floor: -100) == 20, "only the part past the screen counts")
		#expect(ChatScroll.endShift(end: 500, growth: 36, floor: -100) == 36)
		#expect(ChatScroll.endShift(end: 500, growth: -8, floor: -100) == -8)
		#expect(ChatScroll.endShift(end: -110, growth: -30, floor: -100) == -20)
	}

	@Test func glideSettlesWithoutOvershootingAtAnyFrameRate() {
		for rate in [60.0, 120.0] {
			var step = (distance: 500.0, velocity: 0.0)
			for _ in 0 ..< Int(rate) {
				let next = ChatScroll.glide(distance: step.distance, velocity: step.velocity, elapsed: 1 / rate)
				#expect(next.distance >= 0 && next.distance <= step.distance)
				step = next
			}
			#expect(step.distance < 0.3)
		}
	}

	@Test func glideCarriesItsSpeedWhenTheEndMovesOn() {
		let moving = ChatScroll.glide(distance: 100, velocity: 0, elapsed: 0.1)
		let retargeted = ChatScroll.glide(distance: moving.distance + 40, velocity: moving.velocity, elapsed: 1.0 / 120)
		let restarted = ChatScroll.glide(distance: moving.distance + 40, velocity: 0, elapsed: 1.0 / 120)
		#expect(retargeted.distance < restarted.distance)
	}

	@Test func textBetweenToolRoundsClosesTheWorkGroup() {
		let turn = turns(ChatTurns.build([
			reply("a1", text: "我先跑测试", tools: [tool("t1")]),
			reply("a2", text: "再改一处", tools: [tool("t2")]),
			reply("a3", text: "修好了"),
		]))[0]
		#expect(turn.segments.map(\.id) == ["a1-text", "a1-work", "a2-text", "a2-work", "a3-text"])
		#expect(turn.conclusion == "修好了", "the copy button takes the answer after the last work group")
	}

	@Test func aMarkerEndsTheTurnButAnErrorStaysInside() {
		let blocks = ChatTurns.build([
			reply("a1", text: "第一段"),
			reply("a2", error: "rate limited"),
			.marker(id: "m1", text: "上下文已压缩", at: 3),
			reply("a3", text: "继续"),
		])
		#expect(blocks.map(\.id) == ["a1", "m1", "a3"])
		#expect(turns(blocks)[0].segments == [.text(id: "a1-text", text: "第一段"), .error(id: "a2-error", message: "rate limited", count: 1)])
	}

	@Test func repeatedFailuresShowOnceWithACountAndARetryThatWorksHidesThem() {
		let failing = ChatTurns.build([
			.user(id: "u1", text: "这是个什么项目", at: 1),
			reply("a1", error: "Connection error."),
			reply("a2", error: "Connection error."),
			reply("a3", error: "Connection error."),
		])
		#expect(failing.map(\.id) == ["u1", "a1"], "one turn, not one per attempt")
		#expect(turns(failing)[0].segments == [.error(id: "a1-error", message: "Connection error.", count: 3)])

		let recovered = ChatTurns.build([
			reply("a1", error: "Connection error."),
			reply("a2", error: "Connection error."),
			reply("a3", text: "这是一个 Electron 项目"),
		])
		#expect(turns(recovered)[0].segments == [.text(id: "a3-text", text: "这是一个 Electron 项目")])
	}

	@Test func aWorkingSessionAlwaysShowsATurnToWatch() {
		let justSent = ChatTurns.build([.user(id: "u1", text: "你好", at: 1)], waiting: true)
		#expect(justSent.map(\.id) == ["u1", "pending-turn"])
		#expect(turns(justSent)[0].streaming && turns(justSent)[0].segments.isEmpty)

		let retrying = ChatTurns.build([.user(id: "u1", text: "你好", at: 1), reply("a1", error: "Connection error.")], waiting: true)
		#expect(retrying.map(\.id) == ["u1", "a1"], "a retry keeps the same turn, now live again")
		#expect(turns(retrying)[0].streaming)
		#expect(ChatTurns.build([.user(id: "u1", text: "你好", at: 1)]).count == 1)
	}

	@Test func followsTheLiveStepWhileStreaming() {
		let running = ToolCard(toolCallId: "t2", toolName: "web_search", status: .running)
		let turn = turns(ChatTurns.build([
			reply("a1", tools: [tool("t1")]),
			reply("a2", tools: [running], streaming: true),
		]))[0]
		#expect(turn.streaming)
		#expect(turn.activity == .tool(running))
		#expect(turn.conclusion == "")
		let done = turns(ChatTurns.build([reply("a1", text: "好", tools: [tool("t1")])]))[0]
		#expect(done.activity == nil)
	}

	private func progress(_ id: String, label: String? = nil, summary: String? = nil) -> ToolCard {
		let args = [label.map { "\"label\":\"\($0)\"" }, summary.map { "\"summary\":\"\($0)\"" }].compactMap(\.self).joined(separator: ",")
		return ToolCard(toolCallId: id, toolName: "progress", status: .done, args: "{\(args)}")
	}

	@Test func progressCallsNameTheStagesAndAreNoSteps() {
		let turn = turns(ChatTurns.build([
			reply("a1", tools: [progress("p1", label: "查看代码"), tool("t1")]),
			reply("a2", thinking: "找到了", tools: [tool("t2")]),
			reply("a3", tools: [progress("p2", label: "修复问题", summary: "看完了代码"), tool("t3")], streaming: true),
		]))[0]
		#expect(turn.segments == [
			.work(
				id: "p1-stage",
				steps: [.tool(tool("t1")), .thinking(id: "a2-thinking", text: "找到了"), .tool(tool("t2"))],
				stage: WorkStage(id: "p1", label: "查看代码", summary: "看完了代码")
			),
			.work(id: "p2-stage", steps: [.tool(tool("t3"))], stage: WorkStage(id: "p2", label: "修复问题")),
		])
		#expect(turn.process.isEmpty, "stays open while the agent works")
	}

	@Test func aStageStillBeingWrittenChangesNothingYetAndTextClosesOne() {
		let turn = turns(ChatTurns.build([
			reply("a1", tools: [progress("p1", label: "查看代码"), tool("t1"), ToolCard(toolCallId: "p2", toolName: "progress", status: .generating)], streaming: true),
		]))[0]
		#expect(turn.segments.map(\.id) == ["p1-stage"])
		#expect(turn.activity == .tool(tool("t1")))

		let closed = turns(ChatTurns.build([
			reply("a1", tools: [progress("p1", label: "查看代码"), tool("t1")]),
			reply("a2", text: "看完了，继续", tools: [tool("t2")]),
		]))[0]
		#expect(closed.segments.last == .work(id: "a2-work", steps: [.tool(tool("t2"))]))
	}

	@Test func aViewInterruptsAStageWhichThenGoesOn() {
		let view = ToolCard(toolCallId: "v1", toolName: "render_ui", status: .done)
		let turn = turns(ChatTurns.build([
			reply("a1", tools: [progress("p1", label: "画图"), tool("t1"), view, tool("t2"), progress("p2", summary: "画好了")]),
			reply("a2", text: "请看"),
		], viewTools: ["render_ui"]))[0]
		let stage = WorkStage(id: "p1", label: "画图", summary: "画好了")
		#expect(turn.segments == [
			.work(id: "p1-stage", steps: [.tool(tool("t1"))], stage: stage),
			.view(view),
			.work(id: "a1-work-3", steps: [.tool(tool("t2"))], stage: stage),
			.text(id: "a2-text", text: "请看"),
		])
		#expect(turn.process == ["p1-stage"], "the view is part of the answer")
	}

	@Test func onlyWorkThatLedToAnAnswerFolds() {
		#expect(turns(ChatTurns.build([reply("a1", text: "你好")]))[0].process.isEmpty)
		#expect(turns(ChatTurns.build([reply("a1", text: "我看看", tools: [tool("t1")])]))[0].process.isEmpty, "stopped before answering")
		let answered = [reply("a1", text: "我看看", tools: [tool("t1")]), reply("a2", text: "好了")]
		#expect(turns(ChatTurns.build(answered))[0].process == ["a1-text", "a1-work"])
	}

	@Test func anAgentWokenAgainKeepsItsEarlierAnswerAndFold() {
		let first = [reply("a1", tools: [tool("t1")]), reply("a2", text: "已在后台运行")]
		let working = turns(ChatTurns.build(first + [reply("a3", tools: [tool("t2")], streaming: true)]))[0]
		#expect(working.process == ["a1-work"])
		let done = turns(ChatTurns.build(first + [reply("a3", tools: [tool("t2")]), reply("a4", text: "跑完了")]))[0]
		#expect(done.process == ["a1-work", "a3-work"], "both answers stay")
	}

	@Test func anAnswerFollowedByATickedTodoAndAShortLineStays() {
		let answer = String(repeating: "结论。", count: 60)
		let todo = ToolCard(toolCallId: "t2", toolName: "todo", status: .done, args: #"{"action":"update"}"#)
		let turn = turns(ChatTurns.build([
			reply("a1", tools: [tool("t1")]),
			reply("a2", text: answer, tools: [todo]),
			reply("a3", text: "都做完了。"),
		]))[0]
		#expect(turn.process == ["a1-work", "a2-work"])
	}

	@Test func skipsBlankThinkingAndText() {
		let turn = turns(ChatTurns.build([reply("a1", text: "  \n", thinking: " ", tools: [tool("t1")])]))[0]
		#expect(turn.segments == [.work(id: "a1-work", steps: [.tool(tool("t1"))])])
	}
}

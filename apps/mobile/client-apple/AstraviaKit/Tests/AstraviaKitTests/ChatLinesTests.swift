import Foundation
import Testing
@testable import AstraviaKit

@Suite struct ChatLinesTests {
	private func reply(_ id: String, text: String = "", tools: [ToolCard] = [], streaming: Bool = false) -> TranscriptItem {
		.assistant(AssistantTurn(id: id, text: text, thinking: "", tools: tools, streaming: streaming, at: 1))
	}

	private func tool(_ id: String) -> ToolCard {
		ToolCard(toolCallId: id, toolName: "bash", status: .done)
	}

	/// A turn of many steps was one row of the lazy list, so opening its chat built
	/// every step's text at once and froze the phone.
	@Test func everyPieceOfALongTurnIsARowOfItsOwn() {
		let steps = (0 ..< 40).map { reply("a\($0)", text: "第 \($0) 步", tools: [tool("t\($0)")]) }
		let chat = ChatLines.build([.user(id: "u1", text: "开始", at: 1)] + steps + [reply("a40", text: "全部完成")])
		#expect(chat.lines.count == 86, "timestamp, message, header, fold, a text and a work group per step, answer, copy")
		#expect(chat.lines.map(\.id).count == Set(chat.lines.map(\.id)).count)
		#expect(chat.lines[2].id == "a0-head")
		#expect(chat.lines.last?.id == "a0-foot")
	}

	@Test func theLatestExchangeStartsAtTheLastMessage() {
		let chat = ChatLines.build([
			.user(id: "u1", text: "查一下", at: 1),
			reply("a1", text: "查到了"),
			.user(id: "u2", text: "再查", at: 2),
			reply("a2", text: "好"),
		])
		#expect(chat.lines.map(\.id) == ["ts", "u1", "a1-head", "a1-text", "a1-foot", "u2", "a2-head", "a2-text", "a2-foot"])
		#expect(chat.latest == 5)
		#expect(ChatLines.build([reply("a1", text: "你好")]).latest == 4, "nothing sent yet: past the end")
	}

	@Test func onlyTheLastPieceOfAStreamingTurnIsLiveAndItHasNoCopyYet() {
		let chat = ChatLines.build([
			.user(id: "u1", text: "开始", at: 1),
			reply("a1", text: "先跑测试", tools: [tool("t1")]),
			reply("a2", tools: [tool("t2")], streaming: true),
		])
		let pieces = chat.lines.compactMap { line -> (String, Bool, Bool)? in
			guard case let .piece(segment, live, ends, _) = line else { return nil }
			return (segment.id, live, ends)
		}
		#expect(pieces.map(\.0) == ["a1-text", "a1-work"], "the text comes before the tools it announces")
		#expect(pieces.map(\.1) == [false, true])
		#expect(pieces.map(\.2) == [false, true], "the last piece closes the turn")
		#expect(!chat.lines.contains { $0.id == "a1-foot" })
	}

	@Test func aTurnStillWaitingForTheModelEndsAtItsHeader() {
		let chat = ChatLines.build([.user(id: "u1", text: "开始", at: 1)], waiting: true)
		guard case let .head(id, _, streaming, empty, ends)? = chat.lines.last else {
			Issue.record("no header")
			return
		}
		#expect(id == "pending-turn" && streaming && empty && ends)
	}

	@Test func settledMarkdownReplyExpandsIntoBlockLevelLazyRows() {
		let longMarkdown = """
		# 概览

		第一段说明。

		- 要点一
		- 要点二

		```swift
		let x = 1
		```

		> 引用内容

		---

		| 列A | 列B |
		| --- | --- |
		| 1 | 2 |

		1. 步骤一
		2. 步骤二
		"""
		let built = ChatDisplayRows.build([
			.user(id: "u1", text: "给我一份详细报告", at: 1),
			reply("a1", text: longMarkdown),
		])
		let blocks = built.rows.compactMap { row -> (String, MarkdownBlock, Double)? in
			if case let .markdownBlock(id, block, spacing) = row { return (id, block, spacing) }
			return nil
		}
		#expect(blocks.count == 8, "heading, paragraph, bullets, code, quote, rule, table, ordered")
		#expect(blocks.map(\.0) == (0 ..< 8).map { "a1-text-b\($0)" })
		#expect(blocks.dropLast().allSatisfy { $0.2 == 16 }, "blocks within a reply keep 16pt rhythm")
		#expect(blocks.last?.2 == 10, "last block before the copy footer keeps 10pt spacing")
		#expect(built.rows.map(\.id).count == Set(built.rows.map(\.id)).count)
	}

	@Test func liveStreamingTextStaysWholeWhileEarlierSettledTextSplitsIntoBlocks() {
		let built = ChatDisplayRows.build([
			.user(id: "u1", text: "继续", at: 1),
			reply("a1", text: "先看第一段\n\n再看第二段", tools: [tool("t1")]),
			reply("a2", text: "正在输出中", streaming: true),
		])
		let blockIds = built.rows.compactMap { row -> String? in
			if case let .markdownBlock(id, _, _) = row { return id }
			return nil
		}
		let liveIds = built.rows.compactMap { row -> String? in
			if case let .liveText(id, _, _) = row { return id }
			return nil
		}
		#expect(blockIds == ["a1-text-b0", "a1-text-b1"])
		#expect(liveIds == ["a2-text"])
	}

	@Test func finishedWorkFoldsIntoABarThatOpensAgain() {
		let items: [TranscriptItem] = [
			.user(id: "u1", text: "修一下", at: 1),
			reply("a1", text: "我先跑测试", tools: [tool("t1")]),
			reply("a2", text: "修好了"),
		]
		let folded = ChatDisplayRows.build(items).rows
		#expect(folded.map(\.id) == ["ts", "u1", "a1-head", "a1-fold", "a2-text-b0", "a1-foot"])
		let opened = ChatDisplayRows.build(items, opened: ["a1"]).rows
		#expect(opened.map(\.id) == ["ts", "u1", "a1-head", "a1-fold", "a1-text-b0", "a1-work", "a2-text-b0", "a1-foot"])
		#expect(opened.contains(.fold(turnId: "a1", open: true)))
		let running = ChatDisplayRows.build(items, waiting: true).rows
		#expect(running.contains { $0.id == "a1-fold" }, "the answer is in: whether the session went idle yet makes no difference")
	}

	@Test func hidesLeadingTimestampWhenOlderHistoryExists() {
		let items: [TranscriptItem] = [.user(id: "u1", text: "你好", at: 100)]
		let withTimestamp = ChatDisplayRows.build(items, hideLeadingTimestamp: false).rows
		let withoutTimestamp = ChatDisplayRows.build(items, hideLeadingTimestamp: true).rows
		#expect(withTimestamp.first?.id == "ts")
		#expect(withoutTimestamp.first?.id == "u1")
	}

	@Test func paginationKeepsOrAdvancesTopAnchorAcrossBoundaryMerge() {
		let before = ["a2-head", "a2-text-b0", "a2-text-b1", "u3"]
		let after: Set<String> = ["a1-head", "a1-text-b0", "a2-text-b0", "a2-text-b1", "u3"]
		#expect(ChatPagination.survivingTopAnchor(currentTop: "a2-text-b0", before: before, after: after) == "a2-text-b0")
		#expect(ChatPagination.survivingTopAnchor(currentTop: "a2-head", before: before, after: after) == "a2-text-b0")
		#expect(ChatPagination.survivingTopAnchor(currentTop: nil, before: before, after: after) == nil)

		let shortRows = ChatDisplayRows.build([.user(id: "u1", text: "hi", at: 1)]).rows
		#expect(ChatPagination.prefetchRowId(in: shortRows, hasOlder: true, depth: 10) == nil)
		#expect(ChatPagination.prefetchRowId(in: shortRows, hasOlder: false, depth: 0) == nil)
		#expect(ChatPagination.prefetchRowId(in: shortRows, hasOlder: true, depth: 0) == shortRows.first?.id)
	}

	@Test func markdownBlockParserHandlesCRLFAndCacheConsistency() {
		let crlf = "# Title\r\n\r\nLine 1\r\nLine 2"
		let first = MarkdownBlock.parse(crlf)
		let second = MarkdownBlock.parse(crlf)
		#expect(first == [.heading(1, "Title"), .paragraph("Line 1\nLine 2")])
		#expect(first == second)
	}

	@Test func textMeasureWidthQuantizeHandlesUnconstrainedAndExtremeValuesWithoutOverflow() {
		#expect(TextMeasureWidth.quantize(nil) == -1)
		#expect(TextMeasureWidth.quantize(.infinity) == -1)
		#expect(TextMeasureWidth.quantize(.greatestFiniteMagnitude) == -1)
		#expect(TextMeasureWidth.quantize(1e30) == -1)
		#expect(TextMeasureWidth.quantize(TextMeasureWidth.maxConstrained) == -1)
		#expect(TextMeasureWidth.quantize(.nan) == 0)
		#expect(TextMeasureWidth.quantize(0) == 0)
		#expect(TextMeasureWidth.quantize(-42) == 0)
		#expect(TextMeasureWidth.quantize(353.25) == 707)
		#expect(TextMeasureWidth.quantize(680) == 1360)
	}
}

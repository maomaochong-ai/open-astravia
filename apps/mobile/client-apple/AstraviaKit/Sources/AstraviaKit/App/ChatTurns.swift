import Foundation

/// One step of an agent's work, shown as a row inside a folded work group.
public enum WorkStep: Equatable, Identifiable, Sendable {
	case thinking(id: String, text: String)
	case tool(ToolCard)

	public var id: String {
		switch self {
		case let .thinking(id, _): id
		case let .tool(card): card.id
		}
	}

	public var pending: Bool {
		if case let .tool(card) = self { return card.status == .running || card.status == .generating }
		return false
	}
}

/// The stage a work group belongs to, as the agent named it through the desktop's `progress` tool (ADR-0047).
/// A stage that a plugin's view interrupts spans several groups, which share its `id`.
public struct WorkStage: Equatable, Sendable {
	public var id: String
	/// What the stage is doing, written when it starts.
	public var label: String
	/// What it achieved, written by the call that starts the next one.
	public var summary: String?

	public var title: String { summary ?? label }
}

/// A piece of a turn in display order: thinking and tools fold together until
/// the agent writes text, which closes the group (as the desktop's work stages do).
public enum TurnSegment: Equatable, Identifiable, Sendable {
	case work(id: String, steps: [WorkStep], stage: WorkStage? = nil)
	/// A tool call a plugin draws with its own view (ADR-0173): a card of its own, not a step of a folded group.
	case view(ToolCard)
	case text(id: String, text: String)
	/// `count` > 1 when the same failure repeated, e.g. over automatic retries.
	case error(id: String, message: String, count: Int)

	public var id: String {
		switch self {
		case let .work(id, _, _), let .text(id, _), let .error(id, _, _): id
		case let .view(card): card.id
		}
	}
}

/// Everything the agent did between two user messages, merged into one turn.
public struct AgentTurn: Equatable, Identifiable, Sendable {
	public var id: String
	public var segments: [TurnSegment]
	public var streaming: Bool
	public var startedAt: Double?
	/// The stage the next step joins.
	var stage: WorkStage?
	/// Texts that answered: written by a finished reply that called no tool. Whatever follows one is
	/// another run, e.g. the agent woken by a background task.
	var answers: Set<String> = []

	/// The closing answer, for the copy button: the text after the last work group.
	public var conclusion: String {
		var texts: [String] = []
		for segment in segments.reversed() {
			switch segment {
			case let .text(_, text): texts.insert(text, at: 0)
			case .error: continue
			case .work, .view: return texts.joined(separator: "\n\n")
			}
		}
		return texts.joined(separator: "\n\n")
	}

	/// What the agent is doing right now, for the live group title.
	public var activity: WorkStep? {
		guard streaming, case let .work(_, steps, _) = segments.last else { return nil }
		return steps.last(where: \.pending) ?? steps.last
	}

	/// The segments that led to an answer, folded away once it is there. Each run folds on its own,
	/// so a reply woken again keeps its earlier answer; the run still going stays open.
	public var process: Set<String> {
		var hidden: Set<String> = []
		var run: [TurnSegment] = []
		for segment in segments {
			run.append(segment)
			if answers.contains(segment.id) {
				hidden.formUnion(TurnFold.process(of: run))
				run = []
			}
		}
		if !streaming { hidden.formUnion(TurnFold.process(of: run)) }
		return hidden
	}
}

/// Where a finished run splits into process and answer, as the desktop's `getAssistantFoldData` does.
enum TurnFold {
	/// Ids of the segments to fold; empty when there is no answer to leave in their place.
	static func process(of run: [TurnSegment]) -> Set<String> {
		guard let lastWork = run.lastIndex(where: isWork) else { return [] }
		var start = lastWork + 1
		// A plugin's view is part of the answer, together with the words that introduce it.
		if let view = run.firstIndex(where: { if case .view = $0 { true } else { false } }) {
			start = min(start, (run[..<view].lastIndex(where: isWork) ?? -1) + 1)
		}
		let answer = run[start...]
		let hasView = answer.contains { if case .view = $0 { true } else { false } }
		let texts = answer.compactMap { if case let .text(_, text) = $0 { text } else { nil } }
		guard hasView || !texts.isEmpty else { return [] }
		var hidden = Set(run[..<start].map(\.id))
		// The answer, then a todo ticked off, then a short closing line: the answer stays.
		if !hasView, texts.count == 1, isShortEpilogue(texts[0]), isTodoUpdate(run[lastWork]), lastWork > 0,
		   case let .text(id, text) = run[lastWork - 1], text.trimmingCharacters(in: .whitespacesAndNewlines).count >= 160
		{
			hidden.remove(id)
		}
		return hidden
	}

	private static func isWork(_ segment: TurnSegment) -> Bool {
		if case .work = segment { true } else { false }
	}

	private static func isTodoUpdate(_ segment: TurnSegment) -> Bool {
		guard case let .work(_, steps, _) = segment, steps.count == 1, case let .tool(card) = steps[0] else { return false }
		return card.toolName.lowercased().contains("todo") && ToolArguments.text(card.args, "action") == "update"
	}

	private static func isShortEpilogue(_ text: String) -> Bool {
		let text = text.trimmingCharacters(in: .whitespacesAndNewlines)
		guard text.count <= 80 else { return false }
		return text.range(of: #"(?m)```|^\s{0,3}#{1,6}\s|^\s*[-*+]\s|^\s*\d+[.)]\s|\|.+\|"#, options: .regularExpression) == nil
	}
}

/// Reads a tool call's arguments, which arrive as JSON text cut to a preview: a long one no longer parses.
public enum ToolArguments {
	/// A text argument, trimmed; nil when missing or blank.
	public static func text(_ args: String?, _ key: String) -> String? {
		guard let data = args?.data(using: .utf8),
		      let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
		      let value = (object[key] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines), !value.isEmpty
		else { return nil }
		return value
	}
}

public enum ChatBlock: Equatable, Identifiable, Sendable {
	case user(id: String, text: String, at: Double?, attachments: [TranscriptAttachment])
	case marker(id: String, text: String, at: Double?)
	case turn(AgentTurn)

	public var id: String {
		switch self {
		case let .user(id, _, _, _), let .marker(id, _, _): id
		case let .turn(turn): turn.id
		}
	}
}

public enum ChatTurns {
	/// The turn shown while the session works but nothing of it has arrived yet.
	public nonisolated static let pendingTurnId = "pending-turn"
	/// Names the stages of the work and does nothing else, so it is never shown as a step.
	static let progressTool = "progress"

	/// Merges consecutive assistant items into one turn. A user message or a
	/// marker (e.g. compaction) ends the turn; errors stay inside it. `waiting`
	/// means the session is working: a turn with nothing to show yet still
	/// appears, so a sent message never sits there without feedback.
	/// `viewTools` names the tools whose calls a plugin draws as a card of their own; each ends the
	/// work group before it, and the tools after it start another.
	public static func build(_ items: [TranscriptItem], waiting: Bool = false, viewTools: Set<String> = []) -> [ChatBlock] {
		var blocks: [ChatBlock] = []
		for item in items {
			switch item {
			case let .user(id, text, at, attachments):
				blocks.append(.user(id: id, text: text, at: at, attachments: attachments))
			case let .marker(id, text, at):
				blocks.append(.marker(id: id, text: text, at: at))
			case let .assistant(reply):
				var turn: AgentTurn
				if case let .turn(existing) = blocks.last {
					turn = existing
					blocks.removeLast()
				} else {
					turn = AgentTurn(id: reply.id, segments: [], streaming: false, startedAt: reply.at)
				}
				append(reply, to: &turn, viewTools: viewTools)
				turn.streaming = reply.streaming
				blocks.append(.turn(turn))
			}
		}
		if waiting {
			if case var .turn(turn) = blocks.last {
				turn.streaming = true
				blocks[blocks.count - 1] = .turn(turn)
			} else {
				blocks.append(.turn(AgentTurn(id: pendingTurnId, segments: [], streaming: true, startedAt: nil)))
			}
		}
		return blocks
	}

	/// Where the latest exchange starts: the last user message, which a send
	/// scrolls to the top of the chat. Nil before anything was sent.
	public static func latestExchange(_ blocks: [ChatBlock]) -> Int? {
		blocks.lastIndex { if case .user = $0 { true } else { false } }
	}

	private static func append(_ reply: AssistantTurn, to turn: inout AgentTurn, viewTools: Set<String>) {
		var steps: [WorkStep] = []
		if !reply.thinking.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
			steps.append(.thinking(id: "\(reply.id)-thinking", text: reply.thinking))
		}
		steps += reply.tools.map(WorkStep.tool)
		let text = reply.text.trimmingCharacters(in: .whitespacesAndNewlines)
		func appendText() {
			guard !text.isEmpty else { return }
			let id = "\(reply.id)-text"
			turn.segments.append(.text(id: id, text: reply.text))
			turn.stage = nil
			if reply.tools.isEmpty, reply.error == nil, !reply.streaming { turn.answers.insert(id) }
		}
		if !steps.isEmpty || !text.isEmpty {
			// New output means the attempts that failed before it were retried
			// successfully; like the desktop, those failures are dropped.
			while case .error = turn.segments.last { turn.segments.removeLast() }
		}
		// A model writes its text before it calls tools.
		let thought = steps.count - reply.tools.count
		for (index, step) in steps.enumerated() {
			if index == thought { appendText() }
			if case let .tool(card) = step, card.toolName == progressTool {
				advance(card, in: &turn)
			} else if case let .tool(card) = step, viewTools.contains(card.toolName) {
				turn.segments.append(.view(card))
			} else if case let .work(id, previous, stage) = turn.segments.last, stage?.id == turn.stage?.id {
				turn.segments[turn.segments.count - 1] = .work(id: id, steps: previous + [step], stage: stage)
			} else {
				// The first group of a reply keeps its plain id; later ones, split off by a view, are told apart by where they start.
				turn.segments.append(.work(id: index == 0 ? "\(reply.id)-work" : "\(reply.id)-work-\(index)", steps: [step], stage: turn.stage))
			}
		}
		if reply.tools.isEmpty { appendText() }
		if let error = reply.error {
			if case let .error(id, message, count) = turn.segments.last, message == error {
				turn.segments[turn.segments.count - 1] = .error(id: id, message: message, count: count + 1)
			} else {
				turn.segments.append(.error(id: "\(reply.id)-error", message: error, count: 1))
			}
		}
	}

	/// A `progress` call: titles the stage that ends with what it achieved, and starts the next one.
	/// Until its arguments have streamed in there is nothing to change.
	private static func advance(_ card: ToolCard, in turn: inout AgentTurn) {
		let summary = ToolArguments.text(card.args, "summary")
		let label = ToolArguments.text(card.args, "label")
		guard summary != nil || label != nil else { return }
		if let summary, let ending = turn.stage {
			for (index, segment) in turn.segments.enumerated() {
				guard case let .work(id, steps, stage?) = segment, stage.id == ending.id else { continue }
				turn.segments[index] = .work(id: id, steps: steps, stage: WorkStage(id: stage.id, label: stage.label, summary: summary))
			}
		}
		turn.stage = label.map { WorkStage(id: card.toolCallId, label: $0) }
		if let stage = turn.stage { turn.segments.append(.work(id: "\(stage.id)-stage", steps: [], stage: stage)) }
	}
}

/// One row of the chat's lazy list. A turn is split into its header, each of
/// its segments and its copy button: as a single row, a turn of many steps was
/// built all at once when its chat opened, which froze the screen for seconds.
public enum ChatLine: Equatable, Identifiable, Sendable {
	case timestamp(Double)
	case user(id: String, text: String, attachments: [TranscriptAttachment])
	case marker(id: String, text: String)
	/// `empty` while the turn has nothing to show yet; `ends` when nothing of the turn follows.
	case head(id: String, startedAt: Double?, streaming: Bool, empty: Bool, ends: Bool)
	/// Stands for the finished work of the turn: the pieces named in `process`, which show only once it is opened.
	case fold(id: String, process: Set<String>)
	/// `live` for the last piece of a streaming turn, which `activity` then names.
	case piece(TurnSegment, live: Bool, ends: Bool, activity: WorkStep?)
	/// The copy button under a finished turn.
	case foot(id: String, conclusion: String)

	public var id: String {
		switch self {
		case .timestamp: "ts"
		case let .user(id, _, _), let .marker(id, _): id
		case let .head(id, _, _, _, _): "\(id)-head"
		case let .fold(id, _): "\(id)-fold"
		case let .piece(segment, _, _, _): segment.id
		case let .foot(id, _): "\(id)-foot"
		}
	}
}

public enum ChatLines {
	/// The chat's rows, and where the latest exchange starts among them (past
	/// the end before anything was sent).
	public static func build(_ items: [TranscriptItem], waiting: Bool = false, viewTools: Set<String> = []) -> (lines: [ChatLine], latest: Int) {
		var lines: [ChatLine] = []
		if let first = items.first?.at { lines.append(.timestamp(first)) }
		var latest: Int?
		for block in ChatTurns.build(items, waiting: waiting, viewTools: viewTools) {
			switch block {
			case let .user(id, text, _, attachments):
				latest = lines.count
				lines.append(.user(id: id, text: text, attachments: attachments))
			case let .marker(id, text, _):
				lines.append(.marker(id: id, text: text))
			case let .turn(turn):
				let copy = !turn.streaming && !turn.conclusion.isEmpty
				lines.append(.head(id: turn.id, startedAt: turn.startedAt, streaming: turn.streaming, empty: turn.segments.isEmpty, ends: turn.segments.isEmpty && !copy))
				let process = turn.process
				if !process.isEmpty { lines.append(.fold(id: turn.id, process: process)) }
				for (index, segment) in turn.segments.enumerated() {
					let last = index == turn.segments.count - 1
					let live = turn.streaming && last
					lines.append(.piece(segment, live: live, ends: last && !copy, activity: live ? turn.activity : nil))
				}
				if copy { lines.append(.foot(id: turn.id, conclusion: turn.conclusion)) }
			}
		}
		return (lines, latest ?? lines.endIndex)
	}
}

/// When the chat offers a jump to its end.
public enum ChatScroll {
	/// Once more than one and a half screens are left below: past that, scrolling
	/// there by hand takes several flicks. Nonisolated: it runs on SwiftUI's render thread.
	public nonisolated static func offersJump(below: Double, viewport: Double) -> Bool {
		viewport > 0 && below > viewport * 1.5
	}

	/// The least height the chat's rows take up. A short chat fills the viewport; after a send
	/// there is a whole viewport from the sent message down, so it can sit at the top.
	public nonisolated static func minHeight(viewport: Double, sentTop: Double?) -> Double {
		max(0, viewport) + max(0, sentTop ?? 0)
	}

	/// The point of a sent message that goes to the top of the viewport: its start, or for one
	/// taller than half the viewport a later point, which leaves the other half to the reply.
	public nonisolated static func sentTop(minY: Double, maxY: Double, viewport: Double) -> Double {
		max(minY, maxY - max(0, viewport) / 2)
	}

	/// How far the chat's end moved when its content, which now ends at `end`, grew by `growth`.
	/// A chat shorter than the screen rests at `floor`: growing there moves nothing.
	public static func endShift(end: Double, growth: Double, floor: Double) -> Double {
		max(floor, end) - max(floor, end - growth)
	}

	/// One frame of the chat gliding to its end: a critically damped spring, so it neither
	/// overshoots nor restarts when the end moves on under it. `velocity` is in points per second.
	public static func glide(distance: Double, velocity: Double, elapsed: Double) -> (distance: Double, velocity: Double) {
		let rate = 2 * Double.pi / 0.42
		let pull = rate * distance - velocity
		let decay = exp(-rate * elapsed)
		return ((distance + pull * elapsed) * decay, (velocity + rate * pull * elapsed) * decay)
	}

	/// Fixes where the opened history ends, keeping a fixed row stable for as long as it is there:
	/// nil while there are no rows yet, an empty id when the chat opened with no history, or the
	/// last history row's id. An empty or vanished end is fixed again, so a chat that opened on its
	/// first exchange moves that history into the lazy stack once it grows.
	public static func settledHistoryEnd(in rows: [ChatDisplayRow], previous: String?, live: Bool) -> String? {
		guard !rows.isEmpty else { return previous }
		if let previous, !previous.isEmpty, rows.contains(where: { $0.id == previous }) { return previous }
		let start = recentStart(in: rows, historyEnd: nil, live: live)
		return start > 0 ? rows[start - 1].id : ""
	}

	/// Where the rows that came after the opened history start: past the row `historyEnd`, or at the
	/// first row when that is empty. A reply being written always belongs to them, with its message.
	public static func recentStart(in rows: [ChatDisplayRow], historyEnd: String?, live: Bool) -> Int {
		var start = rows.count
		if let historyEnd {
			if historyEnd.isEmpty { return 0 }
			if let index = rows.lastIndex(where: { $0.id == historyEnd }) { start = index + 1 }
		}
		guard live else { return start }
		return min(start, rows.lastIndex { if case .user = $0 { true } else { false } } ?? start)
	}

	/// Splits `height` into equal pieces of about `rowHeight`.
	public static func fillers(height: Double, rowHeight: Double) -> [Double] {
		guard height > 0, rowHeight > 0 else { return [] }
		let count = max(1, Int(height / rowHeight))
		return Array(repeating: height / Double(count), count: count)
	}

	/// The row of the latest message the user sent.
	public static func lastUserRow(in rows: [ChatDisplayRow]) -> String? {
		rows.last { if case .user = $0 { true } else { false } }?.id
	}
}

/// One virtualized row inside the chat's `LazyVStack`.
/// Settled assistant Markdown replies are split into individual block rows so a single
/// multi-screen reply never becomes a giant cell that stalls layout or blanks out on jump-to-bottom.
public enum ChatDisplayRow: Equatable, Identifiable, Sendable {
	case timestamp(Double)
	case user(id: String, text: String, attachments: [TranscriptAttachment])
	case marker(id: String, text: String)
	case head(id: String, startedAt: Double?, streaming: Bool, empty: Bool, ends: Bool)
	/// The bar that opens and closes a turn's finished work.
	case fold(turnId: String, open: Bool)
	case work(id: String, steps: [WorkStep], stage: WorkStage?, live: Bool, ends: Bool, activity: WorkStep?)
	case pluginView(ToolCard, ends: Bool)
	case liveText(id: String, text: String, ends: Bool)
	case markdownBlock(id: String, block: MarkdownBlock, bottomSpacing: Double)
	case error(id: String, message: String, count: Int, ends: Bool)
	case foot(id: String, conclusion: String)

	public var id: String {
		switch self {
		case .timestamp: "ts"
		case let .user(id, _, _), let .marker(id, _): id
		case let .head(id, _, _, _, _): "\(id)-head"
		case let .fold(id, _): "\(id)-fold"
		case let .work(id, _, _, _, _, _): id
		case let .pluginView(card, _): card.id
		case let .liveText(id, _, _): id
		case let .markdownBlock(id, _, _): id
		case let .error(id, _, _, _): id
		case let .foot(id, _): "\(id)-foot"
		}
	}

	public var isStreamingHead: Bool {
		if case .head(_, _, true, _, _) = self { return true }
		return false
	}

	public var isFoot: Bool {
		if case .foot = self { return true }
		return false
	}
}

public enum ChatDisplayRows {
	/// Expands `ChatLines` into block-level lazy display rows.
	/// Settled `.text` pieces are split into individual `MarkdownBlock` rows with the exact
	/// same vertical rhythm (16pt between blocks, 10pt/20pt after the last block).
	/// `opened` holds the ids of the turns whose finished work the user opened.
	public static func build(_ lines: [ChatLine], hideLeadingTimestamp: Bool = false, opened: Set<String> = []) -> [ChatDisplayRow] {
		let start = hideLeadingTimestamp && lines.first.map { if case .timestamp = $0 { true } else { false } } == true ? 1 : 0
		var rows: [ChatDisplayRow] = []
		rows.reserveCapacity(lines.count)
		var hidden: Set<String> = []
		for line in lines[start...] {
			switch line {
			case let .timestamp(at):
				rows.append(.timestamp(at))
			case let .user(id, text, attachments):
				rows.append(.user(id: id, text: text, attachments: attachments))
			case let .marker(id, text):
				rows.append(.marker(id: id, text: text))
			case let .head(id, startedAt, streaming, empty, ends):
				rows.append(.head(id: id, startedAt: startedAt, streaming: streaming, empty: empty, ends: ends))
			case let .fold(id, process):
				let open = opened.contains(id)
				hidden = open ? [] : process
				rows.append(.fold(turnId: id, open: open))
			case let .piece(segment, live, ends, activity):
				if hidden.contains(segment.id) { continue }
				switch segment {
				case let .work(id, steps, stage):
					rows.append(.work(id: id, steps: steps, stage: stage, live: live, ends: ends, activity: activity))
				case let .view(card):
					rows.append(.pluginView(card, ends: ends))
				case let .text(id, text):
					if live {
						rows.append(.liveText(id: id, text: text, ends: ends))
					} else {
						let blocks = MarkdownBlock.parse(text)
						let lastIndex = blocks.count - 1
						for (index, block) in blocks.enumerated() {
							let spacing: Double = index == lastIndex ? (ends ? 20 : 10) : 16
							rows.append(.markdownBlock(id: "\(id)-b\(index)", block: block, bottomSpacing: spacing))
						}
					}
				case let .error(id, message, count):
					rows.append(.error(id: id, message: message, count: count, ends: ends))
				}
			case let .foot(id, conclusion):
				rows.append(.foot(id: id, conclusion: conclusion))
			}
		}
		return rows
	}

	public static func build(
		_ items: [TranscriptItem],
		waiting: Bool = false,
		viewTools: Set<String> = [],
		hideLeadingTimestamp: Bool = false,
		opened: Set<String> = []
	) -> (lines: [ChatLine], rows: [ChatDisplayRow]) {
		let lines = ChatLines.build(items, waiting: waiting, viewTools: viewTools).lines
		return (lines, build(lines, hideLeadingTimestamp: hideLeadingTimestamp, opened: opened))
	}
}

/// Pure anchor and prefetch helpers for older-history pagination.
public enum ChatPagination {
	/// Keeps the top visible row stable when an older page is prepended.
	/// If a turn split across the page boundary gets a new header id once its start arrives,
	/// advances to the nearest surviving row below it so the scroll view never snaps to the top.
	public static func survivingTopAnchor(currentTop: String?, before: [String], after: Set<String>) -> String? {
		guard let currentTop else { return nil }
		if after.contains(currentTop) { return currentTop }
		guard let index = before.firstIndex(of: currentTop) else { return nil }
		return before[index...].first(where: after.contains)
	}

	public static func prefetchRowId(in rows: [ChatDisplayRow], hasOlder: Bool, depth: Int = 10) -> String? {
		guard hasOlder, depth < rows.count else { return nil }
		return rows[depth].id
	}
}

/// Safe cache-key quantization for TextKit measurement widths.
/// SwiftUI layout passes (such as `HStack` prioritization or `.fixedSize`) frequently propose
/// `nil`, `.infinity`, or `CGFloat.greatestFiniteMagnitude`; converting those directly with
/// `Int((width * 2).rounded())` overflows `Double` to `+infinity` and traps at runtime.
public enum TextMeasureWidth {
	/// Any finite width at or above this threshold (in points) is treated as unconstrained.
	public static let maxConstrained: Double = 1_000_000

	/// Returns half-point quantized width for finite constrained widths, `0` for non-positive / NaN,
	/// and `-1` for unconstrained (`nil`, non-finite, or `>= maxConstrained`).
	public static func quantize(_ width: Double?) -> Int {
		guard let width else { return -1 }
		if width.isNaN || width <= 0 { return 0 }
		guard width.isFinite, width < maxConstrained else { return -1 }
		return Int((width * 2).rounded())
	}
}

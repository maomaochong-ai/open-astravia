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

/// A piece of a turn in display order: thinking and tools fold together until
/// the agent writes text, which closes the group (as the desktop's work stages do).
public enum TurnSegment: Equatable, Identifiable, Sendable {
	case work(id: String, steps: [WorkStep])
	/// A tool call a plugin draws with its own view (ADR-0173): a card of its own, not a step of a folded group.
	case view(ToolCard)
	case text(id: String, text: String)
	/// `count` > 1 when the same failure repeated, e.g. over automatic retries.
	case error(id: String, message: String, count: Int)

	public var id: String {
		switch self {
		case let .work(id, _), let .text(id, _), let .error(id, _, _): id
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
		guard streaming, case let .work(_, steps) = segments.last else { return nil }
		return steps.last(where: \.pending) ?? steps.last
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
		if !steps.isEmpty || !text.isEmpty {
			// New output means the attempts that failed before it were retried
			// successfully; like the desktop, those failures are dropped.
			while case .error = turn.segments.last { turn.segments.removeLast() }
		}
		for (index, step) in steps.enumerated() {
			if case let .tool(card) = step, viewTools.contains(card.toolName) {
				turn.segments.append(.view(card))
			} else if case let .work(id, previous) = turn.segments.last {
				turn.segments[turn.segments.count - 1] = .work(id: id, steps: previous + [step])
			} else {
				// The first group of a reply keeps its plain id; later ones, split off by a view, are told apart by where they start.
				turn.segments.append(.work(id: index == 0 ? "\(reply.id)-work" : "\(reply.id)-work-\(index)", steps: [step]))
			}
		}
		if !text.isEmpty {
			turn.segments.append(.text(id: "\(reply.id)-text", text: reply.text))
		}
		if let error = reply.error {
			if case let .error(id, message, count) = turn.segments.last, message == error {
				turn.segments[turn.segments.count - 1] = .error(id: id, message: message, count: count + 1)
			} else {
				turn.segments.append(.error(id: "\(reply.id)-error", message: error, count: 1))
			}
		}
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
	/// `live` for the last piece of a streaming turn, which `activity` then names.
	case piece(TurnSegment, live: Bool, ends: Bool, activity: WorkStep?)
	/// The copy button under a finished turn.
	case foot(id: String, conclusion: String)

	public var id: String {
		switch self {
		case .timestamp: "ts"
		case let .user(id, _, _), let .marker(id, _): id
		case let .head(id, _, _, _, _): "\(id)-head"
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
}

/// One virtualized row inside the chat's `LazyVStack`.
/// Settled assistant Markdown replies are split into individual block rows so a single
/// multi-screen reply never becomes a giant cell that stalls layout or blanks out on jump-to-bottom.
public enum ChatDisplayRow: Equatable, Identifiable, Sendable {
	case timestamp(Double)
	case user(id: String, text: String, attachments: [TranscriptAttachment])
	case marker(id: String, text: String)
	case head(id: String, startedAt: Double?, streaming: Bool, empty: Bool, ends: Bool)
	case work(id: String, steps: [WorkStep], live: Bool, ends: Bool, activity: WorkStep?)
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
		case let .work(id, _, _, _, _): id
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
	public static func build(_ lines: [ChatLine], hideLeadingTimestamp: Bool = false) -> [ChatDisplayRow] {
		let start = hideLeadingTimestamp && lines.first.map { if case .timestamp = $0 { true } else { false } } == true ? 1 : 0
		var rows: [ChatDisplayRow] = []
		rows.reserveCapacity(lines.count)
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
			case let .piece(segment, live, ends, activity):
				switch segment {
				case let .work(id, steps):
					rows.append(.work(id: id, steps: steps, live: live, ends: ends, activity: activity))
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
		hideLeadingTimestamp: Bool = false
	) -> (lines: [ChatLine], rows: [ChatDisplayRow]) {
		let lines = ChatLines.build(items, waiting: waiting, viewTools: viewTools).lines
		return (lines, build(lines, hideLeadingTimestamp: hideLeadingTimestamp))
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

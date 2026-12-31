import Foundation

/// One post on a swarm's board.
public struct SwarmPost: Equatable, Sendable, Identifiable {
	public enum Intent: String, Equatable, Sendable {
		case question, inform, reply

		public var label: String {
			switch self {
			case .question: L10n.Swarm.intentQuestion
			case .inform: L10n.Swarm.intentInform
			case .reply: L10n.Swarm.intentReply
			}
		}
	}

	public enum Event: Equatable, Sendable {
		case landed(files: Int, SwarmVerdict)
		case discarded
		case retired
		case conflict(files: Int)
		/// The user messaged the worker directly; only the start of it is on the board.
		case directive(excerpt: String)
	}

	public enum Body: Equatable, Sendable {
		case message(from: String, to: [String], Intent, text: String)
		case event(Event, worker: String)
	}

	public var seq: Int
	public var at: Double
	public var body: Body

	public var id: Int { seq }

	public init(seq: Int, at: Double = 0, body: Body) {
		self.seq = seq
		self.at = at
		self.body = body
	}

	/// Whose record the post opens: its author's, or for the queen the first worker she wrote to.
	public var recordWorker: String? {
		switch body {
		case let .event(_, worker): worker
		case let .message(from, to, _, _):
			from == swarmQueenId ? to.first { !["all", "user", swarmQueenId].contains($0) } : from
		}
	}

	/// The words of a board event, which has no text of its own.
	public static func text(_ event: Event, worker: String) -> String {
		switch event {
		case let .landed(files, verdict):
			switch verdict {
			case .none: L10n.Swarm.eventLanded(worker, files)
			case .verified: "\(L10n.Swarm.eventLanded(worker, files)) · \(L10n.Swarm.verified)"
			case .outdated: "\(L10n.Swarm.eventLanded(worker, files)) · \(L10n.Swarm.outdated)"
			}
		case .discarded: L10n.Swarm.eventDiscarded(worker)
		case .retired: L10n.Swarm.eventRetired(worker)
		case let .conflict(files): L10n.Swarm.eventConflict(worker, files)
		case let .directive(excerpt): L10n.Swarm.eventDirective(worker, excerpt)
		}
	}
}

/// A run of the board. `first` and `last` also cover posts meant only for the queen, which are not in
/// `posts`: paging goes by them.
public struct SwarmBoardPage: Equatable, Sendable {
	public var posts: [SwarmPost]
	public var first: Int?
	public var last: Int?
	public var hasMore: Bool

	public init(posts: [SwarmPost], first: Int?, last: Int?, hasMore: Bool) {
		self.posts = posts
		self.first = first
		self.last = last
		self.hasMore = hasMore
	}
}

/// A member asked or told another one something, and the other has not started on it yet.
public struct SwarmCallout: Hashable, Sendable {
	public var seq: Int
	public var from: String
	public var to: String
	public var question: Bool
	/// The target was seen not working since the post arrived. One that was busy goes on with the turn
	/// it was in; only its next start picks the post up.
	var armed: Bool
}

/// The part of the board the phone has read, without gaps, and the call-outs on the hive that follow
/// from it (port of the desktop's `swarm-session-state.ts`).
public struct SwarmBoard: Equatable, Sendable {
	public private(set) var posts: [SwarmPost] = []
	public private(set) var callouts: [SwarmCallout] = []
	public private(set) var hasOlder = false
	public private(set) var loaded = false
	/// The run read so far; `last` is 0 while the board is empty.
	private(set) var first: Int?
	private(set) var last = 0

	public init() {}

	/// The newest posts, which the board opens with. They are history and start no call-outs.
	mutating func open(_ page: SwarmBoardPage) {
		posts = page.posts
		first = page.first
		last = page.last ?? 0
		hasOlder = page.hasMore
		loaded = true
	}

	mutating func addOlder(_ page: SwarmBoardPage) {
		guard let first else { return }
		posts = page.posts.filter { $0.seq < first } + posts
		self.first = page.first ?? first
		hasOlder = page.hasMore && page.first != nil
	}

	/// Posts that arrived since; a target's own later post means it has started on what it was asked.
	mutating func addNewer(_ page: SwarmBoardPage, in view: SwarmView) {
		for post in page.posts where post.seq > last {
			posts.append(post)
			guard case let .message(from, to, intent, _) = post.body else { continue }
			callouts.removeAll { $0.to == from }
			guard intent != .reply else { continue }
			callouts += to.filter { $0 != "all" && $0 != "user" && $0 != from }.map {
				SwarmCallout(seq: post.seq, from: from, to: $0, question: intent == .question, armed: Self.isWorking($0, in: view) == false)
			}
		}
		if first == nil { first = page.first }
		last = max(last, page.last ?? last)
	}

	/// Drops the call-outs whose target has started on them or is gone.
	mutating func follow(_ view: SwarmView) {
		callouts = callouts.compactMap { callout in
			guard let working = Self.isWorking(callout.to, in: view), !(working && callout.armed) else { return nil }
			var callout = callout
			if !working { callout.armed = true }
			return callout
		}
	}

	private static func isWorking(_ member: String, in view: SwarmView) -> Bool? {
		if member == swarmQueenId { return view.detail?.queenThinking == true }
		switch view.member(member)?.state {
		case nil, .retired: return nil
		case .working: return true
		default: return false
		}
	}
}

/// A worker's input is board posts in the envelope its model reads.
public enum SwarmEnvelope {
	/// The posts with a header line people can read (author · intent · #number); other text stays as it is.
	public static func readable(_ text: String) -> String {
		guard text.contains("<board_post") else { return text }
		return text.replacing(/<board_post seq="(\d+)" from="([^"]*)" intent="([^"]*)">\n((?s:.*?))\n<\/board_post>/) { match in
			let name = String(match.2)
			let author = name == "@\(swarmQueenId)" ? L10n.Swarm.queen : name
			let intent = SwarmPost.Intent(rawValue: String(match.3))?.label ?? String(match.3)
			return "\(author) · \(intent) · #\(match.1)\n\(match.4)"
		}
	}
}

// MARK: - Wire

extension RemoteAPI {
	public static func readSwarmBoardPage(_ value: JSONValue?) -> SwarmBoardPage {
		SwarmBoardPage(
			posts: (value?["posts"]?.arrayValue ?? []).compactMap(readSwarmPost),
			first: value?["range"]?["first"]?.numberValue.map { Int($0) },
			last: value?["range"]?["last"]?.numberValue.map { Int($0) },
			hasMore: value?["hasMore"]?.boolValue == true
		)
	}

	private static func readSwarmPost(_ value: JSONValue) -> SwarmPost? {
		guard let seq = value["seq"]?.numberValue, let body = readSwarmPostBody(value) else { return nil }
		return SwarmPost(seq: Int(seq), at: value["at"]?.numberValue ?? 0, body: body)
	}

	private static func readSwarmPostBody(_ value: JSONValue) -> SwarmPost.Body? {
		switch value["kind"]?.stringValue {
		case "message":
			guard let from = value["from"]?.stringValue, let text = value["text"]?.stringValue else { return nil }
			let to = (value["to"]?.arrayValue ?? []).compactMap(\.stringValue)
			return .message(from: from, to: to, SwarmPost.Intent(rawValue: value["intent"]?.stringValue ?? "") ?? .inform, text: text)
		case "event":
			guard let worker = value["worker"]?.stringValue else { return nil }
			let files = Int(value["files"]?.numberValue ?? 0)
			switch value["event"]?.stringValue {
			case "landed": return .event(.landed(files: files, SwarmVerdict(rawValue: value["verdict"]?.stringValue ?? "") ?? .none), worker: worker)
			case "discarded": return .event(.discarded, worker: worker)
			case "retired": return .event(.retired, worker: worker)
			case "conflict": return .event(.conflict(files: files), worker: worker)
			case "directive": return .event(.directive(excerpt: value["excerpt"]?.stringValue ?? ""), worker: worker)
			default: return nil
			}
		default:
			return nil
		}
	}
}

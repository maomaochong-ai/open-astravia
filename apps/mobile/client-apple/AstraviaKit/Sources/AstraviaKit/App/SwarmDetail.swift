import Foundation

/// What the swarm panel draws beyond the card (ADR-0191).
public struct SwarmDetail: Equatable, Sendable {
	public var swarmId: String
	public var startedAt: Double
	/// Nil when it was recorded before goals were kept.
	public var goal: String?
	/// The queen's plan, in her order.
	public var tasks: [SwarmTask]
	public var queenThinking: Bool
	/// The newest post on the board.
	public var lastPostSeq: Int
	/// Newest first.
	public var landings: [SwarmLanding]
	/// Swarms the session ran before this one, newest first.
	public var earlier: [EarlierSwarm]

	public init(swarmId: String, startedAt: Double = 0, goal: String? = nil, tasks: [SwarmTask] = [], queenThinking: Bool = false, lastPostSeq: Int = 0, landings: [SwarmLanding] = [], earlier: [EarlierSwarm] = []) {
		self.swarmId = swarmId
		self.startedAt = startedAt
		self.goal = goal
		self.tasks = tasks
		self.queenThinking = queenThinking
		self.lastPostSeq = lastPostSeq
		self.landings = landings
		self.earlier = earlier
	}

	/// Done out of the tasks that still count: a cancelled one is no longer part of the work.
	public var progress: SwarmTodo {
		let counted = tasks.filter { $0.status != .cancelled }
		return SwarmTodo(done: counted.count { $0.status == .done }, total: counted.count)
	}
}

public enum SwarmTaskStatus: String, Equatable, Sendable {
	case pending, inProgress = "in_progress", done, cancelled

	public var label: String {
		switch self {
		case .pending: L10n.Swarm.taskPending
		case .inProgress: L10n.Swarm.taskInProgress
		case .done: L10n.Swarm.taskDone
		case .cancelled: L10n.Swarm.taskCancelled
		}
	}
}

public struct SwarmTask: Equatable, Sendable, Identifiable {
	public var id: Int
	public var title: String
	public var worker: String?
	public var status: SwarmTaskStatus

	public init(id: Int, title: String, worker: String? = nil, status: SwarmTaskStatus) {
		self.id = id
		self.title = title
		self.worker = worker
		self.status = status
	}
}

public struct EarlierSwarm: Equatable, Sendable, Identifiable {
	public var swarmId: String
	public var startedAt: Double
	public var id: String { swarmId }
}

/// What a verifier said about landed changes. None is the usual case and nothing to warn about.
public enum SwarmVerdict: String, Equatable, Sendable {
	case none, verified, outdated
}

public struct SwarmLanding: Equatable, Sendable, Identifiable {
	public enum Kind: String, Equatable, Sendable { case landed, discarded }

	public var id: String
	public var worker: String
	public var at: Double
	public var kind: Kind
	/// The landing was undone, or the discarded changes were restored.
	public var reverted: Bool
	public var verdict: SwarmVerdict
	/// May be fewer than `fileCount`: the desktop leaves out the oldest landings' files past a limit.
	public var files: [String]
	public var fileCount: Int
}

public struct SwarmMemberDetail: Equatable, Sendable {
	public enum Kind: String, Equatable, Sendable {
		case general, readonly, verifier

		/// Nil for a general worker, which needs no word.
		public var label: String? {
			switch self {
			case .general: nil
			case .readonly: L10n.Swarm.kindReadonly
			case .verifier: L10n.Swarm.kindVerifier
			}
		}
	}

	public struct Todo: Equatable, Sendable {
		public var content: String
		public var status: SwarmTaskStatus
	}

	public var kind: Kind
	/// One line on what it is here for.
	public var title: String?
	public var todos: [Todo]
	public var unlandedFiles: Int
	/// It edits the project folder itself, only these paths; nil for one with its own copy or none.
	public var sharedPaths: [String]?
	/// It has started, so there is a record to open.
	public var hasRecord: Bool

	public init(kind: Kind = .general, title: String? = nil, todos: [Todo] = [], unlandedFiles: Int = 0, sharedPaths: [String]? = nil, hasRecord: Bool = true) {
		self.kind = kind
		self.title = title
		self.todos = todos
		self.unlandedFiles = unlandedFiles
		self.sharedPaths = sharedPaths
		self.hasRecord = hasRecord
	}
}

/// The name the board uses for the queen; a worker can never take it.
public let swarmQueenId = "coordinator"

extension SwarmMember {
	/// Its palette colour, grey once retired.
	public var color: PixelColor { state == .retired ? PixelBee.retiredColor : PixelBee.color(dispatchIndex: colorIndex) }
}

extension SwarmView {
	public func member(_ name: String) -> SwarmMember? { members.first { $0.name == name } }

	/// Workers in the order they were sent out, which fixes their colours and cells.
	public var dispatched: [SwarmMember] { members.sorted { $0.colorIndex < $1.colorIndex } }

	/// Files waiting to land.
	public var unlandedFiles: Int { members.reduce(0) { $0 + ($1.detail?.unlandedFiles ?? 0) } }

	/// Some worker edits the project folder itself, so its changes cannot be undone worker by worker.
	public var sharesFolder: Bool { members.contains { $0.detail?.sharedPaths != nil } }

	/// What the queen is drawn as.
	public var queenBee: SwarmBeeState {
		if case .paused = phase { return .paused }
		return detail?.queenThinking == true ? .working : .idle
	}

	public var queenStatus: String {
		if case .paused = phase { return L10n.Swarm.paused }
		return detail?.queenThinking == true ? L10n.Swarm.queenThinking : L10n.Swarm.queenStandby
	}

	/// How a board name reads: the queen, everyone, the user, or `@worker`.
	public static func displayName(_ name: String) -> String {
		switch name {
		case swarmQueenId: L10n.Swarm.queen
		case "all": L10n.Swarm.everyone
		case "user": L10n.Swarm.you
		default: "@\(name)"
		}
	}
}

// MARK: - Wire

extension RemoteAPI {
	static func readSwarmDetail(_ value: JSONValue?) -> SwarmDetail? {
		guard let value, let swarmId = value["swarmId"]?.stringValue, !swarmId.isEmpty else { return nil }
		return SwarmDetail(
			swarmId: swarmId,
			startedAt: value["startedAt"]?.numberValue ?? 0,
			goal: value["goal"]?.stringValue,
			tasks: (value["tasks"]?.arrayValue ?? []).compactMap { task in
				guard let id = task["id"]?.numberValue, let title = task["title"]?.stringValue else { return nil }
				return SwarmTask(id: Int(id), title: title, worker: task["worker"]?.stringValue, status: SwarmTaskStatus(rawValue: task["status"]?.stringValue ?? "") ?? .pending)
			},
			queenThinking: value["queen"]?.stringValue == "thinking",
			lastPostSeq: Int(value["lastPostSeq"]?.numberValue ?? 0),
			landings: (value["landings"]?.arrayValue ?? []).compactMap(readSwarmLanding).reversed(),
			earlier: (value["earlier"]?.arrayValue ?? []).compactMap { entry -> EarlierSwarm? in
				guard let id = entry["swarmId"]?.stringValue else { return nil }
				return EarlierSwarm(swarmId: id, startedAt: entry["startedAt"]?.numberValue ?? 0)
			}.reversed()
		)
	}

	private static func readSwarmLanding(_ value: JSONValue) -> SwarmLanding? {
		guard let id = value["id"]?.stringValue, let worker = value["worker"]?.stringValue,
		      let kind = SwarmLanding.Kind(rawValue: value["kind"]?.stringValue ?? "") else { return nil }
		let files = (value["files"]?.arrayValue ?? []).compactMap(\.stringValue)
		return SwarmLanding(
			id: id,
			worker: worker,
			at: value["at"]?.numberValue ?? 0,
			kind: kind,
			reverted: value["reverted"]?.boolValue == true,
			verdict: SwarmVerdict(rawValue: value["verdict"]?.stringValue ?? "") ?? .none,
			files: files,
			fileCount: max(files.count, Int(value["fileCount"]?.numberValue ?? 0))
		)
	}

	static func readSwarmMemberDetail(_ value: JSONValue?) -> SwarmMemberDetail? {
		guard let value, value.isObject else { return nil }
		return SwarmMemberDetail(
			kind: SwarmMemberDetail.Kind(rawValue: value["kind"]?.stringValue ?? "") ?? .general,
			title: value["title"]?.stringValue,
			todos: (value["todos"]?.arrayValue ?? []).compactMap { todo in
				guard let content = todo["content"]?.stringValue else { return nil }
				return SwarmMemberDetail.Todo(content: content, status: SwarmTaskStatus(rawValue: todo["status"]?.stringValue ?? "") ?? .pending)
			},
			unlandedFiles: Int(value["unlandedFiles"]?.numberValue ?? 0),
			sharedPaths: value["sharedPaths"]?.arrayValue?.compactMap(\.stringValue),
			hasRecord: value["hasRecord"]?.boolValue == true
		)
	}
}

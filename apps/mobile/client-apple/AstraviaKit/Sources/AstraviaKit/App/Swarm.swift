import Foundation

/// A session's swarm as the desktop reports it (`session.swarm`): its members, their state and spend,
/// and from a desktop that serves the panel (ADR-0191) its `detail`. Without it decisions are taken on
/// the desktop and the phone can only stop the swarm.
public struct SwarmView: Equatable, Sendable {
	public enum Phase: Equatable, Sendable {
		case running
		case paused(PauseReason)
		/// The desktop asks what happens to changes that have not landed.
		case ending
		/// Over, and shown for review. Only a desktop that serves the panel reports it.
		case ended
	}

	public enum PauseReason: String, Equatable, Sendable {
		case userStop = "user-stop"
		case appRestart = "app-restart"
	}

	public var phase: Phase
	/// US dollars, the whole swarm.
	public var costTotal: Double
	/// Every member dispatched, retired ones included, in dispatch order.
	public var members: [SwarmMember]
	public var detail: SwarmDetail?

	public init(phase: Phase, costTotal: Double, members: [SwarmMember], detail: SwarmDetail? = nil) {
		self.phase = phase
		self.costTotal = costTotal
		self.members = members
		self.detail = detail
	}
}

public struct SwarmMember: Equatable, Sendable, Identifiable {
	/// Board name without the `@`.
	public var name: String
	/// Dispatch order from 0; picks the member's colour and never changes.
	public var colorIndex: Int
	public var state: SwarmMemberState
	public var todo: SwarmTodo?
	public var costTotal: Double
	public var detail: SwarmMemberDetail?

	public var id: String { name }

	public init(name: String, colorIndex: Int, state: SwarmMemberState, todo: SwarmTodo? = nil, costTotal: Double = 0, detail: SwarmMemberDetail? = nil) {
		self.detail = detail
		self.name = name
		self.colorIndex = colorIndex
		self.state = state
		self.todo = todo
		self.costTotal = costTotal
	}
}

public struct SwarmTodo: Equatable, Sendable {
	public var done: Int
	public var total: Int

	public init(done: Int, total: Int) {
		self.done = done
		self.total = total
	}

	/// 0…1 for a progress bar.
	public var fraction: Double { total > 0 ? min(1, Double(done) / Double(total)) : 0 }
}

/// docs/swarm/ui.md「状态」. `since` is the desktop's clock, in epoch milliseconds.
public enum SwarmMemberState: Equatable, Sendable {
	case working(retry: SwarmRetry?)
	case waiting(SwarmWait, since: Double)
	case idle
	case queued
	case blocked(SwarmBlock)
	case retired
	/// The whole swarm is paused; the member keeps its changes.
	case paused

	/// How the member's bee is drawn.
	public var bee: SwarmBeeState {
		switch self {
		case .working: .working
		case .waiting: .waiting
		case .idle: .idle
		case .queued: .queued
		case .blocked: .blocked
		case .retired: .retired
		case .paused: .paused
		}
	}
}

public struct SwarmRetry: Equatable, Sendable {
	public var used: Int
	public var max: Int

	public init(used: Int, max: Int) {
		self.used = used
		self.max = max
	}
}

public enum SwarmWait: Equatable, Sendable {
	/// A background command, by the label the worker gave it, e.g. `claude -p`.
	case command(String)
	case browser
}

public enum SwarmBlock: Equatable, Sendable {
	case syncConflict(files: Int)
	case requestFailed
}

public enum SwarmBeeState: String, Equatable, Sendable, CaseIterable {
	case working, waiting, idle, queued, blocked, retired, paused
}

// MARK: - What the phone shows

extension SwarmView {
	/// Bees on the card; the rest are counted as「+N」.
	public static let cardBees = 8

	/// Members that have not retired, in roster order: working, waiting, blocked, queued, idle,
	/// dispatch order within each; then the retired ones in dispatch order.
	public var roster: (active: [SwarmMember], retired: [SwarmMember]) {
		let order = members.sorted { ($0.state.rosterRank, $0.colorIndex) < ($1.state.rosterRank, $1.colorIndex) }
		return (order.filter { $0.state != .retired }, order.filter { $0.state == .retired })
	}

	/// The card's row of bees and how many more there are. In an ended swarm everyone has retired and stays in the row.
	public var cardRow: (bees: [SwarmMember], more: Int) {
		let active = phase == .ended ? dispatched : roster.active
		return (Array(active.prefix(Self.cardBees)), max(0, active.count - Self.cardBees))
	}

	/// Workers that have not retired.
	public var workerCount: Int { members.count(where: { $0.state != .retired }) }

	/// Working or waiting.
	public var busyCount: Int {
		members.count(where: {
			switch $0.state {
			case .working, .waiting: true
			default: false
			}
		})
	}

	public var blockedCount: Int {
		members.count(where: { if case .blocked = $0.state { true } else { false } })
	}

	/// Not over: it can still be acted on.
	public var isLive: Bool { phase != .ended }

	/// Only a running swarm has anything to stop; the desktop turns the session's stop into a pause.
	public var canStop: Bool { phase == .running }

	/// The card's one line, e.g.「3 个在忙 · 1 个受阻 · $1.27」or「已暂停 · 4 个工蜂 · 改动都还在 · $1.27」.
	public var summary: String {
		var parts: [String]
		switch phase {
		case .running:
			parts = []
			if busyCount > 0 { parts.append(L10n.Swarm.busy(busyCount)) }
			if blockedCount > 0 { parts.append(L10n.Swarm.blocked(blockedCount)) }
			if parts.isEmpty { parts.append(L10n.Swarm.workers(workerCount)) }
		case .paused:
			parts = [L10n.Swarm.pausedSummary(workerCount)]
		case .ending:
			parts = [L10n.Swarm.workers(workerCount)]
		case .ended:
			return L10n.Swarm.endedSummary(members.count)
		}
		parts.append(SwarmCost.format(costTotal))
		return parts.joined(separator: " · ")
	}

	/// The card's line: how far the plan is, then who is at it.
	public var cardSummary: String {
		guard let progress = detail?.progress, progress.total > 0 else { return summary }
		return "\(L10n.Swarm.progress(progress.done, progress.total)) · \(summary)"
	}

	/// What the swarm waits for the user to decide.
	public var decision: SwarmDecision? {
		switch phase {
		case .running, .paused(.userStop), .ended: nil
		case .paused(.appRestart): .restart
		case .ending: .unlanded
		}
	}

	/// The decision in words. Without the panel it can only be taken on the desktop.
	public var notice: String? {
		switch decision {
		case .restart: detail == nil ? L10n.Swarm.noticeRestart : L10n.Swarm.decideRestart
		case .unlanded: detail == nil ? L10n.Swarm.noticeEnding : L10n.Swarm.decideUnlanded
		case nil: nil
		}
	}
}

public enum SwarmDecision: Equatable, Sendable {
	/// The desktop restarted: carry on, or end the swarm.
	case restart
	/// The swarm is ending with changes that have not landed.
	case unlanded
}

extension SwarmMemberState {
	fileprivate var rosterRank: Int {
		switch self {
		case .working: 0
		case .waiting: 1
		case .blocked: 2
		case .queued: 3
		case .idle: 4
		// Every live member shows paused while the swarm is; dispatch order alone keeps rows still.
		case .paused: 5
		case .retired: 6
		}
	}
}

/// A member's state word and the line under it.
public struct SwarmStatusText: Equatable, Sendable {
	public var state: String
	public var detail: String?

	public init(state: String, detail: String? = nil) {
		self.state = state
		self.detail = detail
	}
}

extension SwarmMember {
	public func statusText(now: Double = WallClock.nowMs()) -> SwarmStatusText {
		switch state {
		case let .working(retry):
			return SwarmStatusText(state: L10n.Swarm.working, detail: retry.map { L10n.Swarm.retry($0.used, $0.max) })
		case let .waiting(wait, since):
			let what = switch wait {
			case let .command(label): label
			case .browser: L10n.Swarm.browser
			}
			let minutes = max(0, Int((now - since) / 60_000))
			return SwarmStatusText(state: L10n.Swarm.waiting, detail: L10n.Swarm.waitingDetail(what, minutes))
		case .idle:
			return SwarmStatusText(state: L10n.Swarm.idle)
		case .queued:
			return SwarmStatusText(state: L10n.Swarm.queued)
		case .blocked(.syncConflict(let files)):
			return SwarmStatusText(state: L10n.Swarm.blockedState, detail: L10n.Swarm.syncConflict(files))
		case .blocked(.requestFailed):
			return SwarmStatusText(state: L10n.Swarm.blockedState, detail: L10n.Swarm.requestFailed)
		case .retired:
			return SwarmStatusText(state: L10n.Swarm.retired)
		case .paused:
			return SwarmStatusText(state: L10n.Swarm.paused)
		}
	}
}

public enum SwarmCost {
	public static func format(_ usd: Double) -> String { String(format: "$%.2f", usd) }
}

// MARK: - Wire

extension RemoteAPI {
	/// A `session.swarm` response or event; nil when the session has no swarm or the payload is not one.
	public static func readSwarm(_ payload: JSONValue?) -> SwarmView? {
		guard let value = payload?["swarm"], value.isObject else { return nil }
		let phase: SwarmView.Phase
		switch value["phase"]?.stringValue {
		case "running": phase = .running
		case "ending": phase = .ending
		case "ended": phase = .ended
		case "paused": phase = .paused(SwarmView.PauseReason(rawValue: value["pauseReason"]?.stringValue ?? "") ?? .userStop)
		default: return nil
		}
		let members = (value["members"]?.arrayValue ?? []).compactMap(readSwarmMember)
		return SwarmView(phase: phase, costTotal: value["costTotal"]?.numberValue ?? 0, members: members, detail: readSwarmDetail(value["detail"]))
	}

	private static func readSwarmMember(_ value: JSONValue) -> SwarmMember? {
		guard let name = value["name"]?.stringValue, !name.isEmpty else { return nil }
		let todo: SwarmTodo? = if let done = value["todo"]?["done"]?.numberValue, let total = value["todo"]?["total"]?.numberValue {
			SwarmTodo(done: Int(done), total: Int(total))
		} else {
			nil
		}
		return SwarmMember(
			name: name,
			colorIndex: Int(value["colorIndex"]?.numberValue ?? 0),
			state: readSwarmState(value["state"]),
			todo: todo,
			costTotal: value["costTotal"]?.numberValue ?? 0,
			detail: readSwarmMemberDetail(value["detail"])
		)
	}

	/// A state this phone does not know yet shows as idle rather than hiding the member.
	private static func readSwarmState(_ value: JSONValue?) -> SwarmMemberState {
		switch value?["kind"]?.stringValue {
		case "working":
			guard let used = value?["retry"]?["used"]?.numberValue, let max = value?["retry"]?["max"]?.numberValue else {
				return .working(retry: nil)
			}
			return .working(retry: SwarmRetry(used: Int(used), max: Int(max)))
		case "waiting":
			let since = value?["since"]?.numberValue ?? 0
			if value?["on"]?.stringValue == "command", let label = value?["label"]?.stringValue {
				return .waiting(.command(label), since: since)
			}
			return .waiting(.browser, since: since)
		case "queued": return .queued
		case "blocked":
			if value?["reason"]?.stringValue == "sync-conflict" {
				return .blocked(.syncConflict(files: Int(value?["files"]?.numberValue ?? 0)))
			}
			return .blocked(.requestFailed)
		case "retired": return .retired
		case "paused": return .paused
		default: return .idle
		}
	}
}

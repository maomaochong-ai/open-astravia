import Foundation

/// The status groups the work list filters by. Sessions waiting on the user's
/// answer are their own group, apart from those still running on their own.
public enum SessionStatusGroup: CaseIterable, Sendable {
	case waiting, processing, done

	public init(_ status: RemoteSessionStatus) {
		switch status {
		case .waitingInput: self = .waiting
		case .running, .thinking: self = .processing
		case .idle, .completed, .error, .aborted: self = .done
		}
	}
}

/// What the project picker chooses. A project belongs to exactly one workspace; the
/// desktop's conversations are kept per workspace, `"main"` being the default one.
public enum ProjectScope: Hashable, Sendable {
	/// Every session everywhere (Home only).
	case all
	/// Every session of one workspace (Home only).
	case space(String)
	/// The conversations of one workspace.
	case conversations(String)
	case project(String)
}

/// What the work list shows: a status group and where the sessions are.
public struct SessionFilter: Equatable, Sendable {
	public var status: SessionStatusGroup?
	public var scope: ProjectScope

	public init(status: SessionStatusGroup? = nil, scope: ProjectScope = .all) {
		self.status = status
		self.scope = scope
	}

	/// Anything narrowed down; the default state shows every session.
	public var isActive: Bool { self != SessionFilter() }

	/// `conversationCwd` tells conversations from projects; while it is unknown
	/// no session counts as a conversation.
	public func matches(_ session: RemoteSessionSummary, conversationCwd: String?) -> Bool {
		if let status, SessionStatusGroup(session.status) != status { return false }
		switch scope {
		case .all: return true
		case let .space(id): return session.spaceId == id
		case let .conversations(id): return session.projectCwd == conversationCwd && session.spaceId == id
		case let .project(cwd): return session.projectCwd == cwd
		}
	}

	/// Filtered and ordered for display: pinned sessions first (newest pin on top),
	/// then those waiting on the user, then newest first.
	public func apply(_ sessions: [RemoteSessionSummary], conversationCwd: String?) -> [RemoteSessionSummary] {
		SessionFilter.ordered(sessions.filter { matches($0, conversationCwd: conversationCwd) })
	}

	public static func ordered(_ sessions: [RemoteSessionSummary]) -> [RemoteSessionSummary] {
		sessions.sorted { a, b in
			if a.pinnedAt != b.pinnedAt {
				guard let aPin = a.pinnedAt else { return false }
				guard let bPin = b.pinnedAt else { return true }
				return aPin > bPin
			}
			let aWaiting = a.status == .waitingInput
			let bWaiting = b.status == .waitingInput
			if aWaiting != bWaiting { return aWaiting }
			return a.updatedAt > b.updatedAt
		}
	}
}

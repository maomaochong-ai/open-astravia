import Foundation

/// Something a session did that is worth telling a user who is not looking.
public struct SessionAlert: Equatable, Sendable {
	public enum Kind: String, Equatable, Sendable {
		/// The desktop asked a question and waits for an answer.
		case needsInput
		/// A turn ran to its end.
		case finished
		case failed
	}

	public var sessionId: String
	public var title: String
	public var kind: Kind
	/// The question being asked, when `needsInput` and it is known.
	public var detail: String?
	/// Which paired computer the session belongs to, so a notification opens that computer.
	public var desktopKey: String?
	/// The computer's display name, shown when several desktops can notify.
	public var desktopName: String?

	public init(sessionId: String, title: String, kind: Kind, detail: String? = nil, desktopKey: String? = nil, desktopName: String? = nil) {
		self.sessionId = sessionId
		self.title = title
		self.kind = kind
		self.detail = detail
		self.desktopKey = desktopKey
		self.desktopName = desktopName
	}
}

/// What the Live Activity shows: how many sessions are busy, which one leads and
/// what else is going on; once nothing is busy, how the last one ended.
/// `nonisolated` because ActivityKit encodes it off the main actor.
nonisolated public struct LiveDigest: Codable, Hashable, Sendable {
	nonisolated public struct Headline: Codable, Hashable, Sendable {
		public var sessionId: String
		public var title: String
		/// The project it works in; nil for a plain conversation.
		public var project: String?
		public var waiting: Bool
		/// When the session became busy, in ms since 1970; the activity counts up from it.
		public var since: Double
		/// The question it waits on, when it can be answered with one tap.
		public var question: LiveQuestion?
		/// The choice just tapped on the activity, while it is on its way to the desktop.
		public var answering: String?

		public init(sessionId: String, title: String, project: String? = nil, waiting: Bool, since: Double, question: LiveQuestion? = nil, answering: String? = nil) {
			self.sessionId = sessionId
			self.title = title
			self.project = project
			self.waiting = waiting
			self.since = since
			self.question = question
			self.answering = answering
		}
	}

	/// A busy session listed under the one that leads.
	nonisolated public struct Other: Codable, Hashable, Sendable {
		public var title: String
		public var waiting: Bool

		public init(title: String, waiting: Bool) {
			self.title = title
			self.waiting = waiting
		}
	}

	/// The session that was last to stop being busy.
	nonisolated public struct Ended: Codable, Hashable, Sendable {
		public enum Outcome: String, Codable, Hashable, Sendable {
			case finished, failed, stopped
		}

		public var sessionId: String
		public var title: String
		public var project: String?
		public var outcome: Outcome
		/// How long it was busy, in ms.
		public var took: Double

		public init(sessionId: String, title: String, project: String? = nil, outcome: Outcome, took: Double) {
			self.sessionId = sessionId
			self.title = title
			self.project = project
			self.outcome = outcome
			self.took = took
		}
	}

	/// As many other sessions as the Lock Screen has lines for.
	public static let maxOthers = 2

	public var waiting: Int
	public var running: Int
	/// Nil once nothing is busy.
	public var headline: Headline?
	/// The next ones after the headline, at most `maxOthers`.
	public var others: [Other]
	/// Only once nothing is busy, and when an end was seen.
	public var ended: Ended?

	public init(waiting: Int, running: Int, headline: Headline?, others: [Other] = [], ended: Ended? = nil) {
		self.waiting = waiting
		self.running = running
		self.headline = headline
		self.others = others
		self.ended = ended
	}

	public var busy: Bool { headline != nil }

	/// The busy sessions that `headline` and `others` leave out.
	public var hidden: Int { max(0, waiting + running - 1 - others.count) }

	public static let idle = LiveDigest(waiting: 0, running: 0, headline: nil)
}

/// Where session news reaches the user outside the app: notifications, the icon
/// badge and the Live Activity.
public protocol SessionSignals: AnyObject {
	/// A session changed while the app was not in front.
	func alert(_ alert: SessionAlert)
	/// Takes back what was said about `sessionId`: it was opened, or its question closed.
	func withdraw(_ sessionId: String)
	/// Desktop-aware withdrawal for signals that keep a separate notification per computer.
	func withdraw(_ sessionId: String, desktopKey: String?)
	/// The busy sessions as they are now; `active` is whether the app is in front.
	func show(_ digest: LiveDigest, active: Bool)
}

public extension SessionSignals {
	/// Desktop-aware withdrawal for signals that keep a separate notification per computer.
	func withdraw(_ sessionId: String, desktopKey: String?) { withdraw(sessionId) }
}

/// A question the Live Activity offers as buttons: one question, one choice
/// among a few options. Anything else is answered in the app.
nonisolated public struct LiveQuestion: Codable, Hashable, Sendable {
	/// As many buttons as fit side by side on the Lock Screen.
	public static let maxOptions = 3
	/// ActivityKit caps the whole state at 4 KB, so long texts are cut.
	static let maxQuestion = 160
	static let maxOption = 40

	public var requestId: String
	/// The question as the desktop asked it, which the answer must name.
	public var question: String
	/// What the activity shows, cut to fit.
	public var text: String
	public var options: [String]

	public init?(_ request: RemoteQuestionRequest) {
		guard request.questions.count == 1, let item = request.questions.first, !item.multiSelect,
		      (1 ... Self.maxOptions).contains(item.options.count),
		      item.options.allSatisfy({ $0.label.count <= Self.maxOption })
		else { return nil }
		requestId = request.requestId
		question = item.question
		text = String(item.question.prefix(Self.maxQuestion))
		options = item.options.map(\.label)
	}
}

/// Follows session statuses between two looks at the list: which changes deserve
/// a notification, and what the Live Activity should show.
public struct SessionWatch {
	/// When each busy session was first seen busy.
	private var busySince: [String: Double] = [:]
	private var lastEnded: (session: RemoteSessionSummary, outcome: LiveDigest.Ended.Outcome, took: Double)?
	/// ActivityKit caps the whole state at 4 KB, so long titles are cut.
	private static let maxTitle = 80

	public init() {}

	/// The alerts for sessions whose status changed from `old` to `new`. Sessions
	/// seen for the first time raise none: a list restored from the cache or a
	/// first fetch would otherwise announce everything at once.
	public mutating func update(from old: [RemoteSessionSummary], to new: [RemoteSessionSummary], now: Double = WallClock.nowMs(), desktopKey: String? = nil, desktopName: String? = nil, question: (String) -> String? = { _ in nil }) -> [SessionAlert] {
		let before = Dictionary(old.map { ($0.id, $0.status) }, uniquingKeysWith: { first, _ in first })
		var alerts: [SessionAlert] = []
		var nextSince: [String: Double] = [:]
		for session in new {
			if session.status.isActive {
				nextSince[session.id] = busySince[session.id] ?? (before[session.id]?.isActive == true ? session.updatedAt : now)
			}
			guard let previous = before[session.id], previous != session.status,
			      let kind = Self.alert(from: previous, to: session.status)
			else { continue }
			alerts.append(SessionAlert(
				sessionId: session.id,
				title: Self.title(session),
				kind: kind,
				detail: kind == .needsInput ? question(session.id) : nil,
				desktopKey: desktopKey,
				desktopName: desktopName
			))
		}
		let ended = new.filter { busySince[$0.id] != nil && !$0.status.isActive }
		if let last = ended.max(by: { $0.updatedAt < $1.updatedAt }), let since = busySince[last.id] {
			lastEnded = (last, Self.outcome(from: before[last.id], to: last.status), max(0, now - since))
		}
		busySince = nextSince
		return alerts
	}

	/// `question` gives a waiting session's open question, when it is known;
	/// `conversationCwd` tells conversations, which have no project to name, from projects.
	public func digest(_ sessions: [RemoteSessionSummary], conversationCwd: String? = nil, question: (String) -> RemoteQuestionRequest? = { _ in nil }) -> LiveDigest {
		func project(_ session: RemoteSessionSummary) -> String? {
			session.projectCwd == conversationCwd || session.projectName.isEmpty ? nil : Self.cut(session.projectName)
		}
		let recent: (RemoteSessionSummary, RemoteSessionSummary) -> Bool = { $0.updatedAt > $1.updatedAt }
		let waiting = sessions.filter { $0.status == .waitingInput }.sorted(by: recent)
		let running = sessions.filter { $0.status.isActive && $0.status != .waitingInput }.sorted(by: recent)
		let busy = waiting + running
		guard let lead = busy.first else {
			return LiveDigest(waiting: 0, running: 0, headline: nil, ended: lastEnded.map { session, outcome, took in
				LiveDigest.Ended(sessionId: session.id, title: Self.cut(Self.title(session)), project: project(session), outcome: outcome, took: took)
			})
		}
		return LiveDigest(
			waiting: waiting.count,
			running: running.count,
			headline: LiveDigest.Headline(
				sessionId: lead.id,
				title: Self.cut(Self.title(lead)),
				project: project(lead),
				waiting: lead.status == .waitingInput,
				since: busySince[lead.id] ?? lead.updatedAt,
				question: lead.status == .waitingInput ? question(lead.id).flatMap(LiveQuestion.init) : nil
			),
			others: busy.dropFirst().prefix(LiveDigest.maxOthers).map {
				LiveDigest.Other(title: Self.cut(Self.title($0)), waiting: $0.status == .waitingInput)
			}
		)
	}

	private static func cut(_ text: String) -> String { String(text.prefix(maxTitle)) }

	/// Idle right after a turn is a finish seen late; idle after a question means it was withdrawn.
	private static func outcome(from previous: RemoteSessionStatus?, to next: RemoteSessionStatus) -> LiveDigest.Ended.Outcome {
		switch next {
		case .error: .failed
		case .aborted: .stopped
		case .idle where previous == .waitingInput: .stopped
		default: .finished
		}
	}

	private static func alert(from previous: RemoteSessionStatus, to next: RemoteSessionStatus) -> SessionAlert.Kind? {
		switch next {
		case .waitingInput: return .needsInput
		case .error: return .failed
		case .completed: return previous.isActive ? .finished : nil
		// A turn that ended between two list refreshes reads as idle; a question
		// withdrawn without a turn running goes back to idle too, and is not news.
		case .idle: return previous.isActive && previous != .waitingInput ? .finished : nil
		// Stopped on purpose, here or on the desktop.
		case .aborted, .running, .thinking: return nil
		}
	}

	private static func title(_ session: RemoteSessionSummary) -> String {
		let title = session.title.trimmingCharacters(in: .whitespacesAndNewlines)
		if !title.isEmpty { return title }
		let preview = session.preview?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
		return preview.isEmpty ? L10n.Home.untitled : String(preview.prefix(60))
	}
}

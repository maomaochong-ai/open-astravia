import Foundation
import Observation

/// What the open swarm panel shows and does for one session (ADR-0191). It lives as long as the panel
/// does: the board is read when the panel opens and followed only while it is up.
@Observable
public final class SwarmPanelModel {
	public enum EndChoice: String, Sendable { case land, discard }

	/// How an action ended, for the panel to say so or ask on.
	public enum Outcome: Equatable, Sendable { case done, needsChoice, failed }

	static let boardPage = 40

	public let sessionId: String
	@ObservationIgnored private let app: AppModel
	/// The earlier swarm being looked back at; nil for the session's latest.
	public private(set) var pickedId: String?
	private var picked: SwarmView?
	public private(set) var board = SwarmBoard()
	/// The last read of the board or of an earlier swarm did not come through.
	public private(set) var loadFailed = false
	public private(set) var loadingOlder = false
	public private(set) var acting = false
	/// The swarm `board` belongs to.
	@ObservationIgnored private var boardId: String?
	@ObservationIgnored private var syncing = false

	public init(app: AppModel, sessionId: String) {
		self.app = app
		self.sessionId = sessionId
	}

	/// The session's latest swarm.
	public var latest: SwarmView? { app.swarms[sessionId] }

	/// The swarm on screen; nil while an earlier one is on its way.
	public var shown: SwarmView? { pickedId == nil ? latest : picked }

	/// An ended swarm is only looked at.
	public var readOnly: Bool { pickedId != nil || latest?.isLive != true }

	public var canAct: Bool { !readOnly && !acting && app.online }

	/// Shows an earlier swarm, or the latest with nil.
	public func pick(_ swarmId: String?) async {
		guard swarmId != pickedId else { return }
		pickedId = swarmId
		picked = nil
		loadFailed = false
		guard let swarmId else { return }
		do {
			let view = RemoteAPI.readSwarm(try await app.requestSwarm(.swarmEarlier, payload: ["swarmId": .string(swarmId)], sessionId: sessionId))
			guard pickedId == swarmId else { return }
			picked = view
			loadFailed = view == nil
		} catch {
			if pickedId == swarmId { loadFailed = true }
		}
	}

	/// Tries again what did not come through.
	public func retry() async {
		if let id = pickedId, picked == nil {
			pickedId = nil
			await pick(id)
		}
		await syncBoard()
	}

	/// Reads the board up to its newest post: the last page first, then whatever came after it.
	public func syncBoard() async {
		guard !syncing else { return }
		syncing = true
		defer { syncing = false }
		while let view = shown, let detail = view.detail {
			if boardId != detail.swarmId {
				boardId = detail.swarmId
				board = SwarmBoard()
			}
			board.follow(view)
			guard !board.loaded || board.last < detail.lastPostSeq else { return }
			var query: [String: JSONValue] = ["limit": .number(Double(Self.boardPage))]
			if board.loaded { query["afterSeq"] = .number(Double(board.last)) }
			guard let page = await boardPage(detail.swarmId, query) else { return }
			// Another swarm was picked meanwhile: start over with that one.
			guard shown?.detail?.swarmId == detail.swarmId else { continue }
			if board.loaded {
				// Nothing past what is here, whatever the count said.
				guard page.last != nil else { return }
				let before = board.last
				board.addNewer(page, in: shown ?? view)
				// A page that leaves the board where it was cannot close the gap: ask no more.
				guard board.last > before else { return }
			} else {
				board.open(page)
			}
		}
	}

	public func loadOlder() async {
		guard board.hasOlder, !loadingOlder, let first = board.first, let swarmId = boardId else { return }
		loadingOlder = true
		defer { loadingOlder = false }
		let query: [String: JSONValue] = ["limit": .number(Double(Self.boardPage)), "beforeSeq": .number(Double(first))]
		guard let page = await boardPage(swarmId, query), boardId == swarmId, board.first == first else { return }
		board.addOlder(page)
	}

	private func boardPage(_ swarmId: String, _ query: [String: JSONValue]) async -> SwarmBoardPage? {
		var payload = query
		payload["swarmId"] = .string(swarmId)
		do {
			let page = RemoteAPI.readSwarmBoardPage(try await app.requestSwarm(.swarmBoard, payload: .object(payload), sessionId: sessionId))
			loadFailed = false
			return page
		} catch {
			loadFailed = true
			return nil
		}
	}

	/// The queen's first message to a worker; nil when there is none or it did not come through.
	public func brief(_ worker: String) async -> String? {
		guard let swarmId = shown?.detail?.swarmId else { return nil }
		let payload: JSONValue = ["swarmId": .string(swarmId), "worker": .string(worker), "limit": 1]
		return try? await app.requestSwarm(.swarmRecord, payload: payload, sessionId: sessionId)?["brief"]?.stringValue
	}

	/// A worker's own conversation in the swarm on screen; nil before it has started.
	public func record(_ worker: String) -> SwarmRecordModel? {
		guard let view = shown, let swarmId = view.detail?.swarmId, view.member(worker)?.detail?.hasRecord == true else { return nil }
		return SwarmRecordModel(app: app, sessionId: sessionId, swarmId: swarmId, worker: worker)
	}

	// MARK: Actions

	/// The chat's stop button: the queen's turn ends and every worker pauses.
	public func pause() async {
		guard canAct else { return }
		acting = true
		defer { acting = false }
		await app.abort(sessionId)
	}

	public func resume() async -> Outcome { await act(["kind": "continue"]) }

	/// Without a choice, answers `needsChoice` when changes have not landed.
	public func end(_ choice: EndChoice? = nil) async -> Outcome {
		var payload: [String: JSONValue] = ["kind": "end"]
		if let choice { payload["unlanded"] = .string(choice.rawValue) }
		return await act(payload)
	}

	/// Undoes a landing, or brings discarded changes back.
	public func revert(_ landing: SwarmLanding) async -> Outcome {
		await act(["kind": landing.kind == .landed ? "undo_landing" : "restore_discard", "landingId": .string(landing.id)])
	}

	private func act(_ payload: [String: JSONValue]) async -> Outcome {
		guard canAct else { return .failed }
		acting = true
		defer { acting = false }
		do {
			let result = try await app.requestSwarm(.swarmAction, payload: .object(payload), sessionId: sessionId)
			switch result?["outcome"]?.stringValue {
			case "done": return .done
			case "needs_choice": return .needsChoice
			default: return .failed
			}
		} catch {
			return .failed
		}
	}
}

/// A worker's own conversation, read-only.
@Observable
public final class SwarmRecordModel: Identifiable {
	static let page = 40

	public let worker: String
	@ObservationIgnored private let app: AppModel
	@ObservationIgnored private let sessionId: String
	@ObservationIgnored private let swarmId: String
	public private(set) var items: [TranscriptItem] = []
	public private(set) var hasOlder = false
	public private(set) var loaded = false
	public private(set) var failed = false
	public private(set) var loadingOlder = false

	init(app: AppModel, sessionId: String, swarmId: String, worker: String) {
		self.app = app
		self.sessionId = sessionId
		self.swarmId = swarmId
		self.worker = worker
	}

	/// The worker is at it, so its record is still being written.
	public var live: Bool {
		guard let view = app.swarms[sessionId], view.detail?.swarmId == swarmId, view.isLive else { return false }
		return if case .working = view.member(worker)?.state { true } else { false }
	}

	/// Reads the newest page, keeping the older ones already here.
	public func refresh() async {
		guard let page = await read(before: nil) else { return }
		if let first = page.items.first, let index = items.firstIndex(where: { $0.id == first.id }) {
			let next = Array(items[..<index]) + page.items
			if next != items { items = next }
			if index == 0 { hasOlder = page.hasOlder }
		} else {
			items = page.items
			hasOlder = page.hasOlder
		}
		loaded = true
	}

	public func loadOlder() async {
		guard hasOlder, !loadingOlder, let first = items.first else { return }
		loadingOlder = true
		defer { loadingOlder = false }
		guard let page = await read(before: first.id), items.first?.id == first.id else { return }
		items = page.items + items
		hasOlder = page.hasOlder
	}

	private func read(before: String?) async -> (items: [TranscriptItem], hasOlder: Bool)? {
		var payload: [String: JSONValue] = ["swarmId": .string(swarmId), "worker": .string(worker), "limit": .number(Double(Self.page))]
		if let before { payload["before"] = .string(before) }
		do {
			let result = try await app.requestSwarm(.swarmRecord, payload: .object(payload), sessionId: sessionId)
			let entries = RemoteAPI.readTranscriptEntries(result)
			let state = TranscriptReducer.reduce(.empty, .older(entries: entries, hasOlder: result?["hasMore"]?.boolValue == true))
			failed = false
			return (state.items.map(Self.readable), state.hasOlder)
		} catch {
			failed = true
			return nil
		}
	}

	private static func readable(_ item: TranscriptItem) -> TranscriptItem {
		guard case let .user(id, text, at, attachments) = item else { return item }
		return .user(id: id, text: SwarmEnvelope.readable(text), at: at, attachments: attachments)
	}
}

extension AppModel {
	/// The entries of a chat's More menu. The swarm's is there only once the session has run one.
	public func panels(for sessionId: String) -> [SessionPanel] {
		SessionPanel.allCases.filter { $0 != .swarm || swarms[sessionId]?.detail != nil }
	}
}

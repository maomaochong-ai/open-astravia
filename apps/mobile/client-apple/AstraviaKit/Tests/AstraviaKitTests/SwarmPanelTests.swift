import Foundation
import Testing
@testable import AstraviaKit

private func detailed(_ id: String = "s-2", phase: String = "running", lastPostSeq: Int = 0, queen: String = "standby", workers: [String: String] = ["api": "working", "ui": "idle"], earlier: [JSONValue] = []) -> JSONValue {
	let members = workers.keys.sorted().enumerated().map { index, name -> JSONValue in
		["name": .string(name), "colorIndex": .number(Double(index)), "state": ["kind": .string(workers[name]!)], "costTotal": 0,
		 "detail": ["kind": "general", "title": "work", "todos": [["content": "one", "status": "done"]], "unlandedFiles": 2, "hasRecord": true, "unfinished": false]]
	}
	return ["swarm": [
		"phase": .string(phase), "costTotal": 1, "members": .array(members),
		"detail": [
			"swarmId": .string(id), "startedAt": 1_000, "goal": "ship it", "queen": .string(queen), "lastPostSeq": .number(Double(lastPostSeq)),
			"tasks": [
				["id": 1, "title": "a", "worker": "api", "status": "done"],
				["id": 2, "title": "b", "worker": .null, "status": "in_progress"],
				["id": 3, "title": "c", "worker": .null, "status": "cancelled"],
			],
			"landings": [
				["id": "l1", "worker": "api", "at": 1, "kind": "landed", "reverted": false, "verdict": "verified", "files": ["a.ts"], "fileCount": 3],
				["id": "l2", "worker": "ui", "at": 2, "kind": "discarded", "reverted": true, "verdict": "none", "files": [], "fileCount": 1],
			],
			"earlier": .array(earlier),
		],
	]]
}

private func message(_ seq: Int, _ from: String = "coordinator", to: [String] = ["api"], intent: String = "question", text: String = "hi") -> JSONValue {
	["kind": "message", "seq": .number(Double(seq)), "at": 1, "from": .string(from), "to": .array(to.map(JSONValue.string)), "intent": .string(intent), "text": .string(text)]
}

private func page(_ posts: [JSONValue], first: Int?, last: Int?, more: Bool = false) -> JSONValue {
	let range: JSONValue = first.flatMap { first in last.map { ["first": .number(Double(first)), "last": .number(Double($0))] } } ?? .null
	return ["posts": .array(posts), "range": range, "hasMore": .bool(more)]
}

@Suite(.serialized) struct SwarmDetailTests {
	@Test func readsThePanelsPartOfTheSwarm() throws {
		let view = try #require(RemoteAPI.readSwarm(detailed(earlier: [["swarmId": "s-0", "startedAt": 1], ["swarmId": "s-1", "startedAt": 2]])))
		let detail = try #require(view.detail)
		#expect(detail.goal == "ship it")
		#expect(detail.tasks.map(\.status) == [.done, .inProgress, .cancelled])
		#expect(detail.progress == SwarmTodo(done: 1, total: 2), "a cancelled task no longer counts")
		#expect(detail.landings.map(\.id) == ["l2", "l1"], "newest first")
		#expect(detail.landings[1].fileCount == 3)
		#expect(detail.earlier.map(\.swarmId) == ["s-1", "s-0"])
		#expect(view.member("api")?.detail?.todos.count == 1)
		#expect(view.unlandedFiles == 4)
		#expect(!view.sharesFolder)
	}

	@Test func anEndedSwarmIsKeptForReviewOnly() throws {
		let view = try #require(RemoteAPI.readSwarm(detailed(phase: "ended", workers: ["api": "retired"])))
		#expect(!view.isLive && !view.canStop && view.decision == nil)
		#expect(view.hive.map(\.id) == [swarmQueenId, "api"], "its workers stay in their cells")
		#expect(view.cardRow.bees.map(\.name) == ["api"], "and on the card")
	}

	@Test func asksForDecisionsHereWhenTheDesktopServesThePanel() throws {
		L10n.pin(language: "zh-Hans")
		defer { L10n.pin(language: nil) }
		let view = try #require(RemoteAPI.readSwarm(detailed(phase: "ending")))
		#expect(view.decision == .unlanded)
		#expect(view.notice == "蜂群要结束了，未落地的改动需要你来决定")
		#expect(view.cardSummary.hasPrefix("已完成 1 / 2 · "))
	}

	@Test func readsPostEnvelopesAsPeopleWould() {
		L10n.pin(language: "en")
		defer { L10n.pin(language: nil) }
		let text = "<board_post seq=\"3\" from=\"@coordinator\" intent=\"question\">\nline 1\nline 2\n</board_post>"
		#expect(SwarmEnvelope.readable(text) == "Queen · Asked · #3\nline 1\nline 2")
		#expect(SwarmEnvelope.readable("plain <b>") == "plain <b>")
	}
}

@Suite struct SwarmHiveTests {
	@Test func fillsRingsClockwiseWithoutSharingCells() {
		#expect((0 ..< 6).map { SwarmHive.cell(dispatchIndex: $0) } == [HexCell(q: 1, r: -1), HexCell(q: 1, r: 0), HexCell(q: 0, r: 1), HexCell(q: -1, r: 1), HexCell(q: -1, r: 0), HexCell(q: 0, r: -1)])
		#expect(SwarmHive.cell(dispatchIndex: 6) == HexCell(q: 2, r: -2))
		#expect(Set((0 ..< 36).map { SwarmHive.cell(dispatchIndex: $0) }).count == 36)
		#expect([5, 6, 17, 18].map { SwarmHive.ring(dispatchIndex: $0) } == [1, 2, 2, 3])
		#expect(HexCell(q: 0, r: 0).isNextTo(HexCell(q: 1, r: -1)))
		#expect(!HexCell(q: 1, r: -1).isNextTo(HexCell(q: -1, r: 1)))
	}

	@Test func keepsItsSizeUntilAThirdRingIsNeeded() {
		func radius(_ last: Int?) -> Double { SwarmHive.radius(width: 390, height: .infinity, lastIndex: last, margin: 12, limit: 56) }
		#expect(radius(nil) == radius(17))
		#expect(radius(18) < radius(17))
	}

	@Test func aRetiredWorkersCellStaysEmpty() throws {
		let view = try #require(RemoteAPI.readSwarm(detailed(workers: ["api": "retired", "ui": "working"])))
		#expect(view.hive.map(\.id) == [swarmQueenId, "ui"])
		#expect(view.hive[1].cell == SwarmHive.cell(dispatchIndex: 1))
	}
}

@Suite struct SwarmBoardTests {
	private func view(_ queen: String = "standby", _ workers: [String: String]) throws -> SwarmView {
		try #require(RemoteAPI.readSwarm(detailed(queen: queen, workers: workers)))
	}

	@Test func readsPostsAndSkipsOnesItDoesNotKnow() {
		let read = RemoteAPI.readSwarmBoardPage(page([
			message(1),
			["kind": "event", "seq": 2, "at": 1, "event": "landed", "worker": "api", "files": 2, "verdict": "outdated"],
			["kind": "event", "seq": 3, "at": 1, "event": "danced", "worker": "api"],
		], first: 1, last: 4))
		#expect(read.posts.map(\.seq) == [1, 2])
		#expect(read.posts[1].body == .event(.landed(files: 2, .outdated), worker: "api"))
		#expect(read.posts.map(\.recordWorker) == ["api", "api"])
		#expect(read.last == 4, "paging goes by the range, hidden posts included")
	}

	@Test func aCallLastsUntilItsTargetStartsOnIt() throws {
		var board = SwarmBoard()
		board.open(SwarmBoardPage(posts: [], first: nil, last: nil, hasMore: false))
		let idle = try view("standby", ["api": "idle"])
		board.addNewer(RemoteAPI.readSwarmBoardPage(page([message(1)], first: 1, last: 1)), in: idle)
		board.follow(idle)
		#expect(board.callouts.map(\.to) == ["api"])
		board.follow(try view("standby", ["api": "working"]))
		#expect(board.callouts.isEmpty)
	}

	@Test func aBusyTargetFinishesItsTurnFirst() throws {
		var board = SwarmBoard()
		board.open(SwarmBoardPage(posts: [], first: nil, last: nil, hasMore: false))
		let busy = try view("standby", ["api": "working"])
		board.addNewer(RemoteAPI.readSwarmBoardPage(page([message(1)], first: 1, last: 1)), in: busy)
		board.follow(busy)
		#expect(board.callouts.count == 1)
		board.follow(try view("standby", ["api": "idle"]))
		#expect(board.callouts.count == 1)
		board.follow(busy)
		#expect(board.callouts.isEmpty)
	}
}

/// The panel against a scripted desktop.
@Suite(.serialized) struct SwarmPanelModelTests {
	private final class Desktop {
		var connection: RemoteConnection?
		var requests: [(method: RemoteRequestMethod, payload: JSONValue?)] = []
		var swarm = detailed(lastPostSeq: 3)
		var answers: [RemoteRequestMethod: (JSONValue?) -> JSONValue?] = [:]

		func sent(_ method: RemoteRequestMethod) -> [JSONValue?] { requests.filter { $0.method == method }.map(\.payload) }

		func push(_ payload: JSONValue) throws {
			swarm = payload
			_ = try connection?.emitEvent(.sessionSwarm, payload: payload, sessionId: "s1")
		}
	}

	private func open(_ script: Desktop, detail: Bool = true) async throws -> (AppModel, FakeDesktop) {
		let desktop = FakeDesktop()
		desktop.onHello = { _ in .approve }
		desktop.onRequest = { connection, request in
			script.connection = connection
			script.requests.append((request.method, request.payload))
			switch request.method {
			case .sessionList:
				try? connection.respond(requestId: request.requestId, success: true, payload: ["sessions": [
					["id": "s1", "projectCwd": "/repo", "projectName": "repo", "title": "蜂群", "updatedAt": 1, "status": "idle", "live": false],
				]])
				_ = try? connection.emitEvent(.deviceStatus, payload: ["deviceName": "Mac", "lanEndpoints": [], "relayEnabled": false, "runningSessionCount": 0, "swarm": true, "swarmDetail": .bool(detail)])
			case .sessionSwarm:
				try? connection.respond(requestId: request.requestId, success: true, payload: script.swarm)
			default:
				if let answer = script.answers[request.method] {
					if let payload = answer(request.payload) {
						try? connection.respond(requestId: request.requestId, success: true, payload: payload)
					} else {
						try? connection.respond(requestId: request.requestId, success: false, error: RemoteError(code: .internalError, message: "read failed", retryable: true))
					}
				} else {
					try? connection.respond(requestId: request.requestId, success: true, payload: [:])
				}
			}
		}
		let model = AppModel(platform: .memory(createTransport: desktop.createTransport))
		model.start()
		let invite = PairingURI.build(RemotePairingInvite(pairingId: "pair-1234567890abcdef", mobileSecret: "secret-1234567890abcdef", desktopIdentityKey: desktop.identityKey, desktopName: "Mac", lanEndpoints: ["192.168.1.20:43117"]))
		#expect(await model.pairWithCode(invite))
		#expect(await eventually { model.sessions.map(\.id) == ["s1"] && model.link.desktop != nil })
		await model.openSession("s1")
		#expect(await eventually { model.swarms["s1"] != nil })
		return (model, desktop)
	}

	@Test func aDesktopWithoutThePanelIsNeverAskedForIt() async throws {
		let script = Desktop()
		script.swarm = ["swarm": ["phase": "running", "costTotal": 0, "members": []]]
		let (model, desktop) = try await open(script, detail: false)
		defer { withExtendedLifetime(desktop) {} }
		#expect(script.sent(.sessionSwarm).allSatisfy { $0?["detail"] == nil })
		let panel = SwarmPanelModel(app: model, sessionId: "s1")
		await panel.syncBoard()
		#expect(await panel.end() == .failed)
		#expect(script.sent(.swarmBoard).isEmpty && script.sent(.swarmAction).isEmpty)
		#expect(model.panels(for: "s1") == [.files])
	}

	@Test func readsTheBoardThenOnlyWhatIsNewAndPagesBack() async throws {
		let script = Desktop()
		script.answers[.swarmBoard] = { query in
			if query?["beforeSeq"]?.numberValue == 2 { return page([message(1)], first: 1, last: 1) }
			if query?["afterSeq"]?.numberValue == 3 { return page([message(5)], first: 4, last: 5) }
			return page([message(2), message(3)], first: 2, last: 3, more: true)
		}
		let (model, desktop) = try await open(script)
		defer { withExtendedLifetime(desktop) {} }
		#expect(script.sent(.sessionSwarm).last??["detail"]?.boolValue == true)
		#expect(model.panels(for: "s1") == [.files, .swarm])
		let panel = SwarmPanelModel(app: model, sessionId: "s1")
		await panel.syncBoard()
		#expect(panel.board.posts.map(\.seq) == [2, 3])
		#expect(panel.board.callouts.isEmpty, "history calls nobody")
		await panel.syncBoard()
		#expect(script.sent(.swarmBoard).count == 1, "nothing new, nothing asked")

		try script.push(detailed(lastPostSeq: 5))
		#expect(await eventually { model.swarms["s1"]?.detail?.lastPostSeq == 5 })
		await panel.syncBoard()
		await panel.loadOlder()
		#expect(panel.board.posts.map(\.seq) == [1, 2, 3, 5])
		#expect(!panel.board.hasOlder)
		#expect(panel.board.callouts.map(\.seq) == [5])
	}

	@Test func stopsAskingWhenAPageDoesNotMoveTheBoardForward() async throws {
		let script = Desktop()
		var pages = 0
		script.answers[.swarmBoard] = { _ in
			pages += 1
			// A malformed page that keeps answering the same range must not spin forever.
			if pages > 5 { return page([], first: nil, last: nil) }
			return page([message(1)], first: 1, last: 1)
		}
		let (model, desktop) = try await open(script)
		defer { withExtendedLifetime(desktop) {} }
		let panel = SwarmPanelModel(app: model, sessionId: "s1")
		await panel.syncBoard()
		#expect(pages == 2, "one page opens the board, one follow-up does not advance it, and then it stops")
		#expect(panel.board.posts.map(\.seq) == [1])
	}

	@Test func saysSoWhenTheBoardDoesNotComeThroughAndTriesAgain() async throws {
		let script = Desktop()
		script.answers[.swarmBoard] = { _ in nil }
		let (model, desktop) = try await open(script)
		defer { withExtendedLifetime(desktop) {} }
		let panel = SwarmPanelModel(app: model, sessionId: "s1")
		await panel.syncBoard()
		#expect(panel.loadFailed && !panel.board.loaded)
		script.answers[.swarmBoard] = { _ in page([message(3)], first: 3, last: 3) }
		await panel.retry()
		#expect(!panel.loadFailed && panel.board.posts.count == 1)
	}

	@Test func looksBackAtAnEarlierSwarmWithoutActingOnIt() async throws {
		let script = Desktop()
		script.swarm = detailed(earlier: [["swarmId": "s-1", "startedAt": 1]])
		script.answers[.swarmEarlier] = { _ in detailed("s-1", phase: "ended") }
		let (model, desktop) = try await open(script)
		defer { withExtendedLifetime(desktop) {} }
		let panel = SwarmPanelModel(app: model, sessionId: "s1")
		#expect(panel.canAct)
		await panel.pick("s-1")
		#expect(panel.shown?.detail?.swarmId == "s-1")
		#expect(panel.readOnly)
		#expect(await panel.end() == .failed)
		#expect(script.sent(.swarmAction).isEmpty)
		await panel.pick(nil)
		#expect(panel.shown?.detail?.swarmId == "s-2" && panel.canAct)
	}

	@Test func asksWhatToDoWithUnlandedChangesBeforeEnding() async throws {
		let script = Desktop()
		script.answers[.swarmAction] = { payload in ["outcome": payload?["unlanded"] == nil ? "needs_choice" : "done"] }
		let (model, desktop) = try await open(script)
		defer { withExtendedLifetime(desktop) {} }
		let panel = SwarmPanelModel(app: model, sessionId: "s1")
		#expect(await panel.end() == .needsChoice)
		#expect(await panel.end(.discard) == .done)
		#expect(script.sent(.swarmAction).last??["unlanded"]?.stringValue == "discard")
		let landing = try #require(panel.shown?.detail?.landings.last)
		_ = await panel.revert(landing)
		#expect(script.sent(.swarmAction).last??["kind"]?.stringValue == "undo_landing")
		#expect(script.sent(.swarmAction).last??["landingId"]?.stringValue == "l1")
		script.answers[.swarmAction] = { _ in ["outcome": "refused"] }
		#expect(await panel.resume() == .failed)
	}

	@Test func aRecordKeepsItsOlderPagesWhenRefreshed() async throws {
		let script = Desktop()
		func entry(_ id: String) -> JSONValue { ["id": .string(id), "kind": "user", "text": .string(id), "at": 1] }
		script.answers[.swarmRecord] = { query in
			if query?["before"]?.stringValue == "e3" { return ["brief": .null, "entries": [entry("e1"), entry("e2")], "hasMore": false] }
			return ["brief": "do it", "entries": [entry("e3"), entry("e4")], "hasMore": true]
		}
		let (model, desktop) = try await open(script)
		defer { withExtendedLifetime(desktop) {} }
		let panel = SwarmPanelModel(app: model, sessionId: "s1")
		#expect(await panel.brief("api") == "do it")
		let record = try #require(panel.record("api"))
		#expect(record.live)
		await record.refresh()
		#expect(record.items.map(\.id) == ["e3", "e4"] && record.hasOlder)
		await record.loadOlder()
		await record.refresh()
		#expect(record.items.map(\.id) == ["e1", "e2", "e3", "e4"])
		#expect(!record.hasOlder)
	}
}

import Foundation
import Testing
@testable import AstraviaKit

private func member(_ name: String, _ index: Int, _ state: JSONValue, todo: JSONValue? = nil, cost: Double = 0) -> JSONValue {
	var value: [String: JSONValue] = ["name": .string(name), "colorIndex": .number(Double(index)), "state": state, "costTotal": .number(cost)]
	if let todo { value["todo"] = todo }
	return .object(value)
}

private func swarmPayload(_ phase: String, reason: String? = nil, cost: Double = 0, _ members: [JSONValue]) -> JSONValue {
	var value: [String: JSONValue] = ["phase": .string(phase), "costTotal": .number(cost), "members": .array(members)]
	if let reason { value["pauseReason"] = .string(reason) }
	return ["swarm": .object(value)]
}

private func swarmView(_ members: [SwarmMember], phase: SwarmView.Phase = .running, cost: Double = 0) -> SwarmView {
	SwarmView(phase: phase, costTotal: cost, members: members)
}

@Suite struct SwarmPayloadTests {
	@Test func readsEveryStateTheDesktopSends() throws {
		let read = try #require(RemoteAPI.readSwarm(swarmPayload("running", cost: 1.27, [
			member("api", 0, ["kind": "working", "retry": ["used": 1, "max": 2]], todo: ["done": 2, "total": 5], cost: 0.4),
			member("ui", 1, ["kind": "waiting", "on": "command", "label": "claude -p", "since": 1_000]),
			member("docs", 2, ["kind": "waiting", "on": "browser", "since": 2_000]),
			member("merge", 3, ["kind": "blocked", "reason": "sync-conflict", "files": 2]),
			member("fetch", 4, ["kind": "blocked", "reason": "request-failed"]),
			member("lint", 5, ["kind": "working"]),
			member("old", 6, ["kind": "retired"]),
			member("next", 7, ["kind": "queued"]),
			member("rest", 8, ["kind": "idle"]),
		])))
		#expect(read.phase == .running)
		#expect(read.costTotal == 1.27)
		#expect(read.members.map(\.state) == [
			.working(retry: SwarmRetry(used: 1, max: 2)),
			.waiting(.command("claude -p"), since: 1_000),
			.waiting(.browser, since: 2_000),
			.blocked(.syncConflict(files: 2)),
			.blocked(.requestFailed),
			.working(retry: nil),
			.retired,
			.queued,
			.idle,
		])
		#expect(read.members[0].todo == SwarmTodo(done: 2, total: 5))
		#expect(read.members[0].costTotal == 0.4)
		#expect(read.members[1].todo == nil)
	}

	@Test func readsWhyASwarmPaused() {
		#expect(RemoteAPI.readSwarm(swarmPayload("paused", reason: "user-stop", []))?.phase == .paused(.userStop))
		#expect(RemoteAPI.readSwarm(swarmPayload("paused", reason: "app-restart", []))?.phase == .paused(.appRestart))
		#expect(RemoteAPI.readSwarm(swarmPayload("ending", []))?.phase == .ending)
	}

	@Test func showsWhatItCanOfAPayloadFromANewerDesktop() throws {
		let read = try #require(RemoteAPI.readSwarm(swarmPayload("running", [
			member("api", 0, ["kind": "dancing"]),
			["colorIndex": 1, "state": ["kind": "idle"]],
		])))
		#expect(read.members.map(\.name) == ["api"], "a member without a name is dropped")
		#expect(read.members[0].state == .idle, "a state this phone does not know shows as idle")
		#expect(RemoteAPI.readSwarm(swarmPayload("exploding", [])) == nil)
		#expect(RemoteAPI.readSwarm(["swarm": .null]) == nil)
		#expect(RemoteAPI.readSwarm(nil) == nil)
	}

	@Test func shipsTheMethodEventAndCapabilityByTheirWireNames() {
		#expect(RemoteRequestMethod(rawValue: "session.swarm") == .sessionSwarm)
		#expect(RemoteEventName(rawValue: "session.swarm") == .sessionSwarm)
		let base: [String: JSONValue] = ["deviceName": "Mac", "lanEndpoints": [], "relayEnabled": true, "runningSessionCount": 0]
		var serves = base
		serves["swarm"] = true
		#expect(RemoteAPI.readDeviceStatus(.object(serves))?.swarm == true)
		#expect(RemoteAPI.readDeviceStatus(.object(base))?.swarm == false)
	}
}

@Suite(.serialized) struct SwarmCardTests {
	init() { L10n.pin(language: "en") }

	@Test func ordersTheRosterByStateThenDispatchAndSinksRetiredMembers() {
		let swarm = swarmView([
			SwarmMember(name: "idle", colorIndex: 0, state: .idle),
			SwarmMember(name: "old", colorIndex: 1, state: .retired),
			SwarmMember(name: "late", colorIndex: 6, state: .working(retry: nil)),
			SwarmMember(name: "queued", colorIndex: 2, state: .queued),
			SwarmMember(name: "stuck", colorIndex: 3, state: .blocked(.requestFailed)),
			SwarmMember(name: "early", colorIndex: 4, state: .working(retry: nil)),
			SwarmMember(name: "waits", colorIndex: 5, state: .waiting(.browser, since: 0)),
			SwarmMember(name: "gone", colorIndex: 7, state: .retired),
		])
		#expect(swarm.roster.active.map(\.name) == ["early", "late", "waits", "stuck", "queued", "idle"])
		#expect(swarm.roster.retired.map(\.name) == ["old", "gone"])
	}

	@Test func keepsDispatchOrderWhilePaused() {
		let swarm = swarmView([
			SwarmMember(name: "b", colorIndex: 1, state: .paused),
			SwarmMember(name: "a", colorIndex: 0, state: .paused),
		], phase: .paused(.userStop))
		#expect(swarm.roster.active.map(\.name) == ["a", "b"])
	}

	@Test func showsEightBeesAndCountsTheRest() {
		let members = (0..<11).map { SwarmMember(name: "w\($0)", colorIndex: $0, state: .working(retry: nil)) }
			+ [SwarmMember(name: "old", colorIndex: 11, state: .retired)]
		let row = swarmView(members).cardRow
		#expect(row.bees.map(\.name) == (0..<8).map { "w\($0)" })
		#expect(row.more == 3, "retired members are not counted")
		#expect(swarmView(Array(members.prefix(3))).cardRow.more == 0)
	}

	@Test func summarisesWhoIsBusyOrBlockedAndTheSpend() {
		defer { L10n.pin(language: nil) }
		let members = [
			SwarmMember(name: "a", colorIndex: 0, state: .working(retry: nil)),
			SwarmMember(name: "b", colorIndex: 1, state: .waiting(.command("npm test"), since: 0)),
			SwarmMember(name: "c", colorIndex: 2, state: .blocked(.syncConflict(files: 1))),
			SwarmMember(name: "d", colorIndex: 3, state: .idle),
			SwarmMember(name: "e", colorIndex: 4, state: .retired),
		]
		#expect(swarmView(members, cost: 1.27).summary == "2 busy · 1 blocked · $1.27")
		#expect(swarmView([members[3], members[4]], cost: 0.5).summary == "1 worker · $0.50", "nothing busy or blocked says how many there are")
		#expect(swarmView(members, phase: .paused(.userStop), cost: 3).summary == "Paused · 4 workers · all changes kept · $3.00")
		#expect(swarmView(members, phase: .ending).summary == "4 workers · $0.00")
		L10n.pin(language: "zh-Hans")
		#expect(swarmView(members, cost: 1.27).summary == "2 个在忙 · 1 个受阻 · $1.27")
		#expect(swarmView(members, phase: .paused(.appRestart), cost: 3).summary == "已暂停 · 4 个工蜂 · 改动都还在 · $3.00")
	}

	@Test func sendsDecisionsToTheComputerAndStopsOnlyARunningSwarm() {
		defer { L10n.pin(language: nil) }
		#expect(swarmView([]).notice == nil)
		#expect(swarmView([], phase: .paused(.userStop)).notice == nil, "a stop from the phone is not a decision")
		#expect(swarmView([], phase: .paused(.appRestart)).notice == L10n.Swarm.noticeRestart)
		#expect(swarmView([], phase: .ending).notice == L10n.Swarm.noticeEnding)
		L10n.pin(language: "zh-Hans")
		#expect(swarmView([], phase: .ending).notice == "未落地的改动需要你来决定，请到电脑上处理")

		#expect(swarmView([]).canStop)
		#expect(!swarmView([], phase: .paused(.userStop)).canStop)
		#expect(!swarmView([], phase: .ending).canStop)
	}

	@Test func describesEachMembersStateWithItsDetail() {
		defer { L10n.pin(language: nil) }
		let now = 30 * 60_000.0
		func text(_ state: SwarmMemberState) -> SwarmStatusText {
			SwarmMember(name: "api", colorIndex: 0, state: state).statusText(now: now)
		}
		#expect(text(.working(retry: nil)) == SwarmStatusText(state: "Working"))
		#expect(text(.working(retry: SwarmRetry(used: 1, max: 2))) == SwarmStatusText(state: "Working", detail: "Retry 1/2"))
		#expect(text(.waiting(.command("claude -p"), since: now - 12 * 60_000 - 59_000)) == SwarmStatusText(state: "Waiting", detail: "claude -p · 12 min"))
		#expect(text(.waiting(.browser, since: now + 5_000)) == SwarmStatusText(state: "Waiting", detail: "Browser · 0 min"), "a desktop clock ahead of the phone never shows negative minutes")
		#expect(text(.blocked(.syncConflict(files: 2))) == SwarmStatusText(state: "Blocked", detail: "Sync conflict · 2 files"))
		#expect(text(.blocked(.requestFailed)) == SwarmStatusText(state: "Blocked", detail: "Request failed"))
		#expect(text(.queued) == SwarmStatusText(state: "Queued"))
		#expect(text(.idle) == SwarmStatusText(state: "Idle"))
		#expect(text(.retired) == SwarmStatusText(state: "Retired"))
		#expect(text(.paused) == SwarmStatusText(state: "Paused"))
		L10n.pin(language: "zh-Hans")
		#expect(text(.waiting(.command("claude -p"), since: now - 12 * 60_000)) == SwarmStatusText(state: "等待中", detail: "claude -p · 12 分"))
		#expect(text(.blocked(.syncConflict(files: 2))) == SwarmStatusText(state: "受阻", detail: "同步冲突 · 2 个文件"))
		#expect(text(.working(retry: SwarmRetry(used: 1, max: 2))) == SwarmStatusText(state: "工作中", detail: "重试 1/2"))
	}

	@Test func showsTodoProgressAsAFraction() {
		#expect(SwarmTodo(done: 2, total: 5).fraction == 0.4)
		#expect(SwarmTodo(done: 0, total: 0).fraction == 0)
		#expect(SwarmTodo(done: 7, total: 5).fraction == 1)
	}
}

@Suite struct PixelBeeTests {
	private func cells(_ spans: [PixelSpan]) -> Set<String> {
		Set(spans.flatMap { span in
			(0..<span.width).flatMap { dx in (0..<span.height).map { dy in "\(span.x + dx),\(span.y + dy)" } }
		})
	}

	@Test func drawsEveryPixelOfTheSharedSpriteOnce() {
		let bee = PixelBee.worker
		let drawn = (bee.wingUp + bee.body).flatMap(\.spans)
		let source = PixelBee.data.sprites.worker.layers.values.flatMap(\.self)
		#expect(drawn.count == source.count)
		#expect(!bee.wingDown.isEmpty)
		#expect(bee.body.allSatisfy { group in group.spans.allSatisfy { !($0.x >= 8 && $0.y <= 6) } }, "the raised wing is never part of the body")
	}

	@Test func drawsARimOnlyOutsideTheBee() {
		let bee = PixelBee.worker
		let up = cells((bee.wingUp + bee.body).flatMap(\.spans))
		let down = cells((bee.wingDown + bee.body).flatMap(\.spans))
		#expect(!bee.rimUp.isEmpty)
		#expect(cells(bee.rimUp).isDisjoint(with: up))
		#expect(cells(bee.rimDown).isDisjoint(with: down))
	}

	@Test func givesWorkersTheSixteenPaletteColoursInDispatchOrder() {
		#expect(PixelBee.palette.count == 16)
		#expect(Set(PixelBee.palette.map { "\($0.red),\($0.green),\($0.blue)" }).count == 16)
		#expect(PixelBee.color(dispatchIndex: 0) == PixelColor(hex: "#EC3B62"))
		#expect(PixelBee.color(dispatchIndex: 16) == PixelBee.color(dispatchIndex: 0))
		#expect(PixelBee.retiredColor == PixelColor(hex: "#8A8F98"))
	}

	@Test func marksEachStateWithAStillFrameAndBadge() {
		let working = PixelBee.drawing(.working, dispatchIndex: 2)
		#expect(working.wingRaised && working.badge == nil && working.opacity == 1)
		#expect(working.color == PixelBee.color(dispatchIndex: 2))

		#expect(PixelBee.drawing(.waiting, dispatchIndex: 0).badge == PixelBeeBadge(glyph: .waitA, tone: .foreground, backdrop: true))
		#expect(PixelBee.drawing(.blocked, dispatchIndex: 0).badge == PixelBeeBadge(glyph: .blocked, tone: .destructive, backdrop: true))
		let idle = PixelBee.drawing(.idle, dispatchIndex: 0)
		#expect(!idle.wingRaised && idle.badge == PixelBeeBadge(glyph: .idle, tone: .muted, backdrop: false))
		let paused = PixelBee.drawing(.paused, dispatchIndex: 0)
		#expect(!paused.wingRaised && paused.badge?.glyph == .paused)
		#expect(PixelBee.drawing(.queued, dispatchIndex: 0).opacity == 0.38)
		let retired = PixelBee.drawing(.retired, dispatchIndex: 3)
		#expect(retired.color == PixelBee.retiredColor && retired.opacity == 0.55 && retired.badge == nil)
	}

	@Test func readsGlyphsFromTheirFiveByFiveGrids() {
		#expect(PixelBee.glyph(.blocked).map { "\($0.x),\($0.y)" } == ["2,0", "2,1", "2,2", "2,4"])
		for glyph in PixelBeeGlyph.allCases {
			#expect(PixelBee.glyph(glyph).allSatisfy { (0..<5).contains($0.x) && (0..<5).contains($0.y) })
		}
	}
}

/// The phone against a scripted desktop that does or does not report swarms.
@Suite(.serialized) struct AppModelSwarmTests {
	private final class Desktop {
		var connection: RemoteConnection?
		var methods: [RemoteRequestMethod] = []
		var payload: JSONValue = swarmPayload("running", cost: 0.3, [member("api", 0, ["kind": "working"])])
	}

	private func pairedModel(serves: Bool, desktop script: Desktop) async throws -> (AppModel, FakeDesktop) {
		let desktop = FakeDesktop()
		desktop.onHello = { _ in .approve }
		desktop.onRequest = { connection, request in
			script.connection = connection
			script.methods.append(request.method)
			switch request.method {
			case .sessionList:
				var status: [String: JSONValue] = ["deviceName": "MacBook Pro", "lanEndpoints": [], "relayEnabled": false, "runningSessionCount": 0]
				if serves { status["swarm"] = true }
				try? connection.respond(requestId: request.requestId, success: true, payload: ["sessions": [
					["id": "s1", "projectCwd": "/repo", "projectName": "repo", "title": "蜂群", "updatedAt": 1, "status": "idle", "live": false],
				]])
				_ = try? connection.emitEvent(.deviceStatus, payload: .object(status))
			case .sessionSwarm:
				try? connection.respond(requestId: request.requestId, success: true, payload: script.payload)
			default:
				try? connection.respond(requestId: request.requestId, success: true, payload: [:])
			}
		}
		let model = AppModel(platform: .memory(createTransport: desktop.createTransport))
		model.start()
		let invite = PairingURI.build(RemotePairingInvite(pairingId: "pair-1234567890abcdef", mobileSecret: "secret-1234567890abcdef", desktopIdentityKey: desktop.identityKey, desktopName: "MacBook Pro", lanEndpoints: ["192.168.1.20:43117"]))
		#expect(await model.pairWithCode(invite))
		#expect(await eventually { model.sessions.map(\.id) == ["s1"] && model.link.desktop != nil })
		return (model, desktop)
	}

	@Test func neverAsksADesktopThatDoesNotReportSwarms() async throws {
		let script = Desktop()
		let (model, desktop) = try await pairedModel(serves: false, desktop: script)
		defer { withExtendedLifetime(desktop) {} }
		await model.openSession("s1")
		await sleep(ms: 100)
		#expect(!script.methods.contains(.sessionSwarm))
		_ = try? script.connection?.emitEvent(.sessionSwarm, payload: script.payload, sessionId: "s1")
		await sleep(ms: 100)
		#expect(model.swarms["s1"] == nil, "what a desktop pushes without declaring it is not taken")
	}

	@Test func readsTheSwarmWhenASessionOpensAndFollowsItUntilItEnds() async throws {
		let script = Desktop()
		let (model, desktop) = try await pairedModel(serves: true, desktop: script)
		defer { withExtendedLifetime(desktop) {} }
		await model.openSession("s1")
		#expect(await eventually { model.swarms["s1"]?.members.map(\.name) == ["api"] })

		_ = try script.connection?.emitEvent(.sessionSwarm, payload: swarmPayload("paused", reason: "app-restart", cost: 2, [member("api", 0, ["kind": "paused"])]), sessionId: "s1")
		#expect(await eventually { model.swarms["s1"]?.phase == .paused(.appRestart) })
		#expect(model.swarms["s1"]?.notice != nil)

		_ = try script.connection?.emitEvent(.sessionSwarm, payload: ["swarm": .null], sessionId: "s1")
		#expect(await eventually { model.swarms["s1"] == nil })
	}
}

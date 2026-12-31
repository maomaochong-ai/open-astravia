import Foundation
import Testing
@testable import AstraviaKit

@Suite struct TranscriptReducerTests {
	func run(_ actions: [TranscriptAction], from initial: TranscriptState = .empty) -> TranscriptState {
		actions.reduce(initial, TranscriptReducer.reduce)
	}

	func assistant(_ item: TranscriptItem?) -> AssistantTurn? {
		if case let .assistant(turn) = item { return turn }
		return nil
	}

	@Test func loadsHistory() {
		let state = run([.history(entries: [
			.user(id: "u1", text: "帮我整理", at: 1),
			.assistant(id: "a1", text: "好的", thinking: "先搜索", toolCalls: [RemoteToolCallSummary(toolCallId: "t1", toolName: "web_search", args: "{}", result: "ok")], at: nil, error: nil),
			.marker(id: "m1", text: "上下文已压缩", at: nil),
		], state: RemoteSessionState(status: .idle))])
		#expect(state.loaded)
		#expect(state.items.count == 3)
		#expect(assistant(state.items[1])?.tools.first?.status == .done)
		#expect(assistant(state.items[1])?.thinking == "先搜索")
	}

	@Test func streamsIntoOneBubbleThenFinalizes() {
		let state = run([
			.message(.user(text: "hi", at: 1)),
			.state(RemoteSessionState(status: .running)),
			.message(.thinkingDelta("想")),
			.message(.assistantDelta("你")),
			.message(.assistantDelta("好")),
			.message(.turnEnd(at: 2)),
			.state(RemoteSessionState(status: .completed)),
		])
		#expect(state.items.count == 2)
		let turn = assistant(state.items[1])
		#expect(turn?.text == "你好")
		#expect(turn?.thinking == "想")
		#expect(turn?.streaming == false)
	}

	@Test func keepsThisPhonesAttachmentsWhenHistoryIsRefetched() {
		let photo = TranscriptAttachment(kind: .image, name: "photo-1.jpg")
		let sent = run([.localUser(text: "看这张图", at: 1, attachments: [photo])])
		let refetched = run([.history(entries: [
			.user(id: "u0", text: "更早的", at: 0),
			.user(id: "u1", text: "看这张图", at: 1),
		], state: RemoteSessionState(status: .running))], from: sent)
		#expect(refetched.items.map(\.id) == ["u0", "u1"])
		if case let .user(_, _, _, attachments) = refetched.items[1] { #expect(attachments == [photo]) } else { Issue.record("expected the user message") }
		if case let .user(_, _, _, attachments) = refetched.items[0] { #expect(attachments.isEmpty) }
	}

	@Test func replacesTheOptimisticLocalBubble() {
		let state = run([.localUser(text: "同样的话", at: 1), .message(.user(text: "同样的话", at: 2))])
		#expect(state.items.count == 1)
		#expect(state.items.first?.at == 2)
	}

	@Test func withdrawsAnOptimisticPromptThatNeverWentOut() {
		let idle = RemoteSessionState(status: .idle)
		let sent = run([.state(idle), .localUser(text: "帮我写周报", at: 5), .state(RemoteSessionState(status: .running))])
		#expect(sent.sessionState.status == .running)
		let withdrawn = run([.withdrawLocalUser(text: "帮我写周报", at: 5, state: idle)], from: sent)
		#expect(withdrawn.items.isEmpty)
		#expect(withdrawn.sessionState.status == .idle)
		// Once the desktop's own copy took its place, nothing is taken back.
		let echoed = run([.localUser(text: "你好", at: 7), .message(.user(text: "你好", at: 9)), .state(RemoteSessionState(status: .running))])
		let kept = run([.withdrawLocalUser(text: "你好", at: 7, state: RemoteSessionState(status: .idle))], from: echoed)
		#expect(kept.items.count == 1)
		#expect(kept.sessionState.status == .running)
	}

	@Test func tracksToolCardsThroughTheirPhases() {
		let base = run([
			.state(RemoteSessionState(status: .running)),
			.tool(RemoteToolEvent(toolCallId: "t1", toolName: "web_search", phase: .generating)),
			.tool(RemoteToolEvent(toolCallId: "t1", toolName: "web_search", phase: .started, args: #"{"q":"x"}"#)),
			.tool(RemoteToolEvent(toolCallId: "t1", toolName: "web_search", phase: .updated, result: "partial")),
			.tool(RemoteToolEvent(toolCallId: "t2", toolName: "read", phase: .started)),
		])
		let streaming = assistant(base.items.first)
		#expect(streaming?.tools.map(\.status) == [.running, .running])
		#expect(streaming?.tools.first?.args == #"{"q":"x"}"#)
		#expect(streaming?.tools.first?.result == "partial")
		let done = run([
			.tool(RemoteToolEvent(toolCallId: "t1", toolName: "web_search", phase: .completed, result: "200 OK", durationMs: 12)),
			.tool(RemoteToolEvent(toolCallId: "t2", toolName: "read", phase: .failed, result: "ENOENT")),
			.message(.assistantDelta("done")),
			.state(RemoteSessionState(status: .completed)),
		], from: base)
		let finished = assistant(done.items.first)
		#expect(finished?.tools.map(\.status) == [.done, .failed])
		#expect(finished?.tools.first?.durationMs == 12)
		#expect(finished?.streaming == false)
	}

	/// A run is many replies of the model but ends in one `turn_end`: kept as one reply, all its
	/// text piled up below all its tools while it streamed.
	@Test func wordsAfterAToolCallStartTheNextReply() {
		let state = run([
			.state(RemoteSessionState(status: .running)),
			.message(.assistantDelta("先看看")),
			.tool(RemoteToolEvent(toolCallId: "t1", toolName: "read", phase: .started)),
			.tool(RemoteToolEvent(toolCallId: "t2", toolName: "read", phase: .started)),
			.message(.thinkingDelta("明白了")),
			.message(.assistantDelta("现在改")),
			.tool(RemoteToolEvent(toolCallId: "t3", toolName: "edit", phase: .started)),
			.tool(RemoteToolEvent(toolCallId: "t2", toolName: "read", phase: .completed, result: "late")),
			.message(.assistantDelta("改好了")),
		])
		let replies = state.items.compactMap(assistant)
		#expect(replies.map(\.text) == ["先看看", "现在改", "改好了"])
		#expect(replies.map { $0.tools.map(\.toolCallId) } == [["t1", "t2"], ["t3"], []])
		#expect(replies.map(\.streaming) == [false, false, true])
		#expect(replies[0].tools[1].result == "late", "a late result finds its call")
		#expect(replies[1].thinking == "明白了")
	}

	@Test func surfacesAndClearsAPendingQuestion() {
		let request = RemoteQuestionRequest(requestId: "q1", questions: [RemoteQuestionItem(question: "继续？", header: "确认", options: [RemoteQuestionOption(label: "是", description: "")], multiSelect: false)])
		let asked = run([.state(RemoteSessionState(status: .running)), .question(request)])
		#expect(asked.pendingQuestion?.requestId == "q1")
		#expect(asked.sessionState.status == .waitingInput)
		let resolved = run([.questionResolved(requestId: "q1")], from: asked)
		#expect(resolved.pendingQuestion == nil)
		#expect(resolved.sessionState.status == .running)
		#expect(run([.questionResolved(requestId: "other")], from: asked).pendingQuestion?.requestId == "q1")
	}

	@Test func keepsTheModelWhenAStateEventLeavesItOut() {
		let configured = run([.state(RemoteSessionState(status: .idle, model: "GLM 5", modelKey: "zai/glm-5", thinkingLevel: "max"))])
		let later = run([
			.state(RemoteSessionState(status: .running, contextPercent: 30)),
			.state(RemoteSessionState(status: .completed)),
		], from: configured)
		#expect(later.sessionState.model == "GLM 5")
		#expect(later.sessionState.modelKey == "zai/glm-5")
		#expect(later.sessionState.thinkingLevel == "max")
		#expect(later.sessionState.contextPercent == 30)
		#expect(later.sessionState.status == .completed)
		let switched = run([.state(RemoteSessionState(status: .idle, modelKey: "anthropic/claude-fable-5-1", thinkingLevel: "high"))], from: later)
		#expect(switched.sessionState.modelKey == "anthropic/claude-fable-5-1")
	}

	@Test func showsAFailureEvenWhenTheTurnWroteNothing() {
		let failed = run([
			.localUser(text: "这是个什么项目", at: 1),
			.state(RemoteSessionState(status: .running)),
			.state(RemoteSessionState(status: .error, error: RemoteSessionError(code: "turn_failed", message: "Connection error."))),
			.state(RemoteSessionState(status: .running, detail: "retry 1/3")),
			.state(RemoteSessionState(status: .error, error: RemoteSessionError(code: "turn_failed", message: "Connection error."))),
			.message(.turnEnd(at: 3)),
			.state(RemoteSessionState(status: .completed)),
		])
		let errors = failed.items.compactMap { item -> String? in
			if case let .assistant(turn) = item { return turn.error }
			return nil
		}
		#expect(errors == ["Connection error.", "Connection error."], "each attempt is recorded; the chat merges them into one line")
		#expect(ChatTurns.build(failed.items).count == 2)
	}

	@Test func keepsAPendingQuestionWhileTheTurnReportsRunning() {
		let request = RemoteQuestionRequest(requestId: "q1", questions: [RemoteQuestionItem(question: "继续？", header: "确认", options: [RemoteQuestionOption(label: "是", description: "")], multiSelect: false)])
		let asked = run([.state(RemoteSessionState(status: .running)), .question(request)])
		let usage = run([.state(RemoteSessionState(status: .running, contextPercent: 40))], from: asked)
		#expect(usage.pendingQuestion?.requestId == "q1", "usage updates arrive while the turn waits on the answer")
		#expect(usage.sessionState.status == .waitingInput)
		#expect(usage.sessionState.contextPercent == 40)
		let aborted = run([.state(RemoteSessionState(status: .aborted))], from: usage)
		#expect(aborted.pendingQuestion == nil, "the end of the turn retires the question")
		let answered = run([.questionResolved(requestId: "q1"), .state(RemoteSessionState(status: .running))], from: usage)
		#expect(answered.pendingQuestion == nil)
		#expect(answered.sessionState.status == .running)
	}

	@Test func keepsTheMessagesReadableButStaleOnResync() {
		let state = run([.message(.user(text: "hi", at: 1)), .state(RemoteSessionState(status: .running)), .resync])
		#expect(state.items.count == 1)
		#expect(state.stale)
		#expect(state.sessionState.status == .running)
	}

	@Test func keepsEarlierMessagesWhenTheNewestPageOverlapsThem() {
		func user(_ id: String) -> RemoteTranscriptEntry { .user(id: id, text: id, at: 1) }
		let idle = RemoteSessionState(status: .idle)
		let whole = run([.history(entries: ["u1", "u2", "u3"].map(user), state: idle)])
		let page = TranscriptAction.history(entries: ["u3", "u4"].map(user), state: idle, hasOlder: true)
		let merged = run([page], from: whole)
		#expect(merged.items.map(\.id) == ["u1", "u2", "u3", "u4"])
		#expect(!merged.hasOlder, "the phone already knew nothing comes before u1")
		var cached = whole
		cached.stale = true
		#expect(run([page], from: cached).hasOlder, "a cached copy may start later than the chat does")

		let moved = run([.history(entries: ["u8", "u9"].map(user), state: idle, hasOlder: true)], from: whole)
		#expect(moved.items.map(\.id) == ["u8", "u9"], "messages are missing in between, so the old ones go")
		let rewound = run([.history(entries: [user("u1")], state: idle)], from: whole)
		#expect(rewound.items.map(\.id) == ["u1"])
	}

	@Test func attachesTheErrorToTheStreamingBubble() {
		let state = run([
			.state(RemoteSessionState(status: .running)),
			.message(.assistantDelta("部分")),
			.tool(RemoteToolEvent(toolCallId: "t1", toolName: "bash", phase: .started)),
			.state(RemoteSessionState(status: .error, error: RemoteSessionError(code: "internal_error", message: "boom"))),
		])
		#expect(assistant(state.items.first)?.error == "boom")
		#expect(assistant(state.items.first)?.tools.first?.status == .failed)
	}

	@Test func continuesAPartialReplyFromAMidTurnHistorySnapshot() {
		let state = run([
			.history(entries: [
				.user(id: "u1", text: "hi", at: 1),
				.assistant(id: "a1", text: "部分", thinking: nil, toolCalls: [], at: 2, error: nil),
			], state: RemoteSessionState(status: .running)),
			.message(.assistantDelta("回复")),
			.message(.turnEnd(at: 3)),
			.state(RemoteSessionState(status: .completed)),
		])
		#expect(state.items.count == 2)
		#expect(assistant(state.items.last)?.text == "部分回复")
		#expect(assistant(state.items.last)?.streaming == false)
		let idle = run([.history(entries: [.assistant(id: "a1", text: "完", thinking: nil, toolCalls: [], at: 2, error: nil)], state: RemoteSessionState(status: .idle))])
		#expect(assistant(idle.items.last)?.streaming == false)
	}

	@Test func dropsAnEmptyStreamingBubbleWhenTheTurnEnds() {
		let state = run([.message(.assistantDelta("")), .message(.turnEnd(at: 1))])
		#expect(state.items.isEmpty)
	}
}

@Suite struct CacheAndStoreTests {
	func session(_ id: Int) -> RemoteSessionSummary {
		RemoteSessionSummary(id: "s\(id)", projectCwd: "/conv", projectName: "对话", title: "会话 \(id)", updatedAt: Double(id), status: .idle, live: false)
	}

	func exerciseCache(_ cache: SessionCache) {
		let sessions = (1 ... 60).map(session)
		cache.saveSessions("d1", Array(sessions.prefix(10)))
		cache.saveTranscript("d1", "s1", [.user(id: "u", text: "hi", at: nil)])
		#expect(cache.loadTranscript("d1", "s1")?.count == 1)
		cache.saveSessions("d1", sessions)
		let kept = cache.loadSessions("d1")
		#expect(kept.count == SessionCacheLimit.sessions)
		#expect(kept.first?.id == "s60")
		#expect(!kept.contains { $0.id == "s1" })
		#expect(cache.loadTranscript("d1", "s1") == nil)
		cache.saveTranscript("d1", "ghost", [])
		#expect(cache.loadTranscript("d1", "ghost") == nil)
		cache.saveSessions("d2", [session(2)])
		cache.clearDesktop("d1")
		#expect(cache.loadSessions("d1").isEmpty)
		#expect(cache.loadSessions("d2").count == 1)
	}

	@Test func memoryCacheKeepsTheMostRecentAndDropsTranscripts() {
		exerciseCache(MemorySessionCache())
	}

	@Test func sqliteCacheBehavesTheSameAndSurvivesReopening() throws {
		let path = FileManager.default.temporaryDirectory.appendingPathComponent("astravia-\(UUID().uuidString).sqlite").path
		defer { try? FileManager.default.removeItem(atPath: path) }
		exerciseCache(SQLiteSessionCache(path: path))
		let cache = SQLiteSessionCache(path: path)
		let turn = AssistantTurn(id: "a", text: "**hi**", thinking: "", tools: [ToolCard(toolCallId: "t", toolName: "bash", status: .done)], streaming: false, at: 3, error: nil)
		cache.saveTranscript("d2", "s2", [.assistant(turn)])
		let reopened = SQLiteSessionCache(path: path)
		#expect(reopened.loadSessions("d2").first?.title == "会话 2")
		#expect(reopened.loadTranscript("d2", "s2") == [.assistant(turn)])
	}

	@Test func sqliteCacheLoadsTranscriptAsynchronouslyAfterBackgroundWrite() async {
		let path = FileManager.default.temporaryDirectory.appendingPathComponent("astravia-async-\(UUID().uuidString).sqlite").path
		defer { try? FileManager.default.removeItem(atPath: path) }
		let cache = SQLiteSessionCache(path: path)
		cache.saveSessions("d1", [session(1)])
		let items: [TranscriptItem] = [
			.user(id: "u1", text: "长问题", at: 1),
			.assistant(AssistantTurn(id: "a1", text: "长回复", thinking: "", tools: [], streaming: false, at: 2, error: nil)),
		]
		cache.saveTranscript("d1", "s1", items)
		let loaded = await cache.loadTranscriptAsync("d1", "s1")
		#expect(loaded == items)
	}

	@Test func pairingStorePersistsSecretsApartAndRevokesCleanly() {
		let settings = MemoryKeyValueStore()
		let secrets = MemoryKeyValueStore()
		let store = PairingStore(settings: settings, secrets: secrets)
		store.load()
		let identity = store.getIdentity()
		#expect(!store.hasCurrent)
		store.save(DesktopRecord(desktopIdentityKey: "k1", desktopName: "MacBook", pairingId: "p1", mobileSecret: "s1", lanEndpoints: ["a:1"], pairedAt: 1, lastSeenAt: 1))
		#expect(!(settings.get("astravia.desktops") ?? "").contains("s1"))
		#expect(store.getCurrent()?.mobileSecret == "s1")
		store.update("k1") {
			$0.lastEventSequence = 7
			$0.lanEndpoints = ["b:2"]
		}
		let reloaded = PairingStore(settings: settings, secrets: secrets)
		reloaded.load()
		#expect(reloaded.getIdentity().publicKey == identity.publicKey)
		#expect(reloaded.getCurrent()?.lastEventSequence == 7)
		#expect(reloaded.getCurrent()?.lanEndpoints == ["b:2"])
		reloaded.revoke("k1")
		#expect(!reloaded.hasCurrent)
		#expect(secrets.get("astravia.desktop.k1.secret") == nil)
	}
}

/// End-to-end over the fake desktop: pairing, session list, prompting with
/// streamed replies, answering a question and unpairing.
@Suite(.serialized) struct AppModelTests {
	func scriptedDesktop(recording requests: RequestLog? = nil, moreSessions: [JSONValue] = [], spaces: [JSONValue]? = nil, promptFails: Bool = false) -> FakeDesktop {
		let desktop = FakeDesktop()
		desktop.onHello = { _ in .approve }
		var sessions: [JSONValue] = [
			["id": "s1", "projectCwd": "/conv", "projectName": "对话", "title": "整理周报", "preview": "上周的", "updatedAt": 1_000, "status": "completed", "live": false],
		] + moreSessions
		var uploads = 0
		var modelKey = "anthropic/claude-fable-5-1"
		var thinkingLevel = "off"
		desktop.onRequest = { connection, request in
			requests?.entries.append(request)
			switch request.method {
			case .sessionUpload:
				uploads += 1
				try? connection.respond(requestId: request.requestId, success: true, payload: ["uploadId": .string("up-\(uploads)")])
			case .modelList where request.sessionId == "old-desktop":
				try? connection.respond(requestId: request.requestId, success: false, error: RemoteError(code: .invalidFrame, message: "unknown method", retryable: false))
			case .modelList:
				try? connection.respond(requestId: request.requestId, success: true, payload: ["models": [
					["key": "anthropic/claude-fable-5-1", "name": "Claude Fable 5.1", "provider": "anthropic", "thinkingLevels": ["off", "low", "medium", "high"], "supportsImage": true],
					["key": "zai/glm-5", "name": "GLM 5", "provider": "zai", "thinkingLevels": ["none", "high", "max"], "supportsImage": false],
				]])
			case .skillList where request.payload?["cwd"]?.stringValue == "/broken":
				try? connection.respond(requestId: request.requestId, success: false, error: RemoteError(code: .internalError, message: "scan failed", retryable: false))
			case .skillList:
				var skills: [JSONValue] = [["name": "pdf", "alias": "PDF 工具", "description": "读写 PDF", "type": "skill", "source": "builtin"]]
				if request.payload?["cwd"]?.stringValue == "/code/astravia" {
					skills.append(["name": "release", "description": "发版", "type": "scene", "source": "project"])
				}
				try? connection.respond(requestId: request.requestId, success: true, payload: ["skills": .array(skills)])
			case .sessionConfigure:
				modelKey = request.payload?["modelKey"]?.stringValue ?? modelKey
				thinkingLevel = request.payload?["thinkingLevel"]?.stringValue ?? thinkingLevel
				try? connection.respond(requestId: request.requestId, success: true, payload: ["state": ["status": "idle", "modelKey": .string(modelKey), "thinkingLevel": .string(thinkingLevel)]])
			case .sessionList:
				try? connection.respond(requestId: request.requestId, success: true, payload: ["sessions": .array(sessions)])
			case .sessionRename, .sessionPin:
				guard let index = sessions.firstIndex(where: { $0["id"]?.stringValue == request.sessionId }),
				      var fields = sessions[index].objectValue
				else {
					try? connection.respond(requestId: request.requestId, success: false, error: RemoteError(code: .notFound, message: "Desktop session was not found", retryable: false))
					return
				}
				if let title = request.payload?["title"]?.stringValue { fields["title"] = .string(title) }
				if let pinned = request.payload?["pinned"]?.boolValue { fields["pinnedAt"] = pinned ? 9_000 : nil }
				sessions[index] = .object(fields)
				try? connection.respond(requestId: request.requestId, success: true, payload: ["session": sessions[index]])
			case .sessionDelete:
				sessions.removeAll { $0["id"]?.stringValue == request.sessionId }
				try? connection.respond(requestId: request.requestId, success: true, payload: ["deleted": true])
			case .projectList:
				var project: [String: JSONValue] = ["cwd": "/code/astravia", "name": "astravia", "kind": "project", "sessionCount": 0]
				var payload: [String: JSONValue] = [:]
				if let spaces {
					project["spaceId"] = "work"
					payload["spaces"] = .array(spaces)
				}
				payload["projects"] = [["cwd": "/conv", "name": "对话", "kind": "conversation", "sessionCount": 1], .object(project)]
				try? connection.respond(requestId: request.requestId, success: true, payload: .object(payload))
			case .sessionCreate:
				let cwd = request.payload?["projectCwd"]?.stringValue ?? "/conv"
				var fields: [String: JSONValue] = ["id": "s2", "projectCwd": .string(cwd), "projectName": cwd == "/conv" ? "对话" : "astravia", "title": "", "updatedAt": 2_000, "status": "idle", "live": true]
				fields["spaceId"] = request.payload?["spaceId"]
				let created = JSONValue.object(fields)
				sessions.insert(created, at: 0)
				try? connection.respond(requestId: request.requestId, success: true, payload: ["session": created])
			case .sessionOpen:
				try? connection.respond(requestId: request.requestId, success: true, payload: ["session": sessions[0], "state": ["status": "idle"]])
			case .sessionHistory where request.sessionId == "s-paged":
				// Two pages: the newest is asked for by size alone, the older one by the entry it ends before.
				let older = request.payload?["before"]?.stringValue == "u2"
				let entry: JSONValue = older ? ["kind": "user", "id": "u1", "text": "更早的问题", "at": 1] : ["kind": "user", "id": "u2", "text": "新问题", "at": 2]
				try? connection.respond(requestId: request.requestId, success: true, payload: ["entries": [entry], "hasMore": .bool(!older), "state": ["status": "idle"]])
			case .sessionHistory:
				try? connection.respond(requestId: request.requestId, success: true, payload: ["entries": [["kind": "user", "id": "u1", "text": "旧问题", "at": 1]], "state": ["status": "idle"]])
			case .sessionPrompt where promptFails:
				try? connection.respond(requestId: request.requestId, success: false, error: RemoteError(code: .internalError, message: "prompt failed", retryable: false))
			case .sessionPrompt:
				try? connection.respond(requestId: request.requestId, success: true, payload: ["accepted": true])
				let sid = request.sessionId
				let text = request.payload?["text"]?.stringValue ?? ""
				_ = try? connection.emitEvent(.sessionMessage, payload: ["kind": "user", "text": .string(text), "at": 5], sessionId: sid)
				_ = try? connection.emitEvent(.sessionTool, payload: ["toolCallId": "t1", "toolName": "web_search", "phase": "completed", "args": #"{"q":"周报"}"#], sessionId: sid)
				_ = try? connection.emitEvent(.sessionMessage, payload: ["kind": "assistant_delta", "text": "好的，"], sessionId: sid)
				_ = try? connection.emitEvent(.sessionMessage, payload: ["kind": "assistant_delta", "text": "已完成"], sessionId: sid)
				_ = try? connection.emitEvent(.sessionInput, payload: ["kind": "question", "request": ["requestId": "q1", "questions": [["question": "要发邮件吗？", "header": "确认", "options": [["label": "发", "description": ""], ["label": "不发", "description": ""]]]]]], sessionId: sid)
			case .sessionRespond:
				try? connection.respond(requestId: request.requestId, success: true, payload: ["responded": true])
				_ = try? connection.emitEvent(.sessionMessage, payload: ["kind": "turn_end", "at": 9], sessionId: request.sessionId)
				_ = try? connection.emitEvent(.sessionState, payload: ["status": "completed"], sessionId: request.sessionId)
			default:
				try? connection.respond(requestId: request.requestId, success: true, payload: [:])
			}
		}
		return desktop
	}

	@Test func pairsPromptsAnswersAndUnpairs() async throws {
		let desktop = scriptedDesktop()
		var turnStarts = 0
		var turnEnds = 0
		var platform = AppPlatform.memory(createTransport: desktop.createTransport)
		platform.onTurnStart = { turnStarts += 1 }
		platform.onTurnEnd = { turnEnds += 1 }
		let model = AppModel(platform: platform)
		model.start()
		#expect(model.ready && !model.paired)

		let invite = PairingURI.build(RemotePairingInvite(pairingId: "pair-1234567890abcdef", mobileSecret: "secret-1234567890abcdef", desktopIdentityKey: desktop.identityKey, desktopName: "MacBook Pro", lanEndpoints: ["192.168.1.20:43117"]))
		#expect(await model.pairWithCode(invite))
		#expect(model.paired)
		#expect(model.desktop?.desktopName == "MacBook Pro")
		#expect(await eventually { model.online })
		#expect(await eventually { model.sessions.map(\.id) == ["s1"] })

		let sessionId = await model.sendPrompt(nil, "  帮我写周报 ")
		#expect(sessionId == "s2")
		#expect(await eventually { model.transcript("s2").pendingQuestion?.requestId == "q1" })
		let transcript = model.transcript("s2")
		#expect(transcript.items.count == 3, "the prompt, the reply that called the tool, the one that answered")
		if case let .assistant(turn) = transcript.items[1] {
			#expect(turn.tools.map(\.toolName) == ["web_search"])
		} else {
			Issue.record("expected the reply that called the tool")
		}
		if case let .user(_, text, at, _) = transcript.items.first {
			#expect(text == "帮我写周报")
			#expect(at == 5)
		} else {
			Issue.record("expected the desktop's user bubble")
		}
		if case let .assistant(turn) = transcript.items.last {
			#expect(turn.text == "好的，已完成")
		} else {
			Issue.record("expected an assistant turn")
		}
		#expect(model.session("s2")?.status == .waitingInput)
		#expect(model.session("s2")?.title == "帮我写周报")
		// A tool call and two text deltas follow the prompt; only the first one buzzes.
		#expect(turnStarts == 1)

		await model.respond("s2", requestId: "q1", answers: [RemoteQuestionAnswer(question: "要发邮件吗？", answers: ["发"])])
		#expect(await eventually { model.transcript("s2").sessionState.status == .completed })
		#expect(model.transcript("s2").pendingQuestion == nil)
		#expect(model.session("s2")?.status == .completed)
		#expect(turnEnds == 1)

		await model.openSession("s1")
		#expect(model.transcript("s1").items.count == 1)

		model.unpair()
		#expect(!model.paired)
		#expect(model.sessions.isEmpty)
		#expect(!model.link.isUsable)
	}

	@Test func startsANewSessionInTheChosenProjectAndRemembersTheProjects() async throws {
		let desktop = scriptedDesktop()
		let platform = AppPlatform.memory(createTransport: desktop.createTransport)
		let model = AppModel(platform: platform)
		model.start()
		let invite = PairingURI.build(RemotePairingInvite(pairingId: "pair-1234567890abcdef", mobileSecret: "secret-1234567890abcdef", desktopIdentityKey: desktop.identityKey, desktopName: "MacBook Pro", lanEndpoints: ["192.168.1.20:43117"]))
		#expect(await model.pairWithCode(invite))
		#expect(await eventually { model.projects.map(\.cwd) == ["/conv", "/code/astravia"] })
		#expect(model.conversationCwd == "/conv")

		let sessionId = await model.sendPrompt(nil, "跑一下测试", target: .project("/code/astravia"))
		#expect(sessionId == "s2")
		#expect(model.session("s2")?.projectCwd == "/code/astravia")
		#expect(await eventually { model.count(.waiting) == 1 })
		let visible = SessionFilter(scope: .project("/code/astravia")).apply(model.sessions, conversationCwd: model.conversationCwd)
		#expect(visible.map(\.id) == ["s2"])

		model.unpairKeepingData()
		let relaunched = AppModel(platform: platform)
		relaunched.start()
		#expect(relaunched.conversationCwd == "/conv", "the project list survives a relaunch before the link is up")
		relaunched.unpair()
		#expect(relaunched.projects.isEmpty)
		#expect(platform.settings.get(AppModel.projectsKeyPrefix + desktop.identityKey) == nil)
	}

	@Test func createsAProjectOnTheDesktopAndStartsASessionInIt() async throws {
		let log = RequestLog()
		let desktop = scriptedDesktop(recording: log)
		let scripted = desktop.onRequest
		desktop.onRequest = { connection, request in
			guard request.method == .projectCreate else { scripted?(connection, request); return }
			log.entries.append(request)
			let name = request.payload?["name"]?.stringValue ?? ""
			let answer: JSONValue = switch name {
			case "demo": ["status": "created", "project": ["cwd": "/code/demo", "name": "demo", "kind": "project", "sessionCount": 0, "spaceId": "work"]]
			case "a/b": ["status": "invalid_name"]
			default: ["status": "exists"]
			}
			try? connection.respond(requestId: request.requestId, success: true, payload: answer)
		}
		let platform = AppPlatform.memory(createTransport: desktop.createTransport)
		let model = await paired(desktop, platform: platform)
		#expect(await eventually { !model.projects.isEmpty })

		// An older desktop drops the link on the method, so it is never sent one.
		#expect(!model.canCreateProjects)
		#expect(await model.createProject("demo") == .failed)
		#expect(!log.entries.contains { $0.method == .projectCreate })

		let connection = try #require(desktop.onlineAcceptor())
		try connection.emitEvent(.deviceStatus, payload: ["deviceName": "Mac", "lanEndpoints": [], "relayEnabled": false, "runningSessionCount": 0, "projectCreate": true])
		#expect(await eventually { model.canCreateProjects })
		#expect(await model.createProject("taken") == .exists)
		#expect(await model.createProject("a/b") == .invalidName)
		#expect(!model.projects.contains { $0.cwd == "/code/demo" })

		let created = await model.createProject(" demo ", spaceId: "work")
		#expect(created == .created(RemoteProjectSummary(cwd: "/code/demo", name: "demo", kind: "project", sessionCount: 0, spaceId: "work")))
		#expect(log.entries.last { $0.method == .projectCreate }?.payload == ["name": "demo", "spaceId": "work"])
		#expect(model.projects.contains { $0.cwd == "/code/demo" }, "listed before the desktop is asked again")
		#expect(await model.sendPrompt(nil, "开工", target: .project("/code/demo")) != nil)
		#expect(log.entries.last { $0.method == .sessionCreate }?.payload?["projectCwd"]?.stringValue == "/code/demo")
	}

	@Test func keepsTheDesktopsWorkspacesAndStartsConversationsInTheChosenOne() async throws {
		let desktop = scriptedDesktop(spaces: [["id": "work", "name": "工作", "icon": ["kind": "solar", "value": "code"]]])
		let platform = AppPlatform.memory(createTransport: desktop.createTransport)
		let model = AppModel(platform: platform)
		model.start()
		let invite = PairingURI.build(RemotePairingInvite(pairingId: "pair-1234567890abcdef", mobileSecret: "secret-1234567890abcdef", desktopIdentityKey: desktop.identityKey, desktopName: "MacBook Pro", lanEndpoints: ["192.168.1.20:43117"]))
		#expect(await model.pairWithCode(invite))
		#expect(await eventually { model.spaces.map(\.id) == ["work"] })
		#expect(model.projects.last?.spaceId == "work")

		#expect(await model.sendPrompt(nil, "你好", target: .conversation(spaceId: "work")) == "s2")
		#expect(model.session("s2")?.spaceId == "work", "the conversation lands in the chosen workspace")

		model.unpairKeepingData()
		let relaunched = AppModel(platform: platform)
		relaunched.start()
		#expect(relaunched.workspaces.custom.map(\.name) == ["工作"], "the workspaces survive a relaunch before the link is up")
		relaunched.unpair()
		#expect(relaunched.spaces.isEmpty)
		#expect(platform.settings.get(AppModel.spacesKeyPrefix + desktop.identityKey) == nil)
	}

	@Test func uploadsAttachmentsOneByOneBeforeThePromptAndKeepsThemOnTheBubble() async throws {
		let log = RequestLog()
		let desktop = scriptedDesktop(recording: log)
		let model = AppModel(platform: .memory(createTransport: desktop.createTransport))
		model.start()
		let invite = PairingURI.build(RemotePairingInvite(pairingId: "pair-1234567890abcdef", mobileSecret: "secret-1234567890abcdef", desktopIdentityKey: desktop.identityKey, desktopName: "MacBook Pro", lanEndpoints: ["192.168.1.20:43117"]))
		#expect(await model.pairWithCode(invite))
		#expect(await eventually { model.online })

		let photo = PromptAttachment(kind: .image, name: "photo-1.jpg", mimeType: "image/jpeg", data: Data([1, 2, 3]))
		let notes = PromptAttachment(kind: .file, name: "notes.txt", mimeType: "text/plain", data: Data("hi".utf8))
		let sessionId = await model.sendPrompt(nil, "看看这些", attachments: [photo, notes])
		#expect(sessionId == "s2")
		let sent = log.entries.filter { [.sessionUpload, .sessionPrompt].contains($0.method) }
		#expect(sent.map(\.method) == [.sessionUpload, .sessionUpload, .sessionPrompt])
		#expect(sent.first?.payload?["name"]?.stringValue == "photo-1.jpg")
		#expect(sent.first?.payload?["data"]?.stringValue == Data([1, 2, 3]).base64EncodedString())
		#expect(sent.last?.payload?["attachments"] == .array([.string("up-1"), .string("up-2")]))

		// The desktop echoes the prompt without attachments; the bubble keeps what this phone sent.
		#expect(await eventually {
			if case let .user(id, _, _, attachments) = model.transcript("s2").items.first { return !id.hasPrefix("local") && attachments.count == 2 }
			return false
		})
		if case let .user(_, _, _, attachments) = model.transcript("s2").items.first {
			#expect(attachments == [TranscriptAttachment(kind: .image, name: "photo-1.jpg"), TranscriptAttachment(kind: .file, name: "notes.txt")])
		}
	}

	@Test func listsModelsAndSwitchesModelAndThinkingLevel() async throws {
		let desktop = scriptedDesktop()
		let model = AppModel(platform: .memory(createTransport: desktop.createTransport))
		model.start()
		let invite = PairingURI.build(RemotePairingInvite(pairingId: "pair-1234567890abcdef", mobileSecret: "secret-1234567890abcdef", desktopIdentityKey: desktop.identityKey, desktopName: "MacBook Pro", lanEndpoints: ["192.168.1.20:43117"]))
		#expect(await model.pairWithCode(invite))
		#expect(await eventually { model.sessions.map(\.id) == ["s1"] })

		await model.loadModels("s1")
		#expect(model.models["s1"]?.map(\.key) == ["anthropic/claude-fable-5-1", "zai/glm-5"])
		#expect(await model.configure("s1", modelKey: "zai/glm-5", thinkingLevel: "max"))
		#expect(model.transcript("s1").sessionState.modelKey == "zai/glm-5")
		#expect(model.transcript("s1").sessionState.thinkingLevel == "max")
		#expect(await model.configure("s1") == false, "nothing to change sends nothing")
		await model.loadModels("old-desktop")
		#expect(model.models["old-desktop"] == nil)
		#expect(model.lastError == nil, "a desktop without model.list leaves the title as is, without an alert")
	}

	@Test func listsSkillsPerProjectAndKeepsTheLastListWhenAFetchFails() async throws {
		let log = RequestLog()
		let desktop = scriptedDesktop(recording: log)
		let model = AppModel(platform: .memory(createTransport: desktop.createTransport))
		model.start()
		let invite = PairingURI.build(RemotePairingInvite(pairingId: "pair-1234567890abcdef", mobileSecret: "secret-1234567890abcdef", desktopIdentityKey: desktop.identityKey, desktopName: "MacBook Pro", lanEndpoints: ["192.168.1.20:43117"]))
		#expect(await model.pairWithCode(invite))
		#expect(await eventually { model.projects.count == 2 })

		#expect(model.skillCatalog(cwd: "/code/astravia").options == nil)
		await model.loadSkills(cwd: "/code/astravia")
		#expect(model.skillCatalog(cwd: "/code/astravia").options?.map(\.name) == ["pdf", "release"])
		await model.loadSkills(cwd: "/conv")
		#expect(model.skillCatalog(cwd: nil).options?.map(\.name) == ["pdf"], "the conversation root lists global skills")
		#expect(log.entries.last { $0.method == .skillList }?.payload == nil, "and does not send it as a project")
		#expect(model.skillName(SkillReference(kind: .skill, name: "pdf")) == "PDF 工具")
		#expect(model.skillName(SkillReference(kind: .skill, name: "gone")) == "gone")

		await model.loadSkills(cwd: "/broken")
		#expect(model.skillCatalog(cwd: "/broken").failed)
		#expect(model.skillCatalog(cwd: "/broken").options == nil)
		#expect(model.lastError == nil, "the picker shows the failure itself")
		#expect(model.skillCatalog(cwd: "/code/astravia").failed == false)
	}

	@Test func startsANewSessionOnTheChosenModel() async throws {
		let log = RequestLog()
		let desktop = scriptedDesktop(recording: log)
		let model = AppModel(platform: .memory(createTransport: desktop.createTransport))
		model.start()
		let invite = PairingURI.build(RemotePairingInvite(pairingId: "pair-1234567890abcdef", mobileSecret: "secret-1234567890abcdef", desktopIdentityKey: desktop.identityKey, desktopName: "MacBook Pro", lanEndpoints: ["192.168.1.20:43117"]))
		#expect(await model.pairWithCode(invite))
		#expect(await eventually { model.sessions.map(\.id) == ["s1"] })

		await model.loadNewSessionModels()
		#expect(model.newSessionModels.map(\.key) == ["anthropic/claude-fable-5-1", "zai/glm-5"])
		#expect(log.entries.last { $0.method == .modelList }?.sessionId == "s1", "borrowed from the most recent session")

		#expect(await model.sendPrompt(nil, "你好", modelKey: "zai/glm-5", thinkingLevel: "max") == "s2")
		let order = log.entries.map(\.method).filter { [.sessionCreate, .sessionConfigure, .sessionPrompt].contains($0) }
		#expect(order == [.sessionCreate, .sessionConfigure, .sessionPrompt], "model and level go out in one configure")
		#expect(log.entries.first { $0.method == .sessionConfigure }?.sessionId == "s2")
		#expect(model.transcript("s2").sessionState.modelKey == "zai/glm-5")
		#expect(model.transcript("s2").sessionState.thinkingLevel == "max")

		#expect(await model.sendPrompt(nil, "再来", target: .project("/code/astravia")) != nil)
		#expect(log.entries.count { $0.method == .sessionConfigure } == 1, "no choice leaves the desktop's defaults untouched")
	}

	@Test func remembersTheLastUsedModelPerDesktopAcrossLaunches() async throws {
		let desktop = scriptedDesktop()
		let settings = MemoryKeyValueStore()
		let platform = AppPlatform(settings: settings, secrets: MemoryKeyValueStore(), cache: MemorySessionCache(), createTransport: desktop.createTransport, deviceName: "Phone")
		let model = AppModel(platform: platform)
		model.start()
		let invite = PairingURI.build(RemotePairingInvite(pairingId: "pair-1234567890abcdef", mobileSecret: "secret-1234567890abcdef", desktopIdentityKey: desktop.identityKey, desktopName: "MacBook Pro", lanEndpoints: ["192.168.1.20:43117"]))
		#expect(await model.pairWithCode(invite))
		#expect(await eventually { model.sessions.map(\.id) == ["s1"] })
		#expect(model.lastModelChoice == ModelChoice(), "nothing used yet: the desktop's default")

		#expect(model.startSession("你好", modelKey: "zai/glm-5", thinkingLevel: "max") != nil)
		#expect(model.lastModelChoice == ModelChoice(modelKey: "zai/glm-5", thinkingLevel: "max"), "remembered as soon as it is used")

		#expect(await model.configure("s1", modelKey: "anthropic/claude-fable-5-1"))
		#expect(model.lastModelChoice.modelKey == "anthropic/claude-fable-5-1", "switching in a chat counts as using it")

		model.setActive(false)
		let relaunched = AppModel(platform: platform)
		relaunched.start()
		#expect(relaunched.lastModelChoice == model.lastModelChoice)
		relaunched.unpair()
		#expect(relaunched.lastModelChoice == ModelChoice())
		#expect(settings.get("astravia.lastModel.\(desktop.identityKey)") == nil)
	}

	@Test func readiesNewSessionModelsFromAnOpenSessionAndKeepsThemAcrossLaunches() async throws {
		let log = RequestLog()
		let open: JSONValue = ["id": "s0", "projectCwd": "/conv", "projectName": "对话", "title": "开着的", "updatedAt": 500, "status": "idle", "live": true]
		let desktop = scriptedDesktop(recording: log, moreSessions: [open])
		let settings = MemoryKeyValueStore()
		let secrets = MemoryKeyValueStore()
		let cache = MemorySessionCache()
		let platform = AppPlatform(settings: settings, secrets: secrets, cache: cache, createTransport: desktop.createTransport, deviceName: "Phone")
		let model = AppModel(platform: platform)
		model.start()
		let invite = PairingURI.build(RemotePairingInvite(pairingId: "pair-1234567890abcdef", mobileSecret: "secret-1234567890abcdef", desktopIdentityKey: desktop.identityKey, desktopName: "MacBook Pro", lanEndpoints: ["192.168.1.20:43117"]))
		#expect(await model.pairWithCode(invite))

		let keys = ["anthropic/claude-fable-5-1", "zai/glm-5"]
		#expect(await eventually { model.newSessionModels.map(\.key) == keys }, "fetched once the list is in, before New Session opens")
		let borrowed = log.entries.filter { $0.method == .modelList }.map(\.sessionId)
		#expect(borrowed == ["s0"], "the session the desktop already has open, not the more recent closed one")

		let before = log.entries.count { $0.method == .modelList }
		async let first: Void = model.loadNewSessionModels()
		async let second: Void = model.loadNewSessionModels()
		_ = await (first, second)
		#expect(log.entries.count { $0.method == .modelList } - before <= 1, "concurrent loads share one request")

		model.setActive(false)
		let relaunched = AppModel(platform: platform)
		relaunched.start()
		#expect(relaunched.newSessionModels.map(\.key) == keys, "shown at once on the next launch")
		relaunched.unpair()
		#expect(relaunched.newSessionModels.isEmpty)
		#expect(settings.get("astravia.models.\(desktop.identityKey)") == nil)
	}

	@Test func renamesPinsAndDeletesSessionsOnTheDesktop() async throws {
		let desktop = scriptedDesktop()
		let model = AppModel(platform: .memory(createTransport: desktop.createTransport))
		model.start()
		let invite = PairingURI.build(RemotePairingInvite(pairingId: "pair-1234567890abcdef", mobileSecret: "secret-1234567890abcdef", desktopIdentityKey: desktop.identityKey, desktopName: "MacBook Pro", lanEndpoints: ["192.168.1.20:43117"]))
		#expect(await model.pairWithCode(invite))
		#expect(await eventually { model.sessions.map(\.id) == ["s1"] })

		#expect(await model.rename("s1", to: "  月报  "))
		#expect(model.session("s1")?.title == "月报")
		#expect(await model.rename("s1", to: "   ") == false, "a blank title is not sent")

		#expect(await model.setPinned("s1", true))
		#expect(model.session("s1")?.pinnedAt == 9_000, "the desktop's pin time wins")
		#expect(await model.setPinned("s1", false))
		#expect(model.session("s1")?.pinned == false)

		#expect(await model.setPinned("ghost", true) == false)
		#expect(model.lastError != nil)
		model.clearError()

		await model.openSession("s1")
		#expect(await model.deleteSession("s1"))
		#expect(model.sessions.isEmpty)
		#expect(model.transcripts["s1"] == nil)
	}

	@Test func startsASessionAtOnceAndHandsTheChatOverToTheDesktopsId() async throws {
		let log = RequestLog()
		let desktop = scriptedDesktop(recording: log)
		let model = AppModel(platform: .memory(createTransport: desktop.createTransport))
		model.start()
		let invite = PairingURI.build(RemotePairingInvite(pairingId: "pair-1234567890abcdef", mobileSecret: "secret-1234567890abcdef", desktopIdentityKey: desktop.identityKey, desktopName: "MacBook Pro", lanEndpoints: ["192.168.1.20:43117"]))
		#expect(await model.pairWithCode(invite))
		#expect(await eventually { model.sessions.map(\.id) == ["s1"] })

		var failed = false
		let photo = PromptAttachment(kind: .image, name: "photo-1.jpg", mimeType: "image/jpeg", data: Data([1]))
		let localId = try #require(model.startSession("你好", modelKey: "zai/glm-5", attachments: [photo]) { failed = true })
		// Nothing has reached the desktop yet, and the chat already shows the prompt.
		#expect(model.isStarting(localId))
		#expect(model.resolve(localId) == localId)
		#expect(model.transcript(localId).items.count == 1)
		#expect(model.transcript(localId).sessionState.status == .running)

		#expect(await eventually { !model.isStarting(localId) })
		#expect(!failed)
		#expect(model.resolve(localId) == "s2")
		#expect(model.transcripts[localId] == nil)
		let order = log.entries.map(\.method).filter { [.sessionCreate, .sessionConfigure, .sessionUpload, .sessionPrompt].contains($0) }
		#expect(order == [.sessionCreate, .sessionConfigure, .sessionUpload, .sessionPrompt])
		#expect(await eventually {
			model.transcript("s2").items.filter { if case .user = $0 { true } else { false } }.count == 1
		}, "the prompt shows once, not again when the desktop echoes it")
		#expect(model.startSession("   ") == nil)
	}

	@Test func openingAJustStartedSessionKeepsItsPrompt() async throws {
		let log = RequestLog()
		let desktop = scriptedDesktop(recording: log)
		let model = AppModel(platform: .memory(createTransport: desktop.createTransport))
		model.start()
		let invite = PairingURI.build(RemotePairingInvite(pairingId: "pair-1234567890abcdef", mobileSecret: "secret-1234567890abcdef", desktopIdentityKey: desktop.identityKey, desktopName: "MacBook Pro", lanEndpoints: ["192.168.1.20:43117"]))
		#expect(await model.pairWithCode(invite))
		#expect(await eventually { model.sessions.map(\.id) == ["s1"] })

		let localId = try #require(model.startSession("你好"))
		#expect(await eventually { !model.isStarting(localId) })
		#expect(await eventually { model.transcript("s2").items.count == 3 })

		// The chat opens the session as soon as the prompt is out; the desktop's history
		// (the fake's never has "你好") may not have it yet and must not replace the chat.
		await model.openSession("s2")
		#expect(log.entries.contains { $0.method == .sessionOpen && $0.sessionId == "s2" })
		#expect(!log.entries.contains { $0.method == .sessionHistory && $0.sessionId == "s2" })
		guard case let .user(_, text, _, _)? = model.transcript("s2").items.first else {
			Issue.record("the prompt is gone")
			return
		}
		#expect(text == "你好")
		#expect(model.transcript("s2").items.count == 3, "the reply streaming in stays too")

		await model.openSession("s2")
		#expect(log.entries.contains { $0.method == .sessionHistory && $0.sessionId == "s2" }, "only the first opening skips history")
	}

	@Test func pagesOlderHistoryInAsTheChatAsks() async throws {
		let log = RequestLog()
		let desktop = scriptedDesktop(recording: log)
		let model = AppModel(platform: .memory(createTransport: desktop.createTransport))
		model.start()
		let invite = PairingURI.build(RemotePairingInvite(pairingId: "pair-1234567890abcdef", mobileSecret: "secret-1234567890abcdef", desktopIdentityKey: desktop.identityKey, desktopName: "MacBook Pro", lanEndpoints: ["192.168.1.20:43117"]))
		#expect(await model.pairWithCode(invite))
		#expect(await eventually { model.online })

		await model.openSession("s-paged")
		#expect(model.transcript("s-paged").items.map(\.id) == ["u2"])
		#expect(model.transcript("s-paged").hasOlder)
		let first = try #require(log.entries.last { $0.method == .sessionHistory })
		#expect(first.payload?["limit"]?.numberValue == 12)
		#expect(first.payload?["before"] == nil)

		let page = try #require(await model.fetchOlder("s-paged"))
		#expect(model.transcript("s-paged").items.map(\.id) == ["u2"], "the chat puts the page in when it is ready")
		model.insertOlder("s-paged", page)
		#expect(model.transcript("s-paged").items.map(\.id) == ["u1", "u2"])
		#expect(!model.transcript("s-paged").hasOlder)
		model.insertOlder("s-paged", page)
		#expect(model.transcript("s-paged").items.map(\.id) == ["u1", "u2"], "a page goes in only above what it was fetched for")
		let requests = log.entries.count
		#expect(await model.fetchOlder("s-paged") == nil)
		#expect(log.entries.count == requests, "nothing older is left to ask for")

		// An older desktop says nothing about more; the chat then holds the whole history.
		await model.openSession("s1")
		#expect(!model.transcript("s1").hasOlder)
	}

	private func paired(_ desktop: FakeDesktop, platform: AppPlatform? = nil) async -> AppModel {
		let model = AppModel(platform: platform ?? .memory(createTransport: desktop.createTransport))
		model.start()
		let invite = PairingURI.build(RemotePairingInvite(pairingId: "pair-1234567890abcdef", mobileSecret: "secret-1234567890abcdef", desktopIdentityKey: desktop.identityKey, desktopName: "MacBook Pro", lanEndpoints: ["192.168.1.20:43117"]))
		#expect(await model.pairWithCode(invite))
		#expect(await eventually { model.online && model.sessionsLoaded })
		return model
	}

	/// Handles the history of one session itself and leaves the rest to the script.
	private func intercept(_ desktop: FakeDesktop, _ sessionId: String, _ answer: @escaping (Int, RemoteConnection, RemoteRequest) -> Bool) {
		let scripted = desktop.onRequest
		var asked = 0
		desktop.onRequest = { connection, request in
			if request.method == .sessionHistory, request.sessionId == sessionId {
				asked += 1
				if answer(asked, connection, request) { return }
			}
			scripted?(connection, request)
		}
	}

	@Test func loadsTheChatByItselfAfterTheLinkBrokeInTheMiddle() async throws {
		let desktop = scriptedDesktop()
		// The link dies on the first request for the history, and works afterwards.
		intercept(desktop, "s-paged") { asked, connection, _ in
			if asked == 1 { connection.close() }
			return asked == 1
		}
		let model = await paired(desktop)
		let chat = Task { await model.followSession("s-paged") }
		defer { chat.cancel() }
		#expect(await eventually { model.transcript("s-paged").items.map(\.id) == ["u2"] })
		#expect(!model.loadFailed.contains("s-paged"))
		#expect(model.lastError == nil, "a hiccup that mended itself is not worth an alert")
	}

	@Test func offersToRetryAChatTheDesktopRefused() async throws {
		let desktop = scriptedDesktop()
		var refuse = true
		intercept(desktop, "s-paged") { _, connection, request in
			guard refuse else { return false }
			try? connection.respond(requestId: request.requestId, success: false, error: RemoteError(code: .internalError, message: "boom", retryable: true))
			return true
		}
		let model = await paired(desktop)
		let chat = Task { await model.followSession("s-paged") }
		defer { chat.cancel() }
		#expect(await eventually { model.loadFailed.contains("s-paged") })
		refuse = false
		model.retryLoading("s-paged")
		#expect(await eventually { model.transcript("s-paged").items.map(\.id) == ["u2"] })
		#expect(!model.loadFailed.contains("s-paged"))
	}

	@Test func readsASessionAtWorkAgainOnceTheDesktopHasItOpen() async throws {
		let desktop = scriptedDesktop()
		// What the desktop wrote between the two answers would otherwise never reach the phone.
		intercept(desktop, "s-busy") { asked, connection, request in
			let entries: [JSONValue] = (1 ... min(asked, 2)).map { ["kind": "user", "id": .string("u\($0)"), "text": "问", "at": 1] }
			try? connection.respond(requestId: request.requestId, success: true, payload: ["entries": .array(entries), "state": ["status": "running"]])
			return true
		}
		let model = await paired(desktop)
		await model.openSession("s-busy")
		#expect(model.transcript("s-busy").items.map(\.id) == ["u1", "u2"])
	}

	/// Tapping "the session finished" opens a chat that was never open since the app started, but
	/// whose events already came in: the copy on the phone has to show while the desktop is asked.
	@Test func aTappedSessionShowsItsSavedCopyEvenAfterItsEventsCameIn() async throws {
		let desktop = scriptedDesktop()
		var pending: (RemoteConnection, RemoteRequest)?
		intercept(desktop, "s1") { _, connection, request in
			pending = (connection, request)
			return true
		}
		let platform = AppPlatform.memory(createTransport: desktop.createTransport)
		let model = await paired(desktop, platform: platform)
		platform.cache.saveTranscript(desktop.identityKey, "s1", [.user(id: "u0", text: "存在手机上的", at: 1)])
		let connection = try #require(desktop.onlineAcceptor())
		try connection.emitEvent(.sessionMessage, payload: ["kind": "assistant_delta", "text": "新写的"], sessionId: "s1")
		try connection.emitEvent(.sessionState, payload: ["status": "completed"], sessionId: "s1")
		#expect(await eventually { model.transcript("s1").sessionState.status == .completed })
		#expect(!model.transcript("s1").loaded)

		pending = nil
		let chat = Task { await model.followSession("s1") }
		defer { chat.cancel() }
		#expect(await eventually { pending != nil })
		let shown = model.transcript("s1")
		#expect(shown.items.count == 2 && shown.items.first?.id == "u0", "the saved copy, then what came in since")
		#expect(shown.loaded && shown.stale)

		let (asked, request) = try #require(pending)
		try asked.respond(requestId: request.requestId, success: true, payload: ["entries": [["kind": "user", "id": "u9", "text": "完整的", "at": 9]], "state": ["status": "idle"]])
		#expect(await eventually { model.transcript("s1").items.map(\.id) == ["u9"] })
	}

	@Test func aTurnThatEndedWhileThePhoneWasAwayStopsRunningOnTheOpenChat() async throws {
		let desktop = scriptedDesktop()
		let model = await paired(desktop)
		let chat = Task { await model.followSession("s1") }
		defer { chat.cancel() }
		#expect(await eventually { model.transcript("s1").loaded && !model.transcript("s1").stale })
		await sleep(ms: 100)
		let connection = try #require(desktop.onlineAcceptor())
		try connection.emitEvent(.sessionState, payload: ["status": "running"], sessionId: "s1")
		#expect(await eventually { model.transcript("s1").sessionState.status == .running })

		// The turn ends while the phone is away: the desktop records no event for it.
		connection.close()
		#expect(await eventually { !model.online })
		#expect(await eventually(timeoutMs: 8_000) { model.online })
		#expect(await eventually { !model.transcript("s1").sessionState.status.isActive && !model.transcript("s1").stale })
	}

	/// Older desktops never send the end of a turn they started themselves; only the list tells.
	@Test func aChatTheListHasFinishedIsReadAgainWhenItsEndNeverCame() async throws {
		let desktop = scriptedDesktop()
		intercept(desktop, "s1") { _, connection, request in
			try? connection.respond(requestId: request.requestId, success: true, payload: ["entries": [["kind": "assistant", "id": "a1", "text": "完整的回复", "at": 2]], "state": ["status": "idle"]])
			return true
		}
		let model = await paired(desktop)
		let chat = Task { await model.followSession("s1") }
		defer { chat.cancel() }
		#expect(await eventually { model.transcript("s1").loaded && !model.transcript("s1").stale })
		await sleep(ms: 100)
		let connection = try #require(desktop.onlineAcceptor())
		try connection.emitEvent(.sessionState, payload: ["status": "running"], sessionId: "s1")
		try connection.emitEvent(.sessionMessage, payload: ["kind": "assistant_delta", "text": "完整"], sessionId: "s1")
		#expect(await eventually { model.session("s1")?.status == .running })
		try connection.emitEvent(.sessionList, payload: Self.finishedList)
		#expect(await eventually { model.session("s1")?.status == .idle })
		#expect(model.transcript("s1").sessionState.status == .running, "not taken from the list, which may be behind")
		#expect(await eventually(timeoutMs: 5_000) { model.transcript("s1").sessionState.status == .idle })
		#expect(model.transcript("s1").items.map(\.id) == ["a1"])
	}

	@Test func aListFromBeforeTheTurnStartedDoesNotTouchThePromptJustSent() async throws {
		let desktop = scriptedDesktop()
		let model = await paired(desktop)
		let chat = Task { await model.followSession("s1") }
		defer { chat.cancel() }
		#expect(await eventually { model.transcript("s1").loaded && !model.transcript("s1").stale })
		await sleep(ms: 100)
		let connection = try #require(desktop.onlineAcceptor())
		try connection.emitEvent(.sessionMessage, payload: ["kind": "user", "text": "刚发的", "at": 5], sessionId: "s1")
		try connection.emitEvent(.sessionState, payload: ["status": "running"], sessionId: "s1")
		#expect(await eventually { model.session("s1")?.status == .running })
		try connection.emitEvent(.sessionList, payload: Self.finishedList)
		#expect(await eventually { model.session("s1")?.status == .idle })
		await sleep(ms: AppModel.missedEndDelayMs + 300)
		#expect(model.transcript("s1").sessionState.status == .running)
		#expect(model.transcript("s1").items.count == 2)
	}

	private static let finishedList: JSONValue = ["sessions": [["id": "s1", "projectCwd": "/conv", "projectName": "对话", "title": "整理周报", "updatedAt": 5_000, "status": "idle", "live": true]]]

	@Test func savesASessionThatFinishesWhileTheAppIsInTheBackground() async throws {
		let desktop = scriptedDesktop()
		var latest = "u1"
		intercept(desktop, "s1") { _, connection, request in
			try? connection.respond(requestId: request.requestId, success: true, payload: ["entries": [["kind": "user", "id": .string(latest), "text": "问", "at": 1]], "state": ["status": "idle"]])
			return true
		}
		let platform = AppPlatform.memory(createTransport: desktop.createTransport)
		let model = await paired(desktop, platform: platform)
		func saved() -> [String]? { platform.cache.loadTranscript(desktop.identityKey, "s1")?.map(\.id) }
		#expect(await eventually { saved() == ["u1"] })

		model.setActive(false)
		latest = "u2"
		let connection = try #require(desktop.onlineAcceptor())
		try connection.emitEvent(.sessionState, payload: ["status": "completed"], sessionId: "s1")
		try connection.emitEvent(.sessionList, payload: ["sessions": [["id": "s1", "projectCwd": "/conv", "projectName": "对话", "title": "整理周报", "updatedAt": 5_000, "status": "completed", "live": false]]])
		#expect(await eventually { saved() == ["u2"] }, "ready before its notification is tapped")
		#expect(await eventually { model.transcript("s1").items.map(\.id) == ["u2"] })
	}

	@Test func aBackgroundRefreshSavesTheChatsBeforeTheAppIsSuspendedAgain() async throws {
		let desktop = scriptedDesktop()
		var slow = false
		intercept(desktop, "s1") { _, connection, request in
			Task {
				if slow { await sleep(ms: 200) }
				try? connection.respond(requestId: request.requestId, success: true, payload: ["entries": [["kind": "user", "id": .string(slow ? "u2" : "u1"), "text": "问", "at": 1]], "state": ["status": "idle"]])
			}
			return true
		}
		let platform = AppPlatform.memory(createTransport: desktop.createTransport)
		let model = await paired(desktop, platform: platform)
		func saved() -> [String]? { platform.cache.loadTranscript(desktop.identityKey, "s1")?.map(\.id) }
		#expect(await eventually { saved() == ["u1"] })
		model.setActive(false)
		slow = true
		let scripted = desktop.onRequest
		desktop.onRequest = { connection, request in
			guard request.method == .sessionList else { scripted?(connection, request); return }
			try? connection.respond(requestId: request.requestId, success: true, payload: ["sessions": [["id": "s1", "projectCwd": "/conv", "projectName": "对话", "title": "整理周报", "updatedAt": 5_000, "status": "completed", "live": false]]])
		}
		await model.refreshInBackground()
		#expect(saved() == ["u2"])
	}

	@Test func keepsRecentChatsReadyWithoutOpeningThem() async throws {
		let log = RequestLog()
		let desktop = scriptedDesktop(recording: log)
		let platform = AppPlatform.memory(createTransport: desktop.createTransport)
		let model = await paired(desktop, platform: platform)
		func fetches() -> Int { log.entries.filter { $0.method == .sessionHistory && $0.sessionId == "s1" }.count }
		#expect(await eventually { fetches() == 1 })
		#expect(!log.entries.contains { $0.method == .sessionOpen }, "the desktop need not load it")
		#expect(await eventually { platform.cache.loadTranscript(desktop.identityKey, "s1")?.map(\.id) == ["u1"] })
		await model.refreshSessions()
		await sleep(ms: 50)
		#expect(fetches() == 1, "an unchanged chat is not fetched again")
	}

	@Test func aStartThatCannotReachTheDesktopReportsBack() async throws {
		let desktop = scriptedDesktop()
		let model = AppModel(platform: .memory(createTransport: desktop.createTransport))
		model.start()
		var failed = false
		let localId = try #require(model.startSession("你好") { failed = true })
		#expect(await eventually { failed })
		#expect(!model.isStarting(localId))
		#expect(model.transcripts[localId] == nil)
		#expect(model.lastError != nil)
	}

	@Test func aFailedSendTakesBackThePromptAndRunningState() async throws {
		let desktop = scriptedDesktop(promptFails: true)
		let model = AppModel(platform: .memory(createTransport: desktop.createTransport))
		model.start()
		let invite = PairingURI.build(RemotePairingInvite(pairingId: "pair-1234567890abcdef", mobileSecret: "secret-1234567890abcdef", desktopIdentityKey: desktop.identityKey, desktopName: "MacBook Pro", lanEndpoints: ["192.168.1.20:43117"]))
		#expect(await model.pairWithCode(invite))
		#expect(await eventually { model.sessions.map(\.id) == ["s1"] })
		await model.openSession("s1")
		let before = try #require(model.session("s1"))
		let items = model.transcript("s1").items
		#expect(await model.sendPrompt("s1", "再试一次") == nil)
		#expect(model.transcript("s1").items == items, "the optimistic prompt is taken back")
		#expect(model.transcript("s1").sessionState.status == .idle, "the running state is taken back too")
		#expect(model.session("s1") == before)
		#expect(model.lastError != nil)
	}

	@Test func aStartThatFailsAfterCreatingTheSessionDropsTheHandedOverChat() async throws {
		let desktop = scriptedDesktop(promptFails: true)
		let model = AppModel(platform: .memory(createTransport: desktop.createTransport))
		model.start()
		let invite = PairingURI.build(RemotePairingInvite(pairingId: "pair-1234567890abcdef", mobileSecret: "secret-1234567890abcdef", desktopIdentityKey: desktop.identityKey, desktopName: "MacBook Pro", lanEndpoints: ["192.168.1.20:43117"]))
		#expect(await model.pairWithCode(invite))
		#expect(await eventually { model.sessions.map(\.id) == ["s1"] })
		var failed = false
		let localId = try #require(model.startSession("你好") { failed = true })
		#expect(await eventually { failed })
		#expect(!model.isStarting(localId))
		#expect(model.transcripts[localId] == nil)
		#expect(model.transcripts["s2"] == nil, "the handed-over copy is dropped with the failed start")
		#expect(model.resolve(localId) == localId)
		#expect(model.lastError != nil)
	}

	@Test func reportsOfflineInsteadOfSendingAndHonoursLiveThinking() async {
		let desktop = scriptedDesktop()
		let model = AppModel(platform: .memory(createTransport: desktop.createTransport))
		model.start()
		#expect(await model.sendPrompt(nil, "hi") == nil)
		#expect(await model.sendPrompt("s1", "hi") == nil, "a failed send reports nothing sent, so the composer can keep the text")
		#expect(model.lastError == L10n.Common.notConnected)
		model.setPreferences { $0.liveThinking = false }
		#expect(!model.preferences.liveThinking)
	}

	@Test func restoresThePairedDesktopAndCachedSessionsOnLaunch() async {
		let desktop = scriptedDesktop()
		let platform = AppPlatform.memory(createTransport: desktop.createTransport)
		let first = AppModel(platform: platform)
		first.start()
		let invite = PairingURI.build(RemotePairingInvite(pairingId: "pair-1234567890abcdef", mobileSecret: "secret-1234567890abcdef", desktopIdentityKey: desktop.identityKey, desktopName: "MacBook Pro", lanEndpoints: ["192.168.1.20:43117"]))
		#expect(await first.pairWithCode(invite))
		#expect(await eventually { first.sessions.count == 1 })
		first.unpairKeepingData()

		let second = AppModel(platform: platform)
		second.start()
		#expect(second.paired)
		#expect(second.sessions.map(\.id) == ["s1"])
		#expect(await eventually { second.online })
	}

	@Test func signalsQuestionsAndFinishedTurnsOnlyWhileInTheBackground() async throws {
		let desktop = scriptedDesktop()
		let signals = RecordingSignals()
		var platform = AppPlatform.memory(createTransport: desktop.createTransport)
		platform.signals = signals
		let model = AppModel(platform: platform)
		model.start()
		let invite = PairingURI.build(RemotePairingInvite(pairingId: "pair-1234567890abcdef", mobileSecret: "secret-1234567890abcdef", desktopIdentityKey: desktop.identityKey, desktopName: "MacBook Pro", lanEndpoints: ["192.168.1.20:43117"]))
		#expect(await model.pairWithCode(invite))
		#expect(await eventually { model.sessions.map(\.id) == ["s1"] })

		// In front: the question shows in the app, not as a notification.
		_ = await model.sendPrompt(nil, "帮我写周报")
		#expect(await eventually { model.session("s2")?.status == .waitingInput })
		#expect(signals.alerts.isEmpty)
		#expect(signals.digests.last?.headline?.sessionId == "s2")
		#expect(signals.digests.last?.waiting == 1)

		model.setActive(false)
		#expect(signals.digests.last?.busy == true)
		await model.respond("s2", requestId: "q1", answers: [RemoteQuestionAnswer(question: "要发邮件吗？", answers: ["发"])])
		#expect(await eventually { model.session("s2")?.status == .completed })
		#expect(signals.withdrawn == ["s2"])
		#expect(signals.alerts.map(\.kind) == [.finished])
		#expect(signals.alerts.first?.title == "帮我写周报")
		#expect(signals.digests.last?.busy == false)
		#expect(signals.digests.last?.ended?.sessionId == "s2")
		#expect(signals.digests.last?.ended?.outcome == .finished)

		// Asked again while away: the notification carries the question.
		_ = await model.sendPrompt("s2", "再来一次")
		#expect(await eventually { signals.alerts.count == 2 })
		#expect(signals.alerts.last?.kind == .needsInput)
		#expect(signals.alerts.last?.detail == "要发邮件吗？")

		await model.openSession("s2")
		#expect(signals.withdrawn.last == "s2")
	}

	@Test func answersAQuestionFromTheLiveActivity() async throws {
		let requests = RequestLog()
		let desktop = scriptedDesktop(recording: requests)
		let signals = RecordingSignals()
		var platform = AppPlatform.memory(createTransport: desktop.createTransport)
		platform.signals = signals
		let model = AppModel(platform: platform)
		#expect(await model.answer("s1", requestId: "q0", question: "?", choice: "好") == false)

		model.start()
		let invite = PairingURI.build(RemotePairingInvite(pairingId: "pair-1234567890abcdef", mobileSecret: "secret-1234567890abcdef", desktopIdentityKey: desktop.identityKey, desktopName: "MacBook Pro", lanEndpoints: ["192.168.1.20:43117"]))
		#expect(await model.pairWithCode(invite))
		#expect(await eventually { model.sessions.map(\.id) == ["s1"] })
		_ = await model.sendPrompt(nil, "帮我写周报")
		#expect(await eventually { model.session("s2")?.status == .waitingInput })
		let question = try #require(signals.digests.last?.headline?.question)
		#expect(question.requestId == "q1")
		#expect(question.options == ["发", "不发"])

		model.setActive(false)
		#expect(await model.answer("s2", requestId: question.requestId, question: question.question, choice: "不发"))
		let respond = try #require(requests.entries.last { $0.method == .sessionRespond })
		#expect(respond.payload?["requestId"]?.stringValue == "q1")
		let answer = respond.payload?["answers"]?.arrayValue?.first
		#expect(answer?["question"]?.stringValue == "要发邮件吗？")
		#expect(answer?["answers"]?.arrayValue?.compactMap(\.stringValue) == ["不发"])
		#expect(await eventually { model.session("s2")?.status == .completed })
		#expect(signals.digests.last?.headline == nil)
	}

	@Test func openingASessionCapsOversizedDiskCacheToPageSizeAndIsolatesTranscriptBoxes() async throws {
		let cache = MemorySessionCache()
		let desktop = scriptedDesktop()
		let platform = AppPlatform(
			settings: MemoryKeyValueStore(),
			secrets: MemoryKeyValueStore(),
			cache: cache,
			createTransport: desktop.createTransport,
			deviceName: "iPad"
		)
		let model = AppModel(platform: platform)
		model.start()
		let invite = PairingURI.build(RemotePairingInvite(pairingId: "pair-1234567890abcdef", mobileSecret: "secret-1234567890abcdef", desktopIdentityKey: desktop.identityKey, desktopName: "MacBook Pro", lanEndpoints: ["192.168.1.20:43117"]))
		#expect(await model.pairWithCode(invite))
		#expect(await eventually { model.sessions.map(\.id) == ["s1"] })

		// Seed a legacy 120-item disk cache; opening offline should cap restore to historyPage (40).
		let oversized = (0 ..< 120).map { TranscriptItem.user(id: "u\($0)", text: "msg \($0)", at: Double($0)) }
		cache.saveTranscript(desktop.identityKey, "s1", oversized)
		model.unpairKeepingData()

		let offlinePlatform = AppPlatform(
			settings: platform.settings,
			secrets: platform.secrets,
			cache: cache,
			createTransport: { _, _ in FakeTransport() },
			deviceName: "iPad"
		)
		let offlineModel = AppModel(platform: offlinePlatform)
		offlineModel.start()
		let boxS1 = offlineModel.transcriptBox("s1")
		let boxS2 = offlineModel.transcriptBox("s2")
		#expect(boxS1.historyGeneration == 0)
		await offlineModel.openSession("s1")
		#expect(boxS1.state.items.count == AppModel.historyPage)
		#expect(boxS1.state.items.first?.id == "u80")
		#expect(boxS1.state.items.last?.id == "u119")
		#expect(boxS1.historyGeneration == 1)
		#expect(boxS2.state.items.isEmpty)
		#expect(boxS2.historyGeneration == 0)

		// Online refresh replaces cached snapshot and advances historyGeneration for s1 only.
		let liveBoxS1 = model.transcriptBox("s1")
		let liveBoxS2 = model.transcriptBox("s2")
		await model.openSession("s1")
		#expect(liveBoxS1.state.items.map(\.id) == ["u1"])
		#expect(liveBoxS1.historyGeneration == 2)
		#expect(liveBoxS2.historyGeneration == 0)
	}
}

final class RecordingSignals: SessionSignals {
	var alerts: [SessionAlert] = []
	var withdrawn: [String] = []
	var digests: [LiveDigest] = []

	func alert(_ alert: SessionAlert) { alerts.append(alert) }
	func withdraw(_ sessionId: String) { withdrawn.append(sessionId) }
	func show(_ digest: LiveDigest, active: Bool) { digests.append(digest) }
}

/// Every request the scripted desktop saw, in order.
final class RequestLog {
	var entries: [RemoteRequest] = []
}

extension AppModel {
	/// Test seam: drop the live link without forgetting the desktop, like the app being killed.
	func unpairKeepingData() {
		setActive(false)
	}
}

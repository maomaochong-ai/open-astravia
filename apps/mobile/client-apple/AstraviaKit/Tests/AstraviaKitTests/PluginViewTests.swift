import Foundation
import Testing
@testable import AstraviaKit

private func bundle(_ id: String = "astravia-generative-ui", revision: String = "0.1.1") -> JSONValue {
	["id": .string(id), "version": "0.1.1", "revision": .string(revision), "remoteName": "genui", "expose": "./tool-views", "entry": "dist/mf-manifest.json", "styles": ["dist/style.css"], "locales": ["en": "locales/en.json", "zh": "locales/zh.json"], "defaultLocale": "en", "permissions": ["storage"]]
}

private func viewsPayload(host: String = "h1", revision: String = "0.1.1") -> JSONValue {
	["hostVersion": .string(host), "views": [
		["toolName": "render_ui", "plugin": bundle(revision: revision)],
		["toolName": "render_html", "plugin": bundle(revision: revision)],
	]]
}

@Suite struct RemotePluginViewPayloadTests {
	@Test func readsTheViewListWithItsBundles() throws {
		let views = try #require(RemoteAPI.readPluginViews(viewsPayload()))
		#expect(views.hostVersion == "h1")
		#expect(views.toolNames == ["render_ui", "render_html"])
		let plugin = try #require(views.view(for: "render_ui")?.plugin)
		#expect(plugin.id == "astravia-generative-ui")
		#expect(plugin.revision == "0.1.1")
		#expect(plugin.entry == "dist/mf-manifest.json")
		#expect(plugin.locales == ["en": "locales/en.json", "zh": "locales/zh.json"])
		#expect(plugin.permissions == ["storage"])
		#expect(views.view(for: "bash") == nil)
	}

	@Test func dropsUnusableEntriesAndKeepsTheFirstOfARepeatedTool() throws {
		let views = try #require(RemoteAPI.readPluginViews(["hostVersion": "h", "views": [
			["toolName": "a", "plugin": bundle("one")],
			["toolName": "a", "plugin": bundle("two")],
			["toolName": "b", "plugin": ["id": "x"]],
			["plugin": bundle()],
			"junk",
		]]))
		#expect(views.views.map(\.plugin.id) == ["one"])
		#expect(RemoteAPI.readPluginViews(["views": []]) == nil, "a phone with no host version has no page to load")
		#expect(RemoteAPI.readPluginViews(nil) == nil)
	}

	@Test func roundTripsABundleIntoTheRenderMessage() throws {
		let plugin = try #require(RemoteAPI.readPluginBundle(bundle()))
		#expect(RemoteAPI.readPluginBundle(plugin.json) == plugin)
	}

	@Test func readsAssetChunksAndToolCalls() throws {
		let chunk = try #require(RemoteAPI.readPluginAssetChunk(["data": "aGk=", "offset": 0, "size": 2, "mimeType": "text/javascript"]))
		#expect(chunk == RemotePluginAssetChunk(data: Data("hi".utf8), offset: 0, size: 2, mimeType: "text/javascript"))
		#expect(RemoteAPI.readPluginAssetChunk(["data": "aGk=", "offset": 0]) == nil)
		#expect(RemoteAPI.readPluginAssetChunk(["data": "***", "offset": 0, "size": 2]) == nil)

		let call = try #require(RemoteAPI.readToolCall(["toolCallId": "c1", "toolName": "render_ui", "args": "{\"a\":1}", "result": "ok", "isError": true]))
		#expect(call == RemoteToolCall(toolCallId: "c1", toolName: "render_ui", args: "{\"a\":1}", result: "ok", isError: true))
		#expect(RemoteAPI.readToolCall(["toolCallId": "c1", "toolName": "render_ui"]) == nil, "the arguments are the view")
	}

	@Test func readsWhetherTheDesktopServesPluginViews() {
		let base: [String: JSONValue] = ["deviceName": "Mac", "lanEndpoints": [], "relayEnabled": true, "runningSessionCount": 0]
		var served = base
		served["pluginViews"] = true
		#expect(RemoteAPI.readDeviceStatus(.object(served))?.pluginViews == true)
		#expect(RemoteAPI.readDeviceStatus(.object(base))?.pluginViews == false)
	}

	@Test func shipsTheNewMethodsAndEventByTheirWireNames() {
		#expect(RemoteRequestMethod(rawValue: "plugin.views") == .pluginViews)
		#expect(RemoteRequestMethod(rawValue: "plugin.asset") == .pluginAsset)
		#expect(RemoteRequestMethod(rawValue: "tool.call") == .toolCall)
		#expect(RemoteRequestMethod(rawValue: "plugin.call") == .pluginCall)
		#expect(RemoteEventName(rawValue: "plugin.views") == .pluginViews)
	}
}

@Suite struct PluginAssetRefTests {
	@Test func readsHostAndPluginPaths() {
		#expect(PluginAssetRef(urlPath: "/host/h1/index.html") == PluginAssetRef(pluginId: nil, revision: "h1", path: "index.html"))
		#expect(PluginAssetRef(urlPath: "/host/h1/assets/app-3f.js") == PluginAssetRef(pluginId: nil, revision: "h1", path: "assets/app-3f.js"))
		#expect(PluginAssetRef(urlPath: "/host/h1/") == PluginAssetRef(pluginId: nil, revision: "h1", path: "index.html"))
		#expect(PluginAssetRef(urlPath: "/plugins/astravia-generative-ui/0.1.1/dist/mf-manifest.json") == PluginAssetRef(pluginId: "astravia-generative-ui", revision: "0.1.1", path: "dist/mf-manifest.json"))
	}

	@Test func refusesAnythingThatCouldLeaveTheFolder() {
		for path in ["/", "/host", "/host/h1/../secret", "/host/../x/y", "/plugins/p/1/../../etc/passwd", "/plugins/p/1", "/plugins/p/1/", "/other/x", "host/h1/index.html", "/plugins/p/1/a//b", "/plugins//1/a", "/plugins/p/./a"] {
			#expect(PluginAssetRef(urlPath: path) == nil, "\(path)")
		}
	}
}

/// Serves chunks of in-memory files and counts what was asked.
private nonisolated final class FakeAssetServer: @unchecked Sendable {
	private let lock = NSLock()
	private var _requests: [RemotePluginAssetRequest] = []
	var files: [String: Data] = [:]
	var chunkBytes = 4
	/// Parks every answer until released, so concurrent callers pile up.
	var gate: (@Sendable () async -> Void)?
	var failure: Error?

	var requests: [RemotePluginAssetRequest] { lock.withLock { _requests } }

	@Sendable func serve(_ request: RemotePluginAssetRequest) async throws -> RemotePluginAssetChunk {
		lock.withLock { _requests.append(request) }
		await gate?()
		if let failure { throw failure }
		guard let file = files["\(request.pluginId ?? "host")/\(request.revision)/\(request.path)"] else {
			throw RemoteRequestError("missing", code: .notFound)
		}
		let end = min(file.count, request.offset + chunkBytes)
		return RemotePluginAssetChunk(data: file.subdata(in: request.offset ..< end), offset: request.offset, size: file.count, mimeType: "application/octet-stream")
	}
}

private nonisolated final class ChannelBox: @unchecked Sendable {
	private let lock = NSLock()
	private var channel: LinkChannel?
	init(_ channel: LinkChannel?) { self.channel = channel }
	var value: LinkChannel? {
		get { lock.withLock { channel } }
		set { lock.withLock { channel = newValue } }
	}
}

private actor Counter {
	var value = 0
	func bump() { value += 1 }
}

private nonisolated final class Tally: @unchecked Sendable {
	private let lock = NSLock()
	private var count = 0
	var value: Int { lock.withLock { count } }
	func bump() { lock.withLock { count += 1 } }
}

@Suite struct PluginAssetCacheTests {
	private func tempDirectory() -> URL {
		FileManager.default.temporaryDirectory.appending(path: "astravia-plugin-assets-\(UUID().uuidString)", directoryHint: .isDirectory)
	}

	private let page = PluginAssetRef(pluginId: nil, revision: "h1", path: "index.html")
	private let manifest = PluginAssetRef(pluginId: "p", revision: "1", path: "dist/mf-manifest.json")

	@Test func fetchesEveryChunkThenServesFromDisk() async throws {
		let server = FakeAssetServer()
		server.files["host/h1/index.html"] = Data("<html>hello</html>".utf8)
		let directory = tempDirectory()
		defer { try? FileManager.default.removeItem(at: directory) }
		let cache = PluginAssetCache(directory: directory, fetch: server.serve)

		let asset = try await cache.asset(page)
		#expect(asset.data == Data("<html>hello</html>".utf8))
		#expect(asset.mimeType == "text/html")
		#expect(server.requests.map(\.offset) == [0, 4, 8, 12, 16], "chunks follow the offset the file has reached")
		#expect(server.requests.allSatisfy { $0.pluginId == nil && $0.revision == "h1" && $0.path == "index.html" })

		_ = try await cache.asset(page)
		#expect(server.requests.count == 5, "the second read is the disk's")

		// A new launch finds the files the last one wrote.
		let relaunched = PluginAssetCache(directory: directory, fetch: server.serve)
		#expect(try await relaunched.asset(page).data == asset.data)
		#expect(server.requests.count == 5)
	}

	@Test func asksForAPluginFileByItsIdAndRevision() async throws {
		let server = FakeAssetServer()
		server.chunkBytes = 100
		server.files["p/1/dist/mf-manifest.json"] = Data("{}".utf8)
		let directory = tempDirectory()
		defer { try? FileManager.default.removeItem(at: directory) }
		let cache = PluginAssetCache(directory: directory, fetch: server.serve)
		let asset = try await cache.asset(manifest)
		#expect(asset.mimeType == "application/json", "the type follows the extension, the one thing a module load is strict about")
		#expect(server.requests == [RemotePluginAssetRequest(pluginId: "p", revision: "1", path: "dist/mf-manifest.json", offset: 0)])
	}

	@Test func asksForSmallChunksOnP2PAndLeavesLengthOutOtherwise() async throws {
		let server = FakeAssetServer()
		server.chunkBytes = 4
		server.files["host/h1/index.html"] = Data("0123456789".utf8)
		let channel = ChannelBox(.p2p)
		let directory = tempDirectory()
		defer { try? FileManager.default.removeItem(at: directory) }
		let cache = PluginAssetCache(directory: directory, fetch: server.serve, chunkBytes: { RemoteFileReader.chunkBytes(on: channel.value) })
		_ = try await cache.asset(page)
		#expect(server.requests.map(\.length) == [128 * 1024, 128 * 1024, 128 * 1024])

		let other = FakeAssetServer()
		other.chunkBytes = 4
		other.files["host/h1/index.html"] = Data("0123456789".utf8)
		channel.value = .relay
		let relayed = PluginAssetCache(directory: directory.appending(path: "relay"), fetch: other.serve, chunkBytes: { RemoteFileReader.chunkBytes(on: channel.value) })
		_ = try await relayed.asset(page)
		#expect(other.requests.allSatisfy { $0.length == nil })
		#expect(RemotePluginAssetRequest(revision: "1", path: "a", length: 5).json["length"]?.numberValue == 5)
		#expect(RemotePluginAssetRequest(revision: "1", path: "a").json["length"] == nil)
	}

	@Test func sharesOneFetchBetweenConcurrentRequestsForTheSameFile() async throws {
		let server = FakeAssetServer()
		server.chunkBytes = 100
		server.files["host/h1/index.html"] = Data("page".utf8)
		let release = AsyncGate()
		server.gate = { await release.wait() }
		let directory = tempDirectory()
		defer { try? FileManager.default.removeItem(at: directory) }
		let cache = PluginAssetCache(directory: directory, fetch: server.serve)

		let ref = page
		let readers = (0 ..< 5).map { _ in Task { try await cache.asset(ref).data } }
		#expect(await eventually { !server.requests.isEmpty })
		await sleep(ms: 50)
		await release.open()
		for reader in readers { #expect(try await reader.value == Data("page".utf8)) }
		#expect(server.requests.count == 1)
	}

	@Test func leavesNothingBehindWhenAFetchFails() async throws {
		let server = FakeAssetServer()
		server.files["host/h1/index.html"] = Data("0123456789".utf8)
		let counter = Counter()
		let directory = tempDirectory()
		defer { try? FileManager.default.removeItem(at: directory) }
		// The link drops after the second chunk.
		let flaky: PluginAssetCache.Fetch = { request in
			await counter.bump()
			if await counter.value == 3 { throw LinkOfflineError() }
			return try await server.serve(request)
		}
		let cache = PluginAssetCache(directory: directory, fetch: flaky)
		await #expect(throws: PluginViewError.offline) { _ = try await cache.asset(self.page) }
		#expect(try await cache.asset(page).data == Data("0123456789".utf8), "a half-fetched file was not kept")
	}

	@Test func refusesEmptyOutOfOrderAndOverlongChunks() async throws {
		let directory = tempDirectory()
		defer { try? FileManager.default.removeItem(at: directory) }
		let stuck = PluginAssetCache(directory: directory.appending(path: "a")) { _ in
			RemotePluginAssetChunk(data: Data(), offset: 0, size: 10, mimeType: "text/plain")
		}
		await #expect(throws: PluginViewError.self) { _ = try await stuck.asset(self.page) }
		let skipping = PluginAssetCache(directory: directory.appending(path: "b")) { _ in
			RemotePluginAssetChunk(data: Data("ab".utf8), offset: 5, size: 10, mimeType: "text/plain")
		}
		await #expect(throws: PluginViewError.self) { _ = try await skipping.asset(self.page) }
		let overlong = PluginAssetCache(directory: directory.appending(path: "c")) { _ in
			RemotePluginAssetChunk(data: Data("abcdef".utf8), offset: 0, size: 3, mimeType: "text/plain")
		}
		await #expect(throws: PluginViewError.self) { _ = try await overlong.asset(self.page) }
		let huge = PluginAssetCache(directory: directory.appending(path: "d")) { _ in
			RemotePluginAssetChunk(data: Data("a".utf8), offset: 0, size: PluginAssetCache.maxBytes + 1, mimeType: "text/plain")
		}
		await #expect(throws: PluginViewError.tooLarge) { _ = try await huge.asset(self.page) }
	}

	@Test func asksForTheViewListAgainWhenARevisionIsStale() async throws {
		let server = FakeAssetServer()
		server.failure = RemoteRequestError("revision changed", code: .fileChanged)
		let stale = Tally()
		let directory = tempDirectory()
		defer { try? FileManager.default.removeItem(at: directory) }
		let cache = PluginAssetCache(directory: directory, fetch: server.serve, onStale: { stale.bump() })
		await #expect(throws: PluginViewError.stale) { _ = try await cache.asset(self.manifest) }
		#expect(stale.value == 1)
		#expect(server.requests.count == 1, "the same revision would only answer the same")
	}

	@Test func dropsFilesOfRevisionsTheDesktopNoLongerHas() async throws {
		let server = FakeAssetServer()
		server.chunkBytes = 100
		server.files["host/h1/index.html"] = Data("one".utf8)
		server.files["host/h2/index.html"] = Data("two".utf8)
		server.files["p/1/dist/mf-manifest.json"] = Data("{}".utf8)
		server.files["p/2/dist/mf-manifest.json"] = Data("{ }".utf8)
		server.files["gone/1/dist/mf-manifest.json"] = Data("{}".utf8)
		let directory = tempDirectory()
		defer { try? FileManager.default.removeItem(at: directory) }
		let cache = PluginAssetCache(directory: directory, fetch: server.serve)
		let refs = [
			page, PluginAssetRef(pluginId: nil, revision: "h2", path: "index.html"),
			manifest, PluginAssetRef(pluginId: "p", revision: "2", path: "dist/mf-manifest.json"),
			PluginAssetRef(pluginId: "gone", revision: "1", path: "dist/mf-manifest.json"),
		]
		for ref in refs { _ = try await cache.asset(ref) }
		#expect(server.requests.count == 5)

		let plugin = try #require(RemoteAPI.readPluginBundle(bundle("p", revision: "2")))
		await cache.retain(RemotePluginViews(hostVersion: "h2", views: [RemotePluginView(toolName: "t", plugin: plugin)]))

		for ref in [refs[1], refs[3]] { _ = try await cache.asset(ref) }
		#expect(server.requests.count == 5, "the current host page and revision stay")
		for ref in [refs[0], refs[2], refs[4]] { _ = try await cache.asset(ref) }
		#expect(server.requests.count == 8, "an old host page, an old revision and a removed plugin are fetched again")
	}

	@Test func keepsHostileNamesInsideItsFolder() async throws {
		let server = FakeAssetServer()
		server.chunkBytes = 100
		server.files["../../x/a"] = Data("x".utf8)
		let directory = tempDirectory()
		defer { try? FileManager.default.removeItem(at: directory) }
		let cache = PluginAssetCache(directory: directory.appending(path: "inner"), fetch: server.serve)
		_ = try await cache.asset(PluginAssetRef(pluginId: "../..", revision: "x", path: "a"))
		_ = try? await cache.asset(PluginAssetRef(pluginId: "p", revision: "..%2F", path: "a"))
		let outside = try FileManager.default.contentsOfDirectory(atPath: directory.path)
		#expect(outside == ["inner"])
	}
}

/// Holds callers until it is opened.
private actor AsyncGate {
	private var opened = false
	private var waiting: [CheckedContinuation<Void, Never>] = []

	func wait() async {
		if opened { return }
		await withCheckedContinuation { waiting.append($0) }
	}

	func open() {
		opened = true
		waiting.forEach { $0.resume() }
		waiting = []
	}
}

@Suite struct PluginViewBridgeTests {
	private func plugin() throws -> RemotePluginBundle { try #require(RemoteAPI.readPluginBundle(bundle())) }

	@Test func sendsTheViewTheToolCallAndTheThemeToTheirPage() throws {
		let call = PluginViewCall(toolCallId: "c1", toolName: "render_ui", argsJSON: "{\"title\":\"表单\",\"fields\":[1,2]}", status: .success, result: "ok", isError: false)
		let message = NativeToPage.render(view: try plugin(), call: call, locale: "zh", mode: .dark)
		let json = message.json
		#expect(json["type"]?.stringValue == "render")
		#expect(json["locale"]?.stringValue == "zh")
		#expect(json["mode"]?.stringValue == "dark")
		#expect(json["view"]?["remoteName"]?.stringValue == "genui")
		#expect(json["toolCall"]?["args"]?["title"]?.stringValue == "表单")
		#expect(json["toolCall"]?["status"]?.stringValue == "success")
		#expect(json["toolCall"]?["result"]?.stringValue == "ok")
		#expect(json["toolCall"]?["isError"]?.boolValue == false)
		#expect(message.script.hasPrefix("window.__astraviaHost.receive({"))
		#expect(message.script.hasSuffix("})"))
	}

	@Test func aPendingCallCarriesNoResultAndArgumentsThatAreNotAnObjectBecomeEmpty() throws {
		let pending = PluginViewCall(toolCallId: "c1", toolName: "render_ui", argsJSON: "[1]", status: PluginViewStatus(.generating))
		let json = NativeToPage.render(view: try plugin(), call: pending, locale: "en", mode: .light).json
		#expect(json["toolCall"]?["status"]?.stringValue == "pending")
		#expect(json["toolCall"]?["args"] == .object([:]))
		#expect(json["toolCall"]?["result"] == nil)
		#expect(PluginViewStatus(.running) == .pending)
		#expect(PluginViewStatus(.done) == .success)
		#expect(PluginViewStatus(.failed) == .error)
	}

	@Test func repliesWithAValueOrAMessage() {
		let ok = NativeToPage.reply(id: "7", result: .success(["files": ["a.json"]])).json
		#expect(ok["ok"]?.boolValue == true)
		#expect(ok["id"]?.stringValue == "7")
		#expect(ok["value"]?["files"]?.arrayValue?.count == 1)
		let failed = NativeToPage.reply(id: "8", result: .failure(.failed("no permission"))).json
		#expect(failed["ok"]?.boolValue == false)
		#expect(failed["error"]?["message"]?.stringValue == "no permission")
	}

	@Test func readsEveryMessageThePageSends() {
		#expect(PageToNative(["type": "ready"]) == .ready)
		#expect(PageToNative(["type": "size", "height": 312.5]) == .size(height: 312.5))
		#expect(PageToNative(["type": "call", "id": "1", "pluginId": "p", "method": "storage.list", "args": ["dir"]]) == .call(id: "1", pluginId: "p", method: "storage.list", args: ["dir"]))
		#expect(PageToNative(["type": "sendPrompt", "id": "2", "text": "提交了"]) == .sendPrompt(id: "2", text: "提交了"))
		#expect(PageToNative(["type": "notify", "message": "saved", "variant": "success"]) == .notify(message: "saved", variant: "success"))
		#expect(PageToNative(["type": "notify", "message": "saved"]) == .notify(message: "saved", variant: nil))
		#expect(PageToNative(["type": "failed", "message": "boom"]) == .failed(message: "boom"))
	}

	@Test func ignoresWhatIsNotTheBridgesShape() {
		#expect(PageToNative(["type": "size"]) == nil)
		#expect(PageToNative(["type": "size", "height": -1]) == nil)
		#expect(PageToNative(["type": "call", "id": "1"]) == nil)
		#expect(PageToNative(["type": "sendPrompt", "text": "x"]) == nil)
		#expect(PageToNative(["type": "unknown"]) == nil)
		#expect(PageToNative("ready") == nil)
		#expect(PageToNative(nil) == nil)
	}

	@Test func readsAScriptMessageBody() {
		let body: [String: Any] = ["type": "call", "id": "9", "pluginId": "p", "method": "storage.readFile", "args": ["a.json", NSNull(), 3, true]]
		#expect(PageToNative(body: body) == .call(id: "9", pluginId: "p", method: "storage.readFile", args: ["a.json", .null, 3, true]))
		#expect(PageToNative(body: "ready") == nil)
		#expect(PageToNative(body: Date()) == nil)
	}

	@Test func answersSendPromptTheWayTheSdkReadsIt() {
		#expect(PluginSendPromptReply.sent["status"]?.stringValue == "sent")
		let failed = PluginSendPromptReply.failed("offline")
		#expect(failed["status"]?.stringValue == "failed")
		#expect(failed["error"]?["message"]?.stringValue == "offline")
	}

	@Test func choosesChineseOnlyForAChineseSystem() {
		#expect(PluginViewLocale.code(for: ["zh-Hans-CN", "en"]) == "zh")
		#expect(PluginViewLocale.code(for: ["en-US", "zh-Hans"]) == "en")
		#expect(PluginViewLocale.code(for: []) == "en")
	}

	@Test func remembersHeightsPerCallWithinBounds() {
		let heights = PluginViewHeights(capacity: 2)
		#expect(heights.height(for: "a") == nil)
		#expect(heights.remember(240, for: "a") == 240)
		#expect(heights.remember(1, for: "b") == PluginViewHeights.minimum)
		#expect(heights.remember(.infinity, for: "c") == PluginViewHeights.minimum)
		#expect(heights.remember(1e9, for: "b") == PluginViewHeights.maximum)
		#expect(heights.height(for: "a") == nil, "the oldest goes first")
		#expect(heights.height(for: "b") == PluginViewHeights.maximum)
	}
}

@Suite struct ChatTurnsPluginViewTests {
	private func tool(_ id: String, _ name: String, _ status: ToolCardStatus = .done) -> ToolCard {
		ToolCard(toolCallId: id, toolName: name, status: status)
	}

	private func reply(_ id: String, text: String = "", tools: [ToolCard] = [], streaming: Bool = false) -> TranscriptItem {
		.assistant(AssistantTurn(id: id, text: text, thinking: "", tools: tools, streaming: streaming, at: 1))
	}

	@Test func aViewToolBreaksOutOfTheFoldedGroup() throws {
		let blocks = ChatTurns.build([
			.user(id: "u1", text: "做个表单", at: 1),
			reply("a1", text: "好的", tools: [tool("t1", "bash"), tool("t2", "render_ui"), tool("t3", "bash")]),
		], viewTools: ["render_ui"])
		guard case let .turn(turn) = blocks[1] else { Issue.record("no turn"); return }
		#expect(turn.segments == [
			.text(id: "a1-text", text: "好的"),
			.work(id: "a1-work", steps: [.tool(tool("t1", "bash"))]),
			.view(tool("t2", "render_ui")),
			.work(id: "a1-work-2", steps: [.tool(tool("t3", "bash"))]),
		])
	}

	@Test func theGroupsAndRowIdsHoldStillWhileTheViewStreamsIn() throws {
		let before = ChatLines.build([
			.user(id: "u1", text: "x", at: 1),
			reply("a1", tools: [tool("t1", "bash"), tool("t2", "render_ui", .generating)], streaming: true),
		], viewTools: ["render_ui"]).lines.map(\.id)
		let after = ChatLines.build([
			.user(id: "u1", text: "x", at: 1),
			reply("a1", tools: [tool("t1", "bash"), tool("t2", "render_ui", .done), tool("t3", "bash")], streaming: true),
		], viewTools: ["render_ui"]).lines.map(\.id)
		#expect(Array(after.prefix(before.count)) == before)
	}

	@Test func withoutViewToolsNothingChanges() {
		let items: [TranscriptItem] = [.user(id: "u1", text: "x", at: 1), reply("a1", tools: [tool("t1", "bash"), tool("t2", "render_ui")])]
		let blocks = ChatTurns.build(items)
		guard case let .turn(turn) = blocks[1] else { Issue.record("no turn"); return }
		#expect(turn.segments == [.work(id: "a1-work", steps: [.tool(tool("t1", "bash")), .tool(tool("t2", "render_ui"))])])
	}
}

/// The phone against a scripted desktop that does or does not serve plugin views.
@Suite(.serialized) struct AppModelPluginViewTests {
	private final class Desktop {
		var views: JSONValue = viewsPayload()
		var connection: RemoteConnection?
		let log = RequestLog()
		let files: [String: Data] = ["host/h1/index.html": Data("<html>host</html>".utf8)]
	}

	private func pairedModel(serves: Bool, desktop script: Desktop) async throws -> (AppModel, FakeDesktop) {
		let desktop = FakeDesktop()
		desktop.onHello = { _ in .approve }
		desktop.onRequest = { connection, request in
			script.connection = connection
			script.log.entries.append(request)
			switch request.method {
			case .sessionList:
				var status: [String: JSONValue] = ["deviceName": "MacBook Pro", "lanEndpoints": [], "relayEnabled": false, "runningSessionCount": 0]
				if serves { status["pluginViews"] = true }
				try? connection.respond(requestId: request.requestId, success: true, payload: ["sessions": [
					["id": "s1", "projectCwd": "/conv", "projectName": "对话", "title": "表单", "updatedAt": 1, "status": "idle", "live": false],
				]])
				_ = try? connection.emitEvent(.deviceStatus, payload: .object(status))
			case .pluginViews:
				try? connection.respond(requestId: request.requestId, success: true, payload: script.views)
			case .pluginAsset:
				let key = "\(request.payload?["pluginId"]?.stringValue ?? "host")/\(request.payload?["revision"]?.stringValue ?? "")/\(request.payload?["path"]?.stringValue ?? "")"
				if let file = script.files[key] {
					try? connection.respond(requestId: request.requestId, success: true, payload: ["data": .string(file.base64EncodedString()), "offset": 0, "size": .number(Double(file.count)), "mimeType": "text/html"])
				} else {
					try? connection.respond(requestId: request.requestId, success: false, error: RemoteError(code: .fileChanged, message: "stale", retryable: true))
				}
			case .toolCall:
				try? connection.respond(requestId: request.requestId, success: true, payload: ["toolCallId": request.payload?["toolCallId"] ?? .null, "toolName": "render_ui", "args": "{\"title\":\"整份参数\"}", "result": "done"])
			case .pluginCall:
				if request.payload?["pluginId"]?.stringValue == "inactive" {
					try? connection.respond(requestId: request.requestId, success: false, error: RemoteError(code: .busy, message: "not active", retryable: true))
				} else {
					try? connection.respond(requestId: request.requestId, success: true, payload: ["result": ["files": ["a.json"]]])
				}
			default:
				try? connection.respond(requestId: request.requestId, success: true, payload: [:])
			}
		}
		let directory = FileManager.default.temporaryDirectory.appending(path: "astravia-model-assets-\(UUID().uuidString)", directoryHint: .isDirectory)
		var platform = AppPlatform.memory(createTransport: desktop.createTransport)
		platform.pluginAssetsDirectory = directory
		let model = AppModel(platform: platform)
		model.start()
		let invite = PairingURI.build(RemotePairingInvite(pairingId: "pair-1234567890abcdef", mobileSecret: "secret-1234567890abcdef", desktopIdentityKey: desktop.identityKey, desktopName: "MacBook Pro", lanEndpoints: ["192.168.1.20:43117"]))
		#expect(await model.pairWithCode(invite))
		#expect(await eventually { model.sessions.map(\.id) == ["s1"] && model.link.desktop != nil })
		return (model, desktop)
	}

	private func methods(_ script: Desktop) -> [RemoteRequestMethod] { script.log.entries.map(\.method) }

	@Test func neverSendsPluginRequestsToADesktopThatDoesNotDeclareThem() async throws {
		let script = Desktop()
		let (model, desktop) = try await pairedModel(serves: false, desktop: script)
		defer { withExtendedLifetime(desktop) {} }
		await sleep(ms: 150)
		#expect(!model.canShowPluginViews)
		#expect(model.pluginViews == .empty)
		await #expect(throws: PluginViewError.unsupportedDesktop) { _ = try await model.toolCall("s1", toolCallId: "c1") }
		await #expect(throws: PluginViewError.unsupportedDesktop) { _ = try await model.callPlugin(pluginId: "p", method: "storage.list", args: []) }
		_ = try? script.connection?.emitEvent(.pluginViews, payload: viewsPayload())
		await sleep(ms: 100)
		#expect(model.pluginViews == .empty, "what a desktop pushes without declaring it is not taken")
		let plugin: Set<RemoteRequestMethod> = [.pluginViews, .pluginAsset, .toolCall, .pluginCall]
		#expect(!methods(script).contains(where: plugin.contains))
	}

	@Test func readsTheViewListOnConnectAndFollowsTheEvent() async throws {
		let script = Desktop()
		let (model, desktop) = try await pairedModel(serves: true, desktop: script)
		defer { withExtendedLifetime(desktop) {} }
		#expect(await eventually { model.pluginViews.hostVersion == "h1" })
		#expect(model.pluginView(for: "render_ui")?.plugin.id == "astravia-generative-ui")
		#expect(model.pluginView(for: "bash") == nil)

		_ = try script.connection?.emitEvent(.pluginViews, payload: ["hostVersion": "h2", "views": [["toolName": "render_chart", "plugin": bundle("charts")]]])
		#expect(await eventually { model.pluginViews.hostVersion == "h2" })
		#expect(model.pluginViews.toolNames == ["render_chart"])
	}

	@Test func servesTheHostPageFromTheDesktopOnceAndFromDiskAfter() async throws {
		let script = Desktop()
		let (model, desktop) = try await pairedModel(serves: true, desktop: script)
		defer { withExtendedLifetime(desktop) {} }
		#expect(await eventually { model.pluginViews.hostVersion == "h1" })
		let ref = try #require(PluginAssetRef(urlPath: "/host/h1/index.html"))
		let asset = try await model.pluginAssets.asset(ref)
		#expect(String(data: asset.data, encoding: .utf8) == "<html>host</html>")
		_ = try await model.pluginAssets.asset(ref)
		#expect(methods(script).count { $0 == .pluginAsset } == 1)
	}

	@Test func refreshesTheViewListWhenAFileIsStale() async throws {
		let script = Desktop()
		let (model, desktop) = try await pairedModel(serves: true, desktop: script)
		defer { withExtendedLifetime(desktop) {} }
		#expect(await eventually { model.pluginViews.hostVersion == "h1" })
		let before = methods(script).count { $0 == .pluginViews }
		script.views = viewsPayload(host: "h3")
		await #expect(throws: PluginViewError.stale) { _ = try await model.pluginAssets.asset(PluginAssetRef(pluginId: "p", revision: "old", path: "a.js")) }
		#expect(await eventually { model.pluginViews.hostVersion == "h3" })
		#expect(methods(script).count { $0 == .pluginViews } == before + 1)
	}

	@Test func fetchesAWholeToolCallInTheSessionAndForwardsStorageCalls() async throws {
		let script = Desktop()
		let (model, desktop) = try await pairedModel(serves: true, desktop: script)
		defer { withExtendedLifetime(desktop) {} }
		#expect(await eventually { model.canShowPluginViews })

		let call = try await model.toolCall("s1", toolCallId: "c1")
		#expect(call.args == "{\"title\":\"整份参数\"}")
		#expect(call.result == "done")
		let request = try #require(script.log.entries.last { $0.method == .toolCall })
		#expect(request.sessionId == "s1")
		#expect(request.payload?["toolCallId"]?.stringValue == "c1")

		let listed = try await model.callPlugin(pluginId: "astravia-generative-ui", method: "storage.list", args: ["dir"])
		#expect(listed["files"]?.arrayValue?.count == 1)
		let sent = try #require(script.log.entries.last { $0.method == .pluginCall })
		#expect(sent.payload?["method"]?.stringValue == "storage.list")
		#expect(sent.payload?["args"]?.arrayValue == ["dir"])

		await #expect(throws: PluginViewError.busy) { _ = try await model.callPlugin(pluginId: "inactive", method: "storage.list", args: []) }
		let before = methods(script).count { $0 == .pluginCall }
		await #expect(throws: PluginViewError.self) { _ = try await model.callPlugin(pluginId: "p", method: "ui.notify", args: []) }
		#expect(methods(script).count { $0 == .pluginCall } == before, "only the three storage methods leave the phone")
	}
}

@Suite struct PluginViewRetryTests {
	private func stamp(host: String = "h1", id: String = "p", revision: String = "1") -> PluginViewStamp {
		PluginViewStamp(hostVersion: host, pluginId: id, revision: revision)
	}

	@Test func retriesWhenTheRevisionOrHostChanges() {
		#expect(PluginViewStamp.shouldRetry(failedFor: stamp(), now: stamp(revision: "2")))
		#expect(PluginViewStamp.shouldRetry(failedFor: stamp(), now: stamp(host: "h2")))
	}

	@Test func staysFailedForTheSameBuildOrWhenNothingFailed() {
		#expect(!PluginViewStamp.shouldRetry(failedFor: stamp(), now: stamp()))
		#expect(!PluginViewStamp.shouldRetry(failedFor: nil, now: stamp(revision: "2")))
	}
}

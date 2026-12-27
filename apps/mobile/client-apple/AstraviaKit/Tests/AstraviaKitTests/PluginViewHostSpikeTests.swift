import Foundation
import Testing
import WebKit
@testable import AstraviaKit

/// Opt-in spike: loads the real plugin view host page and a real plugin through the same
/// `WKURLSchemeHandler` and cache the app uses, in a macOS `WKWebView`, and checks that the page
/// reports `ready`, draws a `render_ui` call (`size` above zero) and never says `failed`. It proves
/// WebKit runs ES modules and Module Federation over the custom scheme.
///
///     cd apps/desktop && bun run build:plugin-view-host
///     ASTRAVIA_PLUGIN_VIEW_HOST_DIR=$PWD/dist/plugin-view-host \
///     ASTRAVIA_PLUGIN_DIR=~/.astravia/plugins/astravia-generative-ui/versions/0.1.1 \
///       swift test --no-parallel --filter PluginViewHostSpike
@Suite(.serialized, .enabled(if: SpikeEnvironment.available, "needs ASTRAVIA_PLUGIN_VIEW_HOST_DIR and ASTRAVIA_PLUGIN_DIR"))
struct PluginViewHostSpikeTests {
	@Test func hostPageLoadsARealPluginAndDrawsItsView() async throws {
		let environment = try #require(SpikeEnvironment.read())
		let bundle = try environment.bundle()
		let cache = PluginAssetCache(
			directory: FileManager.default.temporaryDirectory.appending(path: "astravia-spike-\(UUID().uuidString)", directoryHint: .isDirectory),
			fetch: environment.serve
		)
		let probe = PageProbe()
		let configuration = WKWebViewConfiguration()
		configuration.websiteDataStore = .nonPersistent()
		configuration.setURLSchemeHandler(PluginViewSchemeHandler { cache }, forURLScheme: PluginViewSchemeHandler.scheme)
		configuration.userContentController.add(probe, name: "astraviaHost")
		let web = WKWebView(frame: CGRect(x: 0, y: 0, width: 390, height: 800), configuration: configuration)
		probe.web = web
		probe.render = NativeToPage.render(
			view: bundle,
			call: PluginViewCall(
				toolCallId: "spike-1",
				toolName: "render_ui",
				argsJSON: #"{"blocks":[{"type":"heading","text":"Spike"},{"type":"text","text":"Rendered by the host page over astravia-view."}]}"#,
				status: .success,
				result: "ok",
				isError: false
			),
			locale: "en",
			mode: .light
		)
		web.load(URLRequest(url: try #require(PluginViewSchemeHandler.hostPage(SpikeEnvironment.hostVersion))))

		let drew = await probe.waitForSize(seconds: 45)
		#expect(probe.received.contains(.ready), "the page announces itself")
		#expect(probe.failure == nil, "the page reports no failure: \(probe.failure ?? "")")
		#expect(drew > 0, "a render_ui call has a height; messages: \(probe.received)")
		withExtendedLifetime(web) {}
	}
}

/// What the spike needs from the environment, and the files it serves.
nonisolated struct SpikeEnvironment: Sendable {
	static let hostVersion = "spike"
	let hostDir: URL
	let pluginDir: URL

	static var available: Bool { read() != nil }

	static func read() -> SpikeEnvironment? {
		let env = ProcessInfo.processInfo.environment
		guard let host = env["ASTRAVIA_PLUGIN_VIEW_HOST_DIR"], let plugin = env["ASTRAVIA_PLUGIN_DIR"], !host.isEmpty, !plugin.isEmpty else { return nil }
		return SpikeEnvironment(
			hostDir: URL(fileURLWithPath: (host as NSString).expandingTildeInPath),
			pluginDir: URL(fileURLWithPath: (plugin as NSString).expandingTildeInPath)
		)
	}

	/// The desktop's `plugin.asset`: the page's own files for `spike`, the plugin directory for its id; 64 KB at a time.
	var serve: PluginAssetCache.Fetch {
		let host = hostDir, plugin = pluginDir
		return { request in
			let root = request.pluginId == nil ? host : plugin
			let file = root.appending(path: request.path)
			guard file.standardizedFileURL.path.hasPrefix(root.standardizedFileURL.path),
			      let data = try? Data(contentsOf: file)
			else { throw PluginViewError.notFound }
			let end = min(data.count, request.offset + 64 * 1024)
			return RemotePluginAssetChunk(data: data.subdata(in: request.offset ..< end), offset: request.offset, size: data.count, mimeType: "application/octet-stream")
		}
	}
}

extension SpikeEnvironment {
	/// The bundle the desktop would announce for this plugin, read from its `plugin.json`.
	@MainActor func bundle() throws -> RemotePluginBundle {
		let manifest = try JSONValue.parse(Data(contentsOf: pluginDir.appending(path: "plugin.json")))
		var locales: [String: String] = [:]
		for name in (try? FileManager.default.contentsOfDirectory(atPath: pluginDir.appending(path: "locales").path)) ?? [] where name.hasSuffix(".json") {
			locales[String(name.dropLast(5))] = "locales/\(name)"
		}
		return RemotePluginBundle(
			id: try #require(manifest["id"]?.stringValue),
			version: manifest["version"]?.stringValue ?? "0",
			revision: manifest["version"]?.stringValue ?? "0",
			remoteName: try #require(manifest["moduleFederation"]?["remoteName"]?.stringValue),
			expose: try #require(manifest["moduleFederation"]?["expose"]?.stringValue),
			entry: try #require(manifest["entry"]?.stringValue),
			styles: (manifest["styles"]?.arrayValue ?? []).compactMap(\.stringValue),
			locales: locales,
			defaultLocale: manifest["defaultLocale"]?.stringValue ?? "en",
			permissions: (manifest["permissions"]?.arrayValue ?? []).compactMap(\.stringValue)
		)
	}
}

/// Plays the app's part: answers `ready` with the render message and records what the page says.
private final class PageProbe: NSObject, WKScriptMessageHandler {
	weak var web: WKWebView?
	var render: NativeToPage?
	private(set) var received: [PageToNative] = []
	private(set) var failure: String?
	private var height = 0.0

	func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
		guard let page = PageToNative(body: message.body) else { return }
		received.append(page)
		switch page {
		case .ready:
			if let render { web?.evaluateJavaScript(render.script, completionHandler: nil) }
		case let .size(value):
			height = max(height, value)
		case let .failed(message):
			failure = message
		default:
			break
		}
	}

	/// The first height the page reports, or zero when it fails or stays silent.
	func waitForSize(seconds: Double) async -> Double {
		let deadline = Date().addingTimeInterval(seconds)
		while height == 0, failure == nil, Date() < deadline {
			try? await Task.sleep(for: .milliseconds(50))
		}
		return height
	}
}

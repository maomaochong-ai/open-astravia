import Foundation
import SwiftUI
import AstraviaKit
import WebKit
import os

private let log = Logger(subsystem: "com.astravia.mobile", category: "plugin-view")

/// What every plugin view shares: the heights the views had, the calls fetched for them and the load limit.
/// There is no shared `WKProcessPool`: since iOS 15 WebKit ignores more than one and shares the process itself.
enum PluginViewRuntime {
	/// By tool call, so a row the chat list recycled is rebuilt at the height it had and does not jump.
	static let heights = PluginViewHeights()
	/// Whole tool calls already fetched; a finished call never changes.
	static let calls = PluginToolCalls()
	/// How long a page may take to report its first size before the card gives up on it.
	static let loadTimeout: Duration = .seconds(60)
}

/// The tool calls fetched for plugin views, so scrolling back to one does not ask the desktop again.
final class PluginToolCalls {
	private var calls: [String: RemoteToolCall] = [:]
	private var order: [String] = []

	func call(for toolCallId: String) -> RemoteToolCall? { calls[toolCallId] }

	func remember(_ call: RemoteToolCall) {
		if calls.updateValue(call, forKey: call.toolCallId) == nil { order.append(call.toolCallId) }
		if order.count > 100 { calls[order.removeFirst()] = nil }
	}
}

/// A tool call a plugin draws itself (ADR-0173): a placeholder while it is generated, then the
/// plugin's own view in a web view, or an explanation with the raw call when the view cannot be shown.
struct PluginViewCard: View {
	let tool: ToolCard
	/// The desktop's id of the session the call belongs to.
	let sessionId: String
	@Environment(AppModel.self) private var model
	@Environment(\.colorScheme) private var colorScheme
	@Environment(\.locale) private var locale
	@State private var phase: Phase = .loading
	@State private var height: Double?
	@State private var attempt = 0
	/// The build the page failed for; a different host or plugin revision loads it again.
	@State private var failedStamp: PluginViewStamp?

	init(tool: ToolCard, sessionId: String) {
		self.tool = tool
		self.sessionId = sessionId
		// A row the list rebuilt starts from the call it already fetched, so it does not flash a placeholder.
		_phase = State(initialValue: PluginViewRuntime.calls.call(for: tool.toolCallId).map(Phase.ready) ?? .loading)
	}

	private enum Phase {
		case loading
		case ready(RemoteToolCall)
		case failed(RemoteToolCall?)
	}

	private struct FetchKey: Equatable {
		var toolCallId: String
		var finished: Bool
		var online: Bool
		var attempt: Int
	}

	private func stamp(_ view: RemotePluginView) -> PluginViewStamp {
		PluginViewStamp(hostVersion: model.pluginViews.hostVersion, pluginId: view.plugin.id, revision: view.plugin.revision)
	}

	private var finished: Bool { tool.status == .done || tool.status == .failed }

	var body: some View {
		if let view = model.pluginView(for: tool.toolName) {
			Group {
				if !finished {
					PluginViewPlaceholder(text: L10n.Chat.pluginViewGenerating)
				} else {
					switch phase {
					case .loading:
						PluginViewPlaceholder(text: L10n.Chat.pluginViewLoading)
					case let .ready(call):
						webView(view, call)
					case let .failed(call):
						PluginViewFailedCard(tool: tool, call: call, retry: { attempt += 1 })
					}
				}
			}
			.padding(.bottom, 8)
			.onChange(of: stamp(view)) { _, now in
				if case .failed = phase, PluginViewStamp.shouldRetry(failedFor: failedStamp, now: now) { attempt += 1 }
			}
			.task(id: FetchKey(toolCallId: tool.toolCallId, finished: finished, online: model.canShowPluginViews, attempt: attempt)) {
				await fetch()
			}
		} else {
			ToolCardView(tool: tool)
		}
	}

	private func webView(_ view: RemotePluginView, _ call: RemoteToolCall) -> some View {
		let shown = height ?? PluginViewRuntime.heights.height(for: tool.toolCallId)
		return PluginWebView(
			model: model,
			sessionId: sessionId,
			view: view,
			hostVersion: model.pluginViews.hostVersion,
			call: PluginViewCall(
				toolCallId: tool.toolCallId,
				toolName: tool.toolName,
				argsJSON: call.args,
				status: tool.status == .failed || call.isError ? .error : .success,
				result: call.result,
				isError: call.isError
			),
			mode: colorScheme == .dark ? .dark : .light,
			locale: PluginViewLocale.code(for: [locale.identifier]),
			onSize: { height = PluginViewRuntime.heights.remember($0, for: tool.toolCallId) },
			onFailure: { message in
				log.error("view \(tool.toolName, privacy: .public) failed: \(message, privacy: .public)")
				failedStamp = stamp(view)
				phase = .failed(call)
			}
		)
		.frame(height: shown ?? 96)
		.frame(maxWidth: .infinity)
		.overlay {
			if shown == nil { ProgressView().controlSize(.small) }
		}
	}

	private func fetch() async {
		guard finished else { return }
		if let known = PluginViewRuntime.calls.call(for: tool.toolCallId) {
			if case .ready = phase { return }
			phase = .ready(known)
			return
		}
		guard model.canShowPluginViews else {
			phase = .failed(nil)
			return
		}
		if case .failed = phase { phase = .loading }
		do {
			let call = try await model.toolCall(sessionId, toolCallId: tool.toolCallId)
			PluginViewRuntime.calls.remember(call)
			phase = .ready(call)
		} catch {
			log.error("tool.call failed: \(error.message, privacy: .public)")
			phase = .failed(nil)
		}
	}
}

/// The card shown in the view's place while the call is generated or its files are on the way.
private struct PluginViewPlaceholder: View {
	let text: String

	var body: some View {
		HStack(spacing: 10) {
			Image(systemName: "sparkles")
				.font(.system(size: 14, weight: .medium))
				.foregroundStyle(Theme.ink2)
				.frame(width: 18)
			Text(text)
				.font(.subheadline)
				.foregroundStyle(Theme.ink2)
				.shimmer()
				.frame(maxWidth: .infinity, alignment: .leading)
			ProgressView().controlSize(.mini)
		}
		.padding(.horizontal, 14)
		.padding(.vertical, 12)
		.glassEffect(.regular, in: .rect(cornerRadius: 16))
		.accessibilityIdentifier("pluginView.placeholder")
	}
}

/// The view cannot be shown here: says so, and keeps the raw call one tap away as the plain tool card does.
private struct PluginViewFailedCard: View {
	let tool: ToolCard
	let call: RemoteToolCall?
	let retry: () -> Void
	@State private var open = false

	var body: some View {
		let args = call?.args ?? tool.args
		let result = call?.result ?? tool.result
		VStack(alignment: .leading, spacing: 0) {
			Button {
				withAnimation(.snappy) { open.toggle() }
			} label: {
				HStack(spacing: 10) {
					Image(systemName: "exclamationmark.triangle")
						.font(.system(size: 14, weight: .medium))
						.foregroundStyle(Theme.orange)
						.frame(width: 18)
					VStack(alignment: .leading, spacing: 2) {
						Text(L10n.Chat.pluginViewUnavailable)
							.font(.subheadline)
							.foregroundStyle(Theme.ink)
							.frame(maxWidth: .infinity, alignment: .leading)
						Text(tool.toolName)
							.font(.mono(11))
							.foregroundStyle(Theme.dim)
					}
					Image(systemName: open ? "chevron.up" : "chevron.down")
						.font(.system(size: 11, weight: .semibold))
						.foregroundStyle(Theme.dim)
				}
				.padding(.horizontal, 14)
				.padding(.vertical, 12)
				.contentShape(Rectangle())
			}
			.buttonStyle(.plain)
			.accessibilityLabel(open ? L10n.Chat.pluginViewUnavailable : L10n.Chat.pluginViewShowRaw)
			Button(L10n.Chat.pluginViewRetry, systemImage: "arrow.clockwise", action: retry)
				.font(.system(size: 13))
				.padding(.horizontal, 14)
				.padding(.bottom, 12)
				.accessibilityIdentifier("pluginView.retry")
			if open {
				Rectangle().fill(Theme.line).frame(height: 1)
				VStack(alignment: .leading, spacing: 10) {
					raw(L10n.Chat.pluginViewArguments, args)
					raw(L10n.Chat.pluginViewResult, result)
				}
				.padding(.horizontal, 14)
				.padding(.vertical, 12)
				.frame(maxWidth: .infinity, alignment: .leading)
			}
		}
		.glassEffect(.regular, in: .rect(cornerRadius: 16))
		.accessibilityIdentifier("pluginView.unavailable")
	}

	@ViewBuilder
	private func raw(_ title: String, _ text: String?) -> some View {
		if let text, !text.isEmpty {
			VStack(alignment: .leading, spacing: 4) {
				Text(title).font(.caption.weight(.semibold)).foregroundStyle(Theme.dim)
				Text(text)
					.font(.mono(12))
					.lineSpacing(4)
					.foregroundStyle(Theme.ink2)
					.lineLimit(30)
					.textSelection(.enabled)
			}
		}
	}
}

/// The plugin's view in a web view: loads the host page the desktop serves through `astravia-view://`,
/// hands it the call to draw, and answers what the page asks of the app.
struct PluginWebView: UIViewRepresentable {
	let model: AppModel
	let sessionId: String
	let view: RemotePluginView
	let hostVersion: String
	let call: PluginViewCall
	let mode: PluginViewMode
	let locale: String
	var onSize: (Double) -> Void
	var onFailure: (String) -> Void

	func makeCoordinator() -> Coordinator { Coordinator() }

	func makeUIView(context: Context) -> WKWebView {
		let configuration = WKWebViewConfiguration()
		configuration.websiteDataStore = .nonPersistent()
		configuration.setURLSchemeHandler(PluginViewSchemeHandler { [model] in model.pluginAssets }, forURLScheme: PluginViewSchemeHandler.scheme)
		configuration.userContentController.add(WeakScriptHandler(context.coordinator), name: "astraviaHost")
		let web = WKWebView(frame: .zero, configuration: configuration)
		web.navigationDelegate = context.coordinator
		web.uiDelegate = context.coordinator
		// Transparent, and invisible until the page has drawn: the card behind it shows meanwhile.
		web.isOpaque = false
		web.backgroundColor = .clear
		web.underPageBackgroundColor = .clear
		web.scrollView.backgroundColor = .clear
		web.scrollView.isScrollEnabled = false
		web.scrollView.bounces = false
		web.scrollView.contentInsetAdjustmentBehavior = .never
		web.alpha = 0
		#if DEBUG
		web.isInspectable = true
		#endif
		context.coordinator.webView = web
		context.coordinator.update(self)
		return web
	}

	func updateUIView(_ web: WKWebView, context: Context) {
		context.coordinator.update(self)
	}

	static func dismantleUIView(_ web: WKWebView, coordinator: Coordinator) {
		coordinator.teardown()
		web.configuration.userContentController.removeScriptMessageHandler(forName: "astraviaHost")
		web.stopLoading()
	}

	/// Keeps the web view from holding its coordinator: the user content controller retains its handler.
	private final class WeakScriptHandler: NSObject, WKScriptMessageHandler {
		private weak var target: Coordinator?

		init(_ target: Coordinator) {
			self.target = target
		}

		func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
			// The handler is visible in every frame, and render_html runs model-written HTML in a
			// sandboxed one; only the host page may send prompts or reach plugin storage.
			guard message.frameInfo.isMainFrame else { return }
			target?.receive(message.body)
		}
	}

	final class Coordinator: NSObject, WKNavigationDelegate, WKUIDelegate {
		weak var webView: WKWebView?
		private var props: PluginWebView?
		/// What the page was loaded for; a new host or plugin version loads it again.
		private var loadedFor: String?
		private var ready = false
		private var shown = false
		private var lastRender: NativeToPage?
		private var timeout: Task<Void, Never>?
		private var reloads = 0
		private var failed = false

		func update(_ next: PluginWebView) {
			props = next
			let key = "\(next.hostVersion) \(next.view.plugin.id) \(next.view.plugin.revision)"
			if loadedFor != key {
				load(key, host: next.hostVersion)
			} else {
				sendRender()
			}
		}

		func teardown() {
			timeout?.cancel()
			props = nil
		}

		private func load(_ key: String, host: String) {
			guard let webView, let url = PluginViewSchemeHandler.hostPage(host) else {
				fail("no host page")
				return
			}
			loadedFor = key
			ready = false
			lastRender = nil
			webView.load(URLRequest(url: url))
			timeout?.cancel()
			if !shown {
				timeout = Task { [weak self] in
					try? await Task.sleep(for: PluginViewRuntime.loadTimeout)
					guard !Task.isCancelled else { return }
					self?.fail("timed out")
				}
			}
		}

		private func fail(_ message: String) {
			guard !failed else { return }
			failed = true
			timeout?.cancel()
			props?.onFailure(message)
		}

		/// Sent after `ready`, and again whenever the call, theme or language differs from what the page has.
		private func sendRender() {
			guard ready, let props else { return }
			let message = NativeToPage.render(view: props.view.plugin, call: props.call, locale: props.locale, mode: props.mode)
			guard message != lastRender else { return }
			lastRender = message
			send(message)
		}

		private func send(_ message: NativeToPage) {
			webView?.evaluateJavaScript(message.script, completionHandler: nil)
		}

		func receive(_ body: Any) {
			guard let message = PageToNative(body: body), let props else { return }
			switch message {
			case .ready:
				ready = true
				sendRender()
			case let .size(height):
				timeout?.cancel()
				props.onSize(height)
				if !shown {
					shown = true
					UIView.animate(withDuration: 0.15) { self.webView?.alpha = 1 }
				}
			case let .call(id, pluginId, method, args):
				// A page reaches only its own plugin's storage, whatever it asks for.
				guard pluginId == props.view.plugin.id else {
					send(.reply(id: id, result: .failure(.failed("not available on the phone"))))
					return
				}
				Task {
					do {
						let value = try await props.model.callPlugin(pluginId: pluginId, method: method, args: args)
						send(.reply(id: id, result: .success(value)))
					} catch {
						send(.reply(id: id, result: .failure(PluginViewError.from(error))))
					}
				}
			case let .sendPrompt(id, text):
				// The user sent this message from their phone: it goes to this chat, not to whatever the desktop has open.
				Task {
					let reply: JSONValue = if await props.model.sendPrompt(props.sessionId, text) != nil {
						PluginSendPromptReply.sent
					} else {
						PluginSendPromptReply.failed(props.model.online ? "could not send" : "desktop is offline")
					}
					send(.reply(id: id, result: .success(reply)))
				}
			case let .notify(text, variant):
				log.info("view notice (\(variant ?? "info", privacy: .public)): \(text, privacy: .private)")
			case let .failed(text):
				fail(text)
			}
		}

		// MARK: Navigation

		func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
			guard let url = action.request.url else { return .cancel }
			if action.navigationType == .linkActivated {
				open(url)
				return .cancel
			}
			// The page itself and what it embeds (a sandboxed frame is `about:srcdoc` or a blob); the main frame goes nowhere else.
			if action.targetFrame?.isMainFrame == false { return .allow }
			return url.scheme == PluginViewSchemeHandler.scheme ? .allow : .cancel
		}

		func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
			if let url = action.request.url { open(url) }
			return nil
		}

		private func open(_ url: URL) {
			guard let scheme = url.scheme?.lowercased(), scheme == "http" || scheme == "https" else { return }
			UIApplication.shared.open(url)
		}

		func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: any Error) {
			guard (error as NSError).code != NSURLErrorCancelled else { return }
			fail(error.localizedDescription)
		}

		func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: any Error) {
			guard (error as NSError).code != NSURLErrorCancelled else { return }
			fail(error.localizedDescription)
		}

		func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
			// WebKit drops the page of a view it ran out of memory for; once more is worth a try.
			guard reloads < 1, let props else { return fail("web process ended") }
			reloads += 1
			load(loadedFor ?? "", host: props.hostVersion)
		}
	}
}

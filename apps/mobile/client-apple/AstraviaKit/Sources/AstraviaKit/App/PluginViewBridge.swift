import Foundation

/// The messages between the app and the plugin view host page (ADR-0173). The page speaks to the
/// app with `webkit.messageHandlers.astraviaHost.postMessage`; the app speaks to it by running
/// `window.__astraviaHost.receive(message)`.

public enum PluginViewStatus: String, Sendable {
	case pending, success, error, cancelled

	public init(_ status: ToolCardStatus) {
		switch status {
		case .generating, .running: self = .pending
		case .done: self = .success
		case .failed: self = .error
		}
	}
}

public enum PluginViewMode: String, Sendable {
	case light, dark
}

/// The tool call a view draws, with the arguments parsed as the plugin's component expects them.
public struct PluginViewCall: Equatable, Sendable {
	public var toolCallId: String
	public var toolName: String
	public var args: [String: JSONValue]
	public var status: PluginViewStatus
	public var result: String?
	public var isError: Bool?

	public init(toolCallId: String, toolName: String, args: [String: JSONValue] = [:], status: PluginViewStatus, result: String? = nil, isError: Bool? = nil) {
		self.toolCallId = toolCallId
		self.toolName = toolName
		self.args = args
		self.status = status
		self.result = result
		self.isError = isError
	}

	/// `args` is the call's JSON text; one that is not an object leaves the view with no arguments.
	public init(toolCallId: String, toolName: String, argsJSON: String?, status: PluginViewStatus, result: String? = nil, isError: Bool? = nil) {
		let parsed = argsJSON.flatMap { try? JSONValue.parse($0) }?.objectValue ?? [:]
		self.init(toolCallId: toolCallId, toolName: toolName, args: parsed, status: status, result: result, isError: isError)
	}

	var json: JSONValue {
		var fields: [String: JSONValue] = [
			"toolCallId": .string(toolCallId),
			"toolName": .string(toolName),
			"args": .object(args),
			"status": .string(status.rawValue),
		]
		if let result { fields["result"] = .string(result) }
		if let isError { fields["isError"] = .bool(isError) }
		return .object(fields)
	}
}

/// App to page.
public enum NativeToPage: Equatable, Sendable {
	/// Draw the view. Sent again, with the page loaded once, when the status, theme or language changes.
	case render(view: RemotePluginBundle, call: PluginViewCall, locale: String, mode: PluginViewMode)
	case reply(id: String, result: Result<JSONValue, PluginViewError>)

	public var json: JSONValue {
		switch self {
		case let .render(view, call, locale, mode):
			return ["type": "render", "view": view.json, "toolCall": call.json, "locale": .string(locale), "mode": .string(mode.rawValue)]
		case let .reply(id, .success(value)):
			return ["type": "reply", "id": .string(id), "ok": true, "value": value]
		case let .reply(id, .failure(error)):
			return ["type": "reply", "id": .string(id), "ok": false, "error": ["message": .string(error.message)]]
		}
	}

	/// The script that hands this message to the page.
	public var script: String { "window.__astraviaHost.receive(\(json.serialized()))" }
}

/// Page to app.
public enum PageToNative: Equatable, Sendable {
	case ready
	/// The page's content height in CSS pixels.
	case size(height: Double)
	case call(id: String, pluginId: String, method: String, args: [JSONValue])
	case sendPrompt(id: String, text: String)
	case notify(message: String, variant: String?)
	case failed(message: String)

	/// Nil for anything that is not one of the page's messages: the page is plugin code's
	/// neighbour and is trusted no further than the bridge's shape.
	public init?(_ value: JSONValue?) {
		guard let value, value.isObject, let type = value["type"]?.stringValue else { return nil }
		switch type {
		case "ready":
			self = .ready
		case "size":
			guard let height = value["height"]?.numberValue, height >= 0 else { return nil }
			self = .size(height: height)
		case "call":
			guard let id = value["id"]?.stringValue, let pluginId = value["pluginId"]?.stringValue, let method = value["method"]?.stringValue else { return nil }
			self = .call(id: id, pluginId: pluginId, method: method, args: value["args"]?.arrayValue ?? [])
		case "sendPrompt":
			guard let id = value["id"]?.stringValue, let text = value["text"]?.stringValue else { return nil }
			self = .sendPrompt(id: id, text: text)
		case "notify":
			guard let message = value["message"]?.stringValue else { return nil }
			self = .notify(message: message, variant: value["variant"]?.stringValue)
		case "failed":
			self = .failed(message: value["message"]?.stringValue ?? "")
		default:
			return nil
		}
	}

	/// From what `WKScriptMessage.body` hands over: Foundation objects bridged from the page's JSON.
	public init?(body: Any) {
		guard JSONSerialization.isValidJSONObject(body),
		      let data = try? JSONSerialization.data(withJSONObject: body),
		      let value = try? JSONValue.parse(data)
		else { return nil }
		self.init(value)
	}
}

/// The result of `conversation.sendPrompt` as the plugin's SDK reads it.
public enum PluginSendPromptReply {
	public static let sent: JSONValue = ["status": "sent"]

	public static func failed(_ message: String) -> JSONValue {
		["status": "failed", "error": ["message": .string(message)]]
	}
}

/// The language the page is told to render in.
public enum PluginViewLocale {
	/// "zh" for a Chinese system language, "en" for everything else.
	public static func code(for languages: [String] = Locale.preferredLanguages) -> String {
		languages.first?.lowercased().hasPrefix("zh") == true ? "zh" : "en"
	}
}

/// How tall each view last was, by tool call, so a row the list recycled is rebuilt at the
/// height it had instead of collapsing and growing again.
public final class PluginViewHeights {
	public static let minimum = 24.0
	public static let maximum = 3_000.0

	private var heights: [String: Double] = [:]
	private var order: [String] = []
	private let capacity: Int

	public init(capacity: Int = 300) {
		self.capacity = capacity
	}

	/// A page that reports nothing sensible keeps its box small, and one that grows without end stops at the maximum.
	public static func clamp(_ height: Double) -> Double {
		guard height.isFinite else { return minimum }
		return min(max(height, minimum), maximum)
	}

	public func height(for toolCallId: String) -> Double? { heights[toolCallId] }

	/// Returns the height kept, clamped.
	@discardableResult
	public func remember(_ height: Double, for toolCallId: String) -> Double {
		let clamped = Self.clamp(height)
		if heights.updateValue(clamped, forKey: toolCallId) == nil { order.append(toolCallId) }
		if order.count > capacity { heights[order.removeFirst()] = nil }
		return clamped
	}
}

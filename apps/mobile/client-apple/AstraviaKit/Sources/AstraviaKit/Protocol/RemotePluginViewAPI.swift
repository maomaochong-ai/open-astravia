import Foundation

/// Payloads of `plugin.views`, `plugin.asset`, `tool.call` and `plugin.call`
/// (port of the plugin-view part of `api.ts`, ADR-0173).

/// One installed plugin's Module Federation bundle, as the view host page needs it to
/// load and activate the plugin.
nonisolated public struct RemotePluginBundle: Equatable, Sendable {
	public var id: String
	public var version: String
	/// Opaque cache key: an installed plugin's `version`; a dev-linked plugin's adds its reload token.
	public var revision: String
	public var remoteName: String
	public var expose: String
	/// Path inside the plugin directory, e.g. `dist/mf-manifest.json`.
	public var entry: String
	public var styles: [String]
	/// Language code to a path inside the plugin directory.
	public var locales: [String: String]
	public var defaultLocale: String
	public var permissions: [String]

	public init(id: String, version: String, revision: String, remoteName: String, expose: String, entry: String, styles: [String] = [], locales: [String: String] = [:], defaultLocale: String = "en", permissions: [String] = []) {
		self.id = id
		self.version = version
		self.revision = revision
		self.remoteName = remoteName
		self.expose = expose
		self.entry = entry
		self.styles = styles
		self.locales = locales
		self.defaultLocale = defaultLocale
		self.permissions = permissions
	}

	/// The bundle as the page's `render` message carries it.
	public var json: JSONValue {
		.object([
			"id": .string(id),
			"version": .string(version),
			"revision": .string(revision),
			"remoteName": .string(remoteName),
			"expose": .string(expose),
			"entry": .string(entry),
			"styles": .array(styles.map(JSONValue.string)),
			"locales": .object(locales.mapValues(JSONValue.string)),
			"defaultLocale": .string(defaultLocale),
			"permissions": .array(permissions.map(JSONValue.string)),
		])
	}
}

/// A tool whose call row a plugin replaces with its own component.
nonisolated public struct RemotePluginView: Equatable, Sendable {
	public var toolName: String
	public var plugin: RemotePluginBundle

	public init(toolName: String, plugin: RemotePluginBundle) {
		self.toolName = toolName
		self.plugin = plugin
	}
}

/// The `plugin.views` answer and event payload.
nonisolated public struct RemotePluginViews: Equatable, Sendable {
	/// Fingerprint of the host page build; the host files are cached by it.
	public var hostVersion: String
	public var views: [RemotePluginView]

	public init(hostVersion: String, views: [RemotePluginView]) {
		self.hostVersion = hostVersion
		self.views = views
	}

	public static let empty = RemotePluginViews(hostVersion: "", views: [])

	/// The plugin that draws `toolName`'s calls, if any.
	public func view(for toolName: String) -> RemotePluginView? {
		views.first { $0.toolName == toolName }
	}

	/// Every tool name that has a view, for the chat to lay those calls out as cards.
	public var toolNames: Set<String> { Set(views.map(\.toolName)) }
}

/// `plugin.asset`: without `pluginId` it reads a host page file and `revision` is the host
/// version; with it, a file of that plugin and `revision` is the bundle's.
nonisolated public struct RemotePluginAssetRequest: Equatable, Sendable {
	public var pluginId: String?
	public var revision: String
	public var path: String
	public var offset: Int
	/// Bytes one chunk may carry; nil leaves the size to the desktop.
	public var length: Int?

	public init(pluginId: String? = nil, revision: String, path: String, offset: Int = 0, length: Int? = nil) {
		self.pluginId = pluginId
		self.revision = revision
		self.path = path
		self.offset = offset
		self.length = length
	}

	var json: JSONValue {
		var fields: [String: JSONValue] = ["revision": .string(revision), "path": .string(path), "offset": .number(Double(offset))]
		if let pluginId { fields["pluginId"] = .string(pluginId) }
		if let length { fields["length"] = .number(Double(length)) }
		return .object(fields)
	}
}

nonisolated public struct RemotePluginAssetChunk: Equatable, Sendable {
	public var data: Data
	public var offset: Int
	/// Whole file size in bytes.
	public var size: Int
	public var mimeType: String

	public init(data: Data, offset: Int, size: Int, mimeType: String) {
		self.data = data
		self.offset = offset
		self.size = size
		self.mimeType = mimeType
	}
}

/// `tool.call`: one tool call of the session with its whole arguments and result.
public struct RemoteToolCall: Equatable, Sendable {
	public var toolCallId: String
	public var toolName: String
	/// The complete arguments as JSON text; events and history carry only a preview.
	public var args: String
	public var result: String?
	public var isError: Bool

	public init(toolCallId: String, toolName: String, args: String, result: String? = nil, isError: Bool = false) {
		self.toolCallId = toolCallId
		self.toolName = toolName
		self.args = args
		self.result = result
		self.isError = isError
	}
}

/// `plugin.call`: the only plugin `ctx` methods a view host may reach.
public enum RemotePluginCallMethod: String, Sendable, CaseIterable {
	case storageList = "storage.list"
	case storageReadFile = "storage.readFile"
	case storageWriteFile = "storage.writeFile"
}

public extension RemoteAPI {
	static func readPluginBundle(_ value: JSONValue?) -> RemotePluginBundle? {
		guard let value, value.isObject,
		      let id = nonEmptyText(value["id"]?.stringValue),
		      let revision = nonEmptyText(value["revision"]?.stringValue),
		      let remoteName = nonEmptyText(value["remoteName"]?.stringValue),
		      let expose = nonEmptyText(value["expose"]?.stringValue),
		      let entry = nonEmptyText(value["entry"]?.stringValue)
		else { return nil }
		var locales: [String: String] = [:]
		for (language, path) in value["locales"]?.objectValue ?? [:] {
			if let path = path.stringValue, !path.isEmpty { locales[language] = path }
		}
		return RemotePluginBundle(
			id: id,
			version: value["version"]?.stringValue ?? revision,
			revision: revision,
			remoteName: remoteName,
			expose: expose,
			entry: entry,
			styles: (value["styles"]?.arrayValue ?? []).compactMap { nonEmptyText($0.stringValue) },
			locales: locales,
			defaultLocale: nonEmptyText(value["defaultLocale"]?.stringValue) ?? "en",
			permissions: (value["permissions"]?.arrayValue ?? []).compactMap(\.stringValue)
		)
	}

	/// Entries that are not usable are dropped, and a tool named twice keeps its first.
	/// Nil when there is no host version to load the page from.
	static func readPluginViews(_ value: JSONValue?) -> RemotePluginViews? {
		guard let value, value.isObject, let hostVersion = nonEmptyText(value["hostVersion"]?.stringValue) else { return nil }
		var seen = Set<String>()
		let views = (value["views"]?.arrayValue ?? []).compactMap { entry -> RemotePluginView? in
			guard entry.isObject, let toolName = nonEmptyText(entry["toolName"]?.stringValue),
			      let plugin = readPluginBundle(entry["plugin"]),
			      seen.insert(toolName).inserted
			else { return nil }
			return RemotePluginView(toolName: toolName, plugin: plugin)
		}
		return RemotePluginViews(hostVersion: hostVersion, views: views)
	}

	static func readPluginAssetChunk(_ value: JSONValue?) -> RemotePluginAssetChunk? {
		guard let value, value.isObject,
		      let text = value["data"]?.stringValue, let data = Data(base64Encoded: text),
		      let offset = value["offset"]?.numberValue, offset >= 0,
		      let size = value["size"]?.numberValue, size >= 0
		else { return nil }
		return RemotePluginAssetChunk(data: data, offset: Int(offset), size: Int(size), mimeType: value["mimeType"]?.stringValue ?? "application/octet-stream")
	}

	static func readToolCall(_ value: JSONValue?) -> RemoteToolCall? {
		guard let value, value.isObject,
		      let toolCallId = nonEmptyText(value["toolCallId"]?.stringValue),
		      let toolName = nonEmptyText(value["toolName"]?.stringValue),
		      let args = value["args"]?.stringValue
		else { return nil }
		return RemoteToolCall(toolCallId: toolCallId, toolName: toolName, args: args, result: value["result"]?.stringValue, isError: value["isError"]?.boolValue == true)
	}

	private static func nonEmptyText(_ text: String?) -> String? {
		guard let text, !text.isEmpty else { return nil }
		return text
	}
}

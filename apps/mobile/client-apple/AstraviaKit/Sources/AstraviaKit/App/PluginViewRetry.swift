import Foundation

/// What a plugin view's page was built from: a new host version or plugin revision means a new page.
public struct PluginViewStamp: Equatable, Sendable {
	public var hostVersion: String
	public var pluginId: String
	public var revision: String

	public init(hostVersion: String, pluginId: String, revision: String) {
		self.hostVersion = hostVersion
		self.pluginId = pluginId
		self.revision = revision
	}

	/// A card that failed with `failedFor` loads again once the view list names a different build
	/// (the plugin was upgraded under it, so the old failure says nothing about the new files).
	public static func shouldRetry(failedFor: PluginViewStamp?, now: PluginViewStamp) -> Bool {
		guard let failedFor else { return false }
		return failedFor != now
	}
}

import Foundation

/// One entry of the workspace switcher; the main workspace has no name of its own,
/// the app words it.
public struct Workspace: Equatable, Identifiable, Sendable {
	public var id: String
	/// `nil` for the main workspace.
	public var name: String?

	public init(id: String, name: String?) {
		self.id = id
		self.name = name
	}
}

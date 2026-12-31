import Foundation

/// What a workspace's icon draws: an SF Symbol, or the emoji as text.
public enum SpaceGlyph: Equatable, Sendable {
	case symbol(String)
	case text(String)
}

/// The desktop's workspace icons as SF Symbols, one table. An unknown name falls back to the folder.
public enum SpaceIcons {
	public static let fallback = "folder"
	/// The main workspace's icon.
	public static let main: SpaceGlyph = .symbol("house")

	/// Keys are the desktop's `SPACE_ICONS`.
	public static let symbols: [String: String] = [
		"folder": "folder", "code": "chevron.left.forwardslash.chevron.right", "star": "star", "book": "book",
		"rocket": "paperplane", "case": "briefcase", "cup": "cup.and.saucer", "gamepad": "gamecontroller",
		"music": "music.note", "pen": "pencil", "palette": "paintpalette", "camera": "camera",
		"video": "video", "globe": "globe", "idea": "lightbulb", "heart": "heart",
		"cart": "cart", "chart": "chart.bar", "growth": "chart.line.uptrend.xyaxis", "notebook": "book.closed",
		"document": "doc.text", "layers": "square.stack.3d.up", "chip": "cpu", "planet": "globe.americas",
		"cloud": "cloud", "bolt": "bolt", "leaf": "leaf", "shop": "storefront",
		"gallery": "photo.on.rectangle", "bookmark": "bookmark", "clipboard": "list.clipboard", "checklist": "checklist",
		"target": "target", "medal": "medal", "testTube": "testtube.2", "server": "server.rack",
		"moon": "moon", "sun": "sun.max", "confetti": "party.popper", "key": "key",
		"lock": "lock", "mapPin": "mappin", "routing": "arrow.triangle.turn.up.right.diamond", "shield": "checkmark.shield",
		"chat": "bubble.left", "wallet": "creditcard", "basketball": "basketball", "football": "football",
		"buildings": "building.2", "bed": "bed.double", "paw": "pawprint", "snowflake": "snowflake",
		"crown": "crown", "atom": "atom", "user": "person", "team": "person.3",
		"compass": "safari", "flag": "flag", "telescope": "binoculars", "satellite": "antenna.radiowaves.left.and.right",
		"home": "house",
	]

	public static func glyph(_ icon: RemoteSpaceIcon) -> SpaceGlyph {
		if icon.kind == "emoji", !icon.value.isEmpty { return .text(icon.value) }
		return .symbol(symbols[icon.value] ?? fallback)
	}
}

/// One entry of the workspace switcher; the main workspace has no name of its own,
/// the app words it.
public struct Workspace: Equatable, Identifiable, Sendable {
	public var id: String
	/// `nil` for the main workspace.
	public var name: String?
	public var glyph: SpaceGlyph

	public var isMain: Bool { id == RemoteSpace.mainId }
}

/// The desktop's workspaces as the phone sees them: the main one, then the custom ones in the desktop's order.
public struct Workspaces: Equatable, Sendable {
	public var custom: [RemoteSpace]

	public init(_ custom: [RemoteSpace] = []) {
		self.custom = custom
	}

	/// The switcher and the workspace labels only appear when there is a custom workspace;
	/// without one everything is in main and the sheet looks as before.
	public var hasCustom: Bool { !custom.isEmpty }

	public var all: [Workspace] {
		[Workspace(id: RemoteSpace.mainId, name: nil, glyph: SpaceIcons.main)]
			+ custom.map { Workspace(id: $0.id, name: $0.name, glyph: SpaceIcons.glyph($0.icon)) }
	}

	public func workspace(_ id: String) -> Workspace {
		all.first { $0.id == id } ?? all[0]
	}

	/// `id` if it is a workspace the desktop still has, otherwise main.
	public func resolve(_ id: String) -> String {
		workspace(id).id
	}

	/// A scope that names a workspace the desktop no longer has falls back to main;
	/// `.space` means nothing without custom workspaces and becomes `.all`.
	public func normalized(_ scope: ProjectScope) -> ProjectScope {
		switch scope {
		case .all, .project: scope
		case let .space(id): hasCustom ? .space(resolve(id)) : .all
		case let .conversations(id): .conversations(resolve(id))
		}
	}

	/// The workspace the sheet shows for a selection: the scope's own, a project's, else main.
	public func selected(_ scope: ProjectScope, projects: [ProjectDigest]) -> String {
		switch normalized(scope) {
		case .all: RemoteSpace.mainId
		case let .space(id), let .conversations(id): id
		case let .project(cwd): resolve(projects.first { $0.cwd == cwd }?.spaceId ?? RemoteSpace.mainId)
		}
	}

	/// The projects of one workspace, in the order given.
	public func projects(_ projects: [ProjectDigest], in id: String) -> [ProjectDigest] {
		projects.filter { resolve($0.spaceId) == id }
	}
}

/// Where a new session starts. A conversation is placed in a workspace; a project is in exactly one.
public enum SessionTarget: Hashable, Sendable {
	case conversation(spaceId: String)
	case project(String)

	/// The desktop's main conversations.
	public static let mainConversation = SessionTarget.conversation(spaceId: RemoteSpace.mainId)

	/// A scope that covers no single place starts in its workspace's conversations.
	public init(_ scope: ProjectScope) {
		switch scope {
		case .all: self = .mainConversation
		case let .space(id), let .conversations(id): self = .conversation(spaceId: id)
		case let .project(cwd): self = .project(cwd)
		}
	}

	public var scope: ProjectScope {
		switch self {
		case let .conversation(spaceId): .conversations(spaceId)
		case let .project(cwd): .project(cwd)
		}
	}

	public var projectCwd: String? {
		if case let .project(cwd) = self { cwd } else { nil }
	}

	/// The `spaceId` `session.create` carries: only for a conversation in a custom workspace.
	public var createSpaceId: String? {
		if case let .conversation(spaceId) = self, spaceId != RemoteSpace.mainId { spaceId } else { nil }
	}

	/// Falls back to main for a workspace the desktop no longer has.
	public func normalized(_ workspaces: Workspaces) -> SessionTarget {
		if case let .conversation(spaceId) = self { .conversation(spaceId: workspaces.resolve(spaceId)) } else { self }
	}
}

/// How creating a project on the desktop ended.
public enum ProjectCreation: Equatable, Sendable {
	case created(RemoteProjectSummary)
	/// A folder or project of that name is already there; it is left alone.
	case exists
	case invalidName
	case failed
}

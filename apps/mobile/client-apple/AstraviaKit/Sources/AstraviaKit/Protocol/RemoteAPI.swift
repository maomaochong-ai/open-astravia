import Foundation

/// Payload contracts carried inside requests, responses and events (port of `api.ts`).
/// Readers are tolerant: unknown fields are dropped and malformed entries skipped.
public enum RemoteSessionStatus: String, Codable, Sendable, CaseIterable {
	case idle
	case running
	case thinking
	case waitingInput = "waiting_input"
	case completed
	case error
	case aborted

	public var isActive: Bool { self == .running || self == .thinking || self == .waitingInput }
}

/// A custom workspace of the desktop. The main workspace is never one of these.
public struct RemoteSpace: Equatable, Codable, Sendable, Identifiable {
	public var id: String
	public var name: String
	public var icon: RemoteSpaceIcon

	public init(id: String, name: String, icon: RemoteSpaceIcon) {
		self.id = id
		self.name = name
		self.icon = icon
	}

	/// What a project or session with no `spaceId` belongs to.
	public static let mainId = "main"
}

/// `solar` names a desktop icon (see `SpaceIcons`); `emoji` carries the emoji itself.
public struct RemoteSpaceIcon: Equatable, Codable, Sendable {
	public var kind: String
	public var value: String

	public init(kind: String, value: String) {
		self.kind = kind
		self.value = value
	}
}

public struct RemoteProjectSummary: Equatable, Codable, Sendable {
	public var cwd: String
	public var name: String
	/// "conversation" for the desktop's project-less chats, otherwise "project".
	public var kind: String
	public var sessionCount: Double
	/// The workspace the project belongs to; `RemoteSpace.mainId` when the desktop sends none.
	public var spaceId: String

	public init(cwd: String, name: String, kind: String, sessionCount: Double, spaceId: String = RemoteSpace.mainId) {
		self.cwd = cwd
		self.name = name
		self.kind = kind
		self.sessionCount = sessionCount
		self.spaceId = spaceId
	}

	/// Lists kept before workspaces existed have no `spaceId`.
	public init(from decoder: Decoder) throws {
		let values = try decoder.container(keyedBy: CodingKeys.self)
		cwd = try values.decode(String.self, forKey: .cwd)
		name = try values.decode(String.self, forKey: .name)
		kind = try values.decode(String.self, forKey: .kind)
		sessionCount = try values.decode(Double.self, forKey: .sessionCount)
		spaceId = try values.decodeIfPresent(String.self, forKey: .spaceId) ?? RemoteSpace.mainId
	}

	public var isConversation: Bool { kind == "conversation" }
}

public struct RemoteSessionSummary: Equatable, Codable, Sendable, Identifiable {
	public var id: String
	public var projectCwd: String
	public var projectName: String
	public var title: String
	public var preview: String?
	public var updatedAt: Double
	public var status: RemoteSessionStatus
	/// True when the desktop currently holds a live runtime instance for it.
	public var live: Bool
	/// Set while pinned, shared with the desktop sidebar; newer pins sort first.
	public var pinnedAt: Double?
	/// The workspace it belongs to (a project session takes its project's);
	/// `RemoteSpace.mainId` when the desktop sends none.
	public var spaceId: String
	/// Set when it runs in a Git worktree of its project instead of the project directory.
	public var worktree: RemoteSessionWorktree?

	public var pinned: Bool { pinnedAt != nil }

	public init(id: String, projectCwd: String, projectName: String, title: String, preview: String? = nil, updatedAt: Double, status: RemoteSessionStatus, live: Bool, pinnedAt: Double? = nil, spaceId: String = RemoteSpace.mainId, worktree: RemoteSessionWorktree? = nil) {
		self.id = id
		self.projectCwd = projectCwd
		self.projectName = projectName
		self.title = title
		self.preview = preview
		self.updatedAt = updatedAt
		self.status = status
		self.live = live
		self.pinnedAt = pinnedAt
		self.spaceId = spaceId
		self.worktree = worktree
	}

	/// Sessions kept before workspaces existed have no `spaceId`.
	public init(from decoder: Decoder) throws {
		let values = try decoder.container(keyedBy: CodingKeys.self)
		id = try values.decode(String.self, forKey: .id)
		projectCwd = try values.decode(String.self, forKey: .projectCwd)
		projectName = try values.decode(String.self, forKey: .projectName)
		title = try values.decode(String.self, forKey: .title)
		preview = try values.decodeIfPresent(String.self, forKey: .preview)
		updatedAt = try values.decode(Double.self, forKey: .updatedAt)
		status = try values.decode(RemoteSessionStatus.self, forKey: .status)
		live = try values.decode(Bool.self, forKey: .live)
		pinnedAt = try values.decodeIfPresent(Double.self, forKey: .pinnedAt)
		spaceId = try values.decodeIfPresent(String.self, forKey: .spaceId) ?? RemoteSpace.mainId
		worktree = try values.decodeIfPresent(RemoteSessionWorktree.self, forKey: .worktree)
	}
}

/// The worktree a session runs in, as its list row shows it.
public struct RemoteSessionWorktree: Equatable, Codable, Sendable {
	/// Missing when HEAD is detached, or the worktree is gone.
	public var branch: String?
	/// The worktree was deleted: the desktop can no longer open the session, only delete it.
	public var removed: Bool

	public init(branch: String? = nil, removed: Bool = false) {
		self.branch = branch
		self.removed = removed
	}
}

public struct RemoteQuestionOption: Equatable, Codable, Sendable {
	public var label: String
	public var description: String
}

public struct RemoteQuestionItem: Equatable, Codable, Sendable {
	public var question: String
	public var header: String
	public var options: [RemoteQuestionOption]
	public var multiSelect: Bool
}

public struct RemoteQuestionRequest: Equatable, Codable, Sendable {
	public var requestId: String
	public var questions: [RemoteQuestionItem]
}

public struct RemoteQuestionAnswer: Equatable, Sendable {
	public var question: String
	public var answers: [String]

	public init(question: String, answers: [String]) {
		self.question = question
		self.answers = answers
	}

	var json: JSONValue { ["question": .string(question), "answers": .array(answers.map(JSONValue.string))] }
}

public struct RemoteSessionError: Equatable, Codable, Sendable {
	public var code: String
	public var message: String
}

public struct RemoteSessionState: Equatable, Codable, Sendable {
	public var status: RemoteSessionStatus
	public var detail: String?
	/// Display name of the session's model.
	public var model: String?
	/// `provider/modelId`, as `session.configure` takes it.
	public var modelKey: String?
	public var thinkingLevel: String?
	public var contextPercent: Double?
	public var error: RemoteSessionError?
	/// Present while the desktop waits for an answer that the phone may give.
	public var pendingQuestion: RemoteQuestionRequest?

	public init(status: RemoteSessionStatus, detail: String? = nil, model: String? = nil, modelKey: String? = nil, thinkingLevel: String? = nil, contextPercent: Double? = nil, error: RemoteSessionError? = nil, pendingQuestion: RemoteQuestionRequest? = nil) {
		self.status = status
		self.detail = detail
		self.model = model
		self.modelKey = modelKey
		self.thinkingLevel = thinkingLevel
		self.contextPercent = contextPercent
		self.error = error
		self.pendingQuestion = pendingQuestion
	}
}

/// A skill or scene the prompt may reference, as the desktop composer's picker lists it.
public struct RemoteSkillOption: Equatable, Codable, Sendable, Identifiable {
	public enum Kind: String, Codable, Sendable {
		case skill, scene
	}

	/// What the `@skill:` / `@scene:` token carries.
	public var name: String
	/// The desktop's display name, when it differs from `name`.
	public var alias: String?
	public var description: String
	public var kind: Kind
	/// Where it was installed: `builtin`, `plugin`, `user`, `project`…
	public var source: String

	public var id: String { reference.id }
	public var displayName: String { alias ?? name }
	public var reference: SkillReference { SkillReference(kind: kind, name: name) }

	public init(name: String, alias: String? = nil, description: String, kind: Kind, source: String) {
		self.name = name
		self.alias = alias
		self.description = description
		self.kind = kind
		self.source = source
	}
}

/// A model the session can switch to, with the thinking levels it accepts.
public struct RemoteModelOption: Equatable, Codable, Sendable, Identifiable {
	/// `provider/modelId`.
	public var key: String
	public var name: String
	public var provider: String
	/// Empty when the model has no thinking control; otherwise starts with "off" or "none".
	public var thinkingLevels: [String]
	public var defaultThinkingLevel: String?
	public var supportsImage: Bool

	public var id: String { key }

	public init(key: String, name: String, provider: String, thinkingLevels: [String], defaultThinkingLevel: String? = nil, supportsImage: Bool) {
		self.key = key
		self.name = name
		self.provider = provider
		self.thinkingLevels = thinkingLevels
		self.defaultThinkingLevel = defaultThinkingLevel
		self.supportsImage = supportsImage
	}
}

public enum RemoteToolPhase: String, Sendable {
	case generating, started, updated, phase, completed, failed
}

public struct RemoteToolEvent: Equatable, Sendable {
	public var toolCallId: String
	public var toolName: String
	public var phase: RemoteToolPhase
	public var args: String?
	public var result: String?
	public var label: String?
	public var durationMs: Double?

	public init(toolCallId: String, toolName: String, phase: RemoteToolPhase, args: String? = nil, result: String? = nil, label: String? = nil, durationMs: Double? = nil) {
		self.toolCallId = toolCallId
		self.toolName = toolName
		self.phase = phase
		self.args = args
		self.result = result
		self.label = label
		self.durationMs = durationMs
	}
}

public enum RemoteMessageEvent: Equatable, Sendable {
	case user(text: String, at: Double)
	case assistantDelta(String)
	case thinkingDelta(String)
	case turnEnd(at: Double)
}

public struct RemoteToolCallSummary: Equatable, Sendable {
	public var toolCallId: String
	public var toolName: String
	public var args: String?
	public var result: String?
	public var isError: Bool
	public var durationMs: Double?

	public init(toolCallId: String, toolName: String, args: String? = nil, result: String? = nil, isError: Bool = false, durationMs: Double? = nil) {
		self.toolCallId = toolCallId
		self.toolName = toolName
		self.args = args
		self.result = result
		self.isError = isError
		self.durationMs = durationMs
	}
}

public enum RemoteTranscriptEntry: Equatable, Sendable {
	case user(id: String, text: String, at: Double?)
	case assistant(id: String, text: String, thinking: String?, toolCalls: [RemoteToolCallSummary], at: Double?, error: String?)
	case marker(id: String, text: String, at: Double?)
}

public struct RemoteDeviceStatus: Equatable, Sendable {
	public var deviceName: String
	public var osLabel: String?
	public var lanEndpoints: [String]
	public var relayEnabled: Bool
	public var runningSessionCount: Double
	/// Whether the desktop answers `file.*` requests (ADR-0139). Older desktops leave it
	/// out and drop the link on those methods, so nothing may send them unless it is set.
	public var fileRead: Bool = false
	/// Whether this phone may view and operate the desktop's screen; nil from desktops
	/// that let every phone view.
	public var desktopControl: Bool? = nil
	/// Whether the desktop answers `screen.subscribe` and captures only while a phone
	/// subscribes (ADR-0140). The phone opens no P2P link to a desktop without it: that
	/// desktop would stream its screen for as long as the link is up.
	public var screen: Bool = false
	/// The relay currently announced by the desktop; absent on older versions.
	public var relayBaseUrl: String? = nil
	/// Whether the desktop answers `plugin.views`, `plugin.asset`, `tool.call` and `plugin.call`
	/// (ADR-0173). Older desktops drop the link on those methods, so nothing sends them unless it is set.
	public var pluginViews: Bool = false
	/// Whether the desktop answers `session.swarm`. Older desktops drop the link on it, so nothing sends it unless it is set.
	public var swarm: Bool = false
	/// Whether `session.swarm` honours `detail` and the desktop answers the `swarm.*` requests (ADR-0191).
	/// Older desktops drop the link on them, so nothing sends them unless it is set.
	public var swarmDetail: Bool = false
	/// Whether the desktop answers `project.create` (ADR-0195). Older desktops drop the link on it, so nothing sends it unless it is set.
	public var projectCreate: Bool = false
}

/// Why frames or taps might not reach the phone (ADR-0140).
public enum RemoteScreenState: String, Equatable, Sendable {
	case stopped
	case streaming
	/// macOS withholds Screen Recording: say so instead of showing black.
	case permissionDenied = "permission_denied"
	case unavailable
}

public enum RemoteInputState: String, Equatable, Sendable {
	case ready
	/// macOS withholds Accessibility: the picture shows, taps and keys do nothing.
	case permissionDenied = "permission_denied"
	case unsupported
}

/// The pointer as the desktop shows it now (arrow, I-beam, hand…), in the desktop's points.
public struct RemoteScreenCursor: Equatable, Sendable {
	/// PNG.
	public var image: Data
	public var width: Double
	public var height: Double
	/// The point of the image that is the pointer's position, from its top-left.
	public var hotspotX: Double
	public var hotspotY: Double
	/// The desktop display's width in points, to scale the pointer with the picture.
	public var screenWidth: Double

	public init(image: Data, width: Double, height: Double, hotspotX: Double, hotspotY: Double, screenWidth: Double) {
		self.image = image
		self.width = width
		self.height = height
		self.hotspotX = hotspotX
		self.hotspotY = hotspotY
		self.screenWidth = screenWidth
	}
}

public extension RemoteScreenCursor {
	/// The pointer's height on the phone stays between these, however small the picture is
	/// shown or however far it is zoomed: readable, never in the way.
	static let minShownHeight = 18.0
	static let maxShownHeight = 30.0

	/// How much to scale the desktop's pointer when its screen is shown `shownWidth` points wide.
	func scale(shownWidth: Double) -> Double {
		let natural = height * shownWidth / screenWidth
		return min(max(natural, Self.minShownHeight), Self.maxShownHeight) / height
	}
}

/// The answer to `screen.subscribe`, and the payload of `screen.status`.
public struct RemoteScreenStatus: Equatable, Sendable {
	public var screen: RemoteScreenState
	public var input: RemoteInputState

	public init(screen: RemoteScreenState, input: RemoteInputState) {
		self.screen = screen
		self.input = input
	}
}

/// Sealed follow-up to a manual pairing approval; carries the long-lived credential.
public struct RemoteDevicePaired: Equatable, Sendable {
	public var pairingId: String
	public var mobileSecret: String
	public var desktopName: String
	public var lanEndpoints: [String]
	public var relayBaseUrl: String?
}

public enum RemoteAPI {
	public static func readSessionStatus(_ value: JSONValue?) -> RemoteSessionStatus {
		value?.stringValue.flatMap(RemoteSessionStatus.init(rawValue:)) ?? .idle
	}

	public static func readSessionSummary(_ value: JSONValue?) -> RemoteSessionSummary? {
		guard let value, value.isObject,
		      let id = nonEmpty(value["id"]?.stringValue),
		      let projectCwd = nonEmpty(value["projectCwd"]?.stringValue)
		else { return nil }
		return RemoteSessionSummary(
			id: id,
			projectCwd: projectCwd,
			projectName: value["projectName"]?.stringValue ?? projectCwd,
			title: value["title"]?.stringValue ?? "",
			preview: value["preview"]?.stringValue,
			updatedAt: value["updatedAt"]?.numberValue ?? 0,
			status: readSessionStatus(value["status"]),
			live: value["live"]?.boolValue == true,
			pinnedAt: value["pinnedAt"]?.numberValue,
			spaceId: nonEmpty(value["spaceId"]?.stringValue) ?? RemoteSpace.mainId,
			worktree: readSessionWorktree(value["worktree"])
		)
	}

	/// Older desktops send none; anything but an object reads as none too.
	static func readSessionWorktree(_ value: JSONValue?) -> RemoteSessionWorktree? {
		guard let value, value.isObject else { return nil }
		return RemoteSessionWorktree(branch: nonEmpty(value["branch"]?.stringValue), removed: value["removed"]?.boolValue == true)
	}

	public static func readSessionSummaries(_ value: JSONValue?) -> [RemoteSessionSummary] {
		(value?["sessions"]?.arrayValue ?? []).compactMap(readSessionSummary)
	}

	public static func readQuestionRequest(_ value: JSONValue?) -> RemoteQuestionRequest? {
		guard let value, value.isObject, let requestId = nonEmpty(value["requestId"]?.stringValue),
		      let list = value["questions"]?.arrayValue
		else { return nil }
		let questions = list.filter(\.isObject).compactMap { item -> RemoteQuestionItem? in
			guard let question = nonEmpty(item["question"]?.stringValue) else { return nil }
			let options = (item["options"]?.arrayValue ?? []).filter(\.isObject).compactMap { option -> RemoteQuestionOption? in
				guard let label = nonEmpty(option["label"]?.stringValue) else { return nil }
				return RemoteQuestionOption(label: label, description: option["description"]?.stringValue ?? "")
			}
			return RemoteQuestionItem(
				question: question,
				header: item["header"]?.stringValue ?? "",
				options: options,
				multiSelect: item["multiSelect"]?.boolValue == true
			)
		}
		// The panel always shows a question; a request with none cannot be shown or answered.
		guard !questions.isEmpty else { return nil }
		return RemoteQuestionRequest(requestId: requestId, questions: questions)
	}

	public static func readSessionState(_ value: JSONValue?) -> RemoteSessionState {
		guard let value, value.isObject else { return RemoteSessionState(status: .idle) }
		let error = value["error"].flatMap { error -> RemoteSessionError? in
			guard error.isObject else { return nil }
			return RemoteSessionError(
				code: error["code"]?.stringValue ?? "internal_error",
				message: error["message"]?.stringValue ?? ""
			)
		}
		return RemoteSessionState(
			status: readSessionStatus(value["status"]),
			detail: value["detail"]?.stringValue,
			model: value["model"]?.stringValue,
			modelKey: value["modelKey"]?.stringValue,
			thinkingLevel: value["thinkingLevel"]?.stringValue,
			contextPercent: value["contextPercent"]?.numberValue,
			error: error,
			pendingQuestion: readQuestionRequest(value["pendingQuestion"])
		)
	}

	public static func readToolEvent(_ value: JSONValue?) -> RemoteToolEvent? {
		guard let value, value.isObject,
		      let toolCallId = nonEmpty(value["toolCallId"]?.stringValue),
		      let toolName = nonEmpty(value["toolName"]?.stringValue),
		      let phase = value["phase"]?.stringValue.flatMap(RemoteToolPhase.init(rawValue:))
		else { return nil }
		return RemoteToolEvent(
			toolCallId: toolCallId,
			toolName: toolName,
			phase: phase,
			args: value["args"]?.stringValue,
			result: value["result"]?.stringValue,
			label: value["label"]?.stringValue,
			durationMs: value["durationMs"]?.numberValue
		)
	}

	public static func readMessageEvent(_ value: JSONValue?, now: () -> Double = WallClock.nowMs) -> RemoteMessageEvent? {
		guard let value, value.isObject else { return nil }
		switch value["kind"]?.stringValue {
		case "user":
			guard let text = value["text"]?.stringValue else { return nil }
			return .user(text: text, at: value["at"]?.numberValue ?? now())
		case "assistant_delta":
			return value["text"]?.stringValue.map(RemoteMessageEvent.assistantDelta)
		case "thinking_delta":
			return value["text"]?.stringValue.map(RemoteMessageEvent.thinkingDelta)
		case "turn_end":
			return .turnEnd(at: value["at"]?.numberValue ?? now())
		default:
			return nil
		}
	}

	public static func readTranscriptEntries(_ value: JSONValue?) -> [RemoteTranscriptEntry] {
		(value?["entries"]?.arrayValue ?? []).compactMap { entry -> RemoteTranscriptEntry? in
			guard entry.isObject, let id = nonEmpty(entry["id"]?.stringValue) else { return nil }
			switch entry["kind"]?.stringValue {
			case "user":
				return .user(id: id, text: entry["text"]?.stringValue ?? "", at: entry["at"]?.numberValue)
			case "assistant":
				let calls = (entry["toolCalls"]?.arrayValue ?? []).filter(\.isObject).compactMap { call -> RemoteToolCallSummary? in
					guard let toolCallId = nonEmpty(call["toolCallId"]?.stringValue),
					      let toolName = nonEmpty(call["toolName"]?.stringValue)
					else { return nil }
					return RemoteToolCallSummary(
						toolCallId: toolCallId,
						toolName: toolName,
						args: call["args"]?.stringValue,
						result: call["result"]?.stringValue,
						isError: call["isError"]?.boolValue == true,
						durationMs: call["durationMs"]?.numberValue
					)
				}
				return .assistant(
					id: id,
					text: entry["text"]?.stringValue ?? "",
					thinking: entry["thinking"]?.stringValue,
					toolCalls: calls,
					at: entry["at"]?.numberValue,
					error: entry["error"]?.stringValue
				)
			case "marker":
				return .marker(id: id, text: entry["text"]?.stringValue ?? "", at: entry["at"]?.numberValue)
			default:
				return nil
			}
		}
	}

	public static func readDeviceStatus(_ value: JSONValue?) -> RemoteDeviceStatus? {
		guard let value, value.isObject, let deviceName = nonEmpty(value["deviceName"]?.stringValue) else { return nil }
		return RemoteDeviceStatus(
			deviceName: deviceName,
			osLabel: value["osLabel"]?.stringValue,
			lanEndpoints: (value["lanEndpoints"]?.arrayValue ?? []).compactMap(\.stringValue),
			relayEnabled: value["relayEnabled"]?.boolValue == true,
			runningSessionCount: value["runningSessionCount"]?.numberValue ?? 0,
			fileRead: value["fileRead"]?.boolValue == true,
			desktopControl: value["desktopControl"]?.boolValue,
			screen: value["screen"]?.boolValue == true,
			relayBaseUrl: PairingURI.normalizeRelayBaseUrl(value["relayBaseUrl"]?.stringValue),
			pluginViews: value["pluginViews"]?.boolValue == true,
			swarm: value["swarm"]?.boolValue == true,
			swarmDetail: value["swarmDetail"]?.boolValue == true,
			projectCreate: value["projectCreate"]?.boolValue == true
		)
	}

	public static func readScreenCursor(_ value: JSONValue?) -> RemoteScreenCursor? {
		guard let value, value.isObject,
		      let encoded = value["image"]?.stringValue, let image = Data(base64Encoded: encoded), !image.isEmpty,
		      let width = value["width"]?.numberValue, width > 0,
		      let height = value["height"]?.numberValue, height > 0,
		      let screenWidth = value["screenWidth"]?.numberValue, screenWidth > 0 else { return nil }
		return RemoteScreenCursor(
			image: image, width: width, height: height,
			hotspotX: min(max(value["hotspotX"]?.numberValue ?? 0, 0), width),
			hotspotY: min(max(value["hotspotY"]?.numberValue ?? 0, 0), height),
			screenWidth: screenWidth
		)
	}

	/// A state from a newer desktop reads as unavailable or unsupported.
	public static func readScreenStatus(_ value: JSONValue?) -> RemoteScreenStatus? {
		guard let value, value.isObject, let screen = value["screen"]?.stringValue, let input = value["input"]?.stringValue else { return nil }
		return RemoteScreenStatus(
			screen: RemoteScreenState(rawValue: screen) ?? .unavailable,
			input: RemoteInputState(rawValue: input) ?? .unsupported
		)
	}

	public static func readDevicePaired(_ value: JSONValue?) -> RemoteDevicePaired? {
		guard let value, value.isObject,
		      let pairingId = nonEmpty(value["pairingId"]?.stringValue),
		      let mobileSecret = nonEmpty(value["mobileSecret"]?.stringValue),
		      let desktopName = nonEmpty(value["desktopName"]?.stringValue)
		else { return nil }
		return RemoteDevicePaired(
			pairingId: pairingId,
			mobileSecret: mobileSecret,
			desktopName: desktopName,
			lanEndpoints: (value["lanEndpoints"]?.arrayValue ?? []).compactMap(\.stringValue),
			relayBaseUrl: value["relayBaseUrl"]?.stringValue
		)
	}

	public static func readProjectSummaries(_ value: JSONValue?) -> [RemoteProjectSummary] {
		(value?["projects"]?.arrayValue ?? []).compactMap(readProjectSummary)
	}

	public static func readProjectSummary(_ entry: JSONValue?) -> RemoteProjectSummary? {
		guard let entry, entry.isObject, let cwd = nonEmpty(entry["cwd"]?.stringValue) else { return nil }
		return RemoteProjectSummary(
			cwd: cwd,
			name: entry["name"]?.stringValue ?? cwd,
			kind: entry["kind"]?.stringValue == "conversation" ? "conversation" : "project",
			sessionCount: entry["sessionCount"]?.numberValue ?? 0,
			spaceId: nonEmpty(entry["spaceId"]?.stringValue) ?? RemoteSpace.mainId
		)
	}

	/// The desktop's custom workspaces in its order; none from a desktop that predates them.
	/// The main workspace is never listed, and a repeated id keeps its first entry.
	public static func readSpaces(_ value: JSONValue?) -> [RemoteSpace] {
		var seen: Set<String> = [RemoteSpace.mainId]
		return (value?["spaces"]?.arrayValue ?? []).compactMap { entry -> RemoteSpace? in
			guard entry.isObject, let id = nonEmpty(entry["id"]?.stringValue), seen.insert(id).inserted else { return nil }
			let icon = entry["icon"]
			return RemoteSpace(
				id: id,
				name: nonEmpty(entry["name"]?.stringValue) ?? id,
				icon: RemoteSpaceIcon(kind: icon?["kind"]?.stringValue ?? "solar", value: icon?["value"]?.stringValue ?? "")
			)
		}
	}

	/// Largest attachment one `session.upload` may carry, before base64: one
	/// sealed frame holds ~1 MB of JSON, so attachments travel one per request.
	public static let maxUploadBytes = 700 * 1024

	public static func readModelOptions(_ value: JSONValue?) -> [RemoteModelOption] {
		(value?["models"]?.arrayValue ?? []).compactMap { entry -> RemoteModelOption? in
			guard entry.isObject, let key = nonEmpty(entry["key"]?.stringValue) else { return nil }
			return RemoteModelOption(
				key: key,
				name: nonEmpty(entry["name"]?.stringValue) ?? key,
				provider: entry["provider"]?.stringValue ?? String(key.split(separator: "/").first ?? ""),
				thinkingLevels: (entry["thinkingLevels"]?.arrayValue ?? []).compactMap { nonEmpty($0.stringValue) },
				defaultThinkingLevel: entry["defaultThinkingLevel"]?.stringValue,
				supportsImage: entry["supportsImage"]?.boolValue == true
			)
		}
	}

	/// In the desktop's order; entries without a name or of an unknown kind are dropped.
	public static func readSkillOptions(_ value: JSONValue?) -> [RemoteSkillOption] {
		var seen = Set<String>()
		return (value?["skills"]?.arrayValue ?? []).compactMap { entry -> RemoteSkillOption? in
			guard entry.isObject,
			      let name = nonEmpty(entry["name"]?.stringValue),
			      let kind = entry["type"]?.stringValue.flatMap(RemoteSkillOption.Kind.init(rawValue:))
			else { return nil }
			let option = RemoteSkillOption(
				name: name,
				alias: nonEmpty(entry["alias"]?.stringValue).flatMap { $0 == name ? nil : $0 },
				description: entry["description"]?.stringValue ?? "",
				kind: kind,
				source: entry["source"]?.stringValue ?? ""
			)
			return seen.insert(option.id).inserted ? option : nil
		}
	}

	/// JS truthiness for strings: empty strings count as missing.
	private static func nonEmpty(_ text: String?) -> String? {
		guard let text, !text.isEmpty else { return nil }
		return text
	}
}

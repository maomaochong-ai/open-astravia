import Foundation

/// The model and thinking level picked in the model sheet, which New Session
/// and the chat title share. `nil` model is the desktop's default; `nil` level
/// leaves the model's own.
public struct ModelChoice: Equatable, Codable, Sendable {
	public var modelKey: String?
	public var thinkingLevel: String?

	public init(modelKey: String? = nil, thinkingLevel: String? = nil) {
		self.modelKey = modelKey
		self.thinkingLevel = thinkingLevel
	}

	/// Levels the chosen model offers. None for the desktop's default: the phone
	/// does not know which model that is.
	public func levels(in options: [RemoteModelOption]) -> [String] {
		guard let modelKey else { return [] }
		return options.first { $0.key == modelKey }?.thinkingLevels ?? []
	}

	/// What of this choice the desktop still offers: a model it no longer lists falls
	/// back to its default, a level the model lacks to the model's own. An empty list
	/// is not known yet and keeps everything.
	public func available(in options: [RemoteModelOption]) -> ModelChoice {
		guard let modelKey, !options.isEmpty else { return self }
		guard options.contains(where: { $0.key == modelKey }) else { return ModelChoice() }
		var choice = self
		if let level = thinkingLevel, !levels(in: options).contains(level) { choice.thinkingLevel = nil }
		return choice
	}

	/// Switches model, keeping the level only where the new model offers it.
	public mutating func pick(_ modelKey: String?, in options: [RemoteModelOption]) {
		self.modelKey = modelKey
		if let level = thinkingLevel, !levels(in: options).contains(level) { thinkingLevel = nil }
	}

	/// Models by provider, providers in the order the desktop lists them.
	public static func groups(_ options: [RemoteModelOption]) -> [(provider: String, models: [RemoteModelOption])] {
		var order: [String] = []
		var byProvider: [String: [RemoteModelOption]] = [:]
		for option in options {
			if byProvider[option.provider] == nil { order.append(option.provider) }
			byProvider[option.provider, default: []].append(option)
		}
		return order.map { ($0, byProvider[$0] ?? []) }
	}

	/// Favorited models that are currently offered by the desktop, in desktop order.
	public static func favorites(in options: [RemoteModelOption], keys: Set<String>) -> [RemoteModelOption] {
		options.filter { keys.contains($0.key) }
	}

	/// Case-insensitive substring match across model name, key, and provider.
	public static func matches(_ option: RemoteModelOption, query: String) -> Bool {
		let trimmed = query.trimmingCharacters(in: .whitespacesAndNewlines)
		guard !trimmed.isEmpty else { return true }
		return option.name.localizedStandardContains(trimmed)
			|| option.key.localizedStandardContains(trimmed)
			|| option.provider.localizedStandardContains(trimmed)
	}

	/// The groups search shows, narrowed to their matching models; a blank query keeps every group.
	public static func searchResults(_ options: [RemoteModelOption], query: String) -> [(provider: String, models: [RemoteModelOption])] {
		let trimmed = query.trimmingCharacters(in: .whitespacesAndNewlines)
		guard !trimmed.isEmpty else { return groups(options) }
		return groups(options).compactMap { group in
			let matched = group.models.filter { matches($0, query: trimmed) }
			return matched.isEmpty ? nil : (group.provider, matched)
		}
	}

	/// Keeps `tab` while the provider it names is still offered; otherwise picks the best tab again.
	public static func reconciledTab(
		_ tab: ModelPickerTab,
		options: [RemoteModelOption],
		selectedKey: String?,
		favorites: Set<String>
	) -> ModelPickerTab {
		if case let .provider(provider) = tab, !options.contains(where: { $0.provider == provider }) {
			return initialTab(selectedKey: selectedKey, options: options, favorites: favorites)
		}
		return tab
	}

	/// Picks the most useful initial tab when opening the model picker:
	/// Favorites if there are any and the selected model is either a favorite or unset;
	/// otherwise the selected model's provider, falling back to the first provider.
	public static func initialTab(
		selectedKey: String?,
		options: [RemoteModelOption],
		favorites: Set<String>
	) -> ModelPickerTab {
		let hasFavorites = options.contains { favorites.contains($0.key) }
		if hasFavorites, selectedKey == nil || selectedKey.map({ favorites.contains($0) }) == true {
			return .favorites
		}
		if let selectedKey, let provider = options.first(where: { $0.key == selectedKey })?.provider {
			return .provider(provider)
		}
		if let first = options.first?.provider {
			return .provider(first)
		}
		return .favorites
	}
}

/// Active category in the model picker: either the user's starred models or one provider group.
public enum ModelPickerTab: Hashable, Sendable {
	case favorites
	case provider(String)
}

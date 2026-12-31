import SwiftUI
import AstraviaKit

/// Model and thinking level, picked from a sheet that rises from the bottom.
/// Follows the desktop's provider-group + favorites layout on a single unified surface:
/// floating rail + plain list on iPad, horizontal category bar + plain list on iPhone.
struct ModelSheet: View {
	var options: [RemoteModelOption]
	/// Adds a first row for the desktop's default model (New Session).
	var offersDefault = false
	var onChange: (ModelChoice) -> Void

	@Environment(AppModel.self) private var model
	@Environment(\.dismiss) private var dismiss
	@Environment(\.horizontalSizeClass) private var horizontalSizeClass

	/// Follows each tap at once; the owner's choice may only catch up after a round trip.
	@State private var choice: ModelChoice
	@State private var tab: ModelPickerTab = .favorites
	@State private var tabInitialized = false
	@State private var query = ""

	init(options: [RemoteModelOption], choice: ModelChoice, offersDefault: Bool = false, onChange: @escaping (ModelChoice) -> Void) {
		self.options = options
		self.offersDefault = offersDefault
		self.onChange = onChange
		_choice = State(initialValue: choice)
	}

	private var searching: Bool { !query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
	private var isRegular: Bool { horizontalSizeClass == .regular }
	private var current: RemoteModelOption? { options.first { $0.key == choice.modelKey } }

	var body: some View {
		let groups = ModelChoice.groups(options)
		let favorites = ModelChoice.favorites(in: options, keys: model.favoriteModelKeys)
		let levels = choice.levels(in: options)

		NavigationStack {
			Group {
				if options.isEmpty {
					HStack(spacing: 10) {
						ProgressView()
						Text(L10n.Chat.modelsLoading).foregroundStyle(Theme.dim)
					}
					.frame(maxWidth: .infinity, maxHeight: .infinity)
				} else if isRegular && !searching {
					twoPaneLayout(groups: groups, favorites: favorites, levels: levels)
				} else {
					compactLayout(groups: groups, favorites: favorites, levels: levels)
				}
			}
			.background(Theme.page.ignoresSafeArea())
			.searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: L10n.Chat.modelSearch)
			.navigationTitle(L10n.Chat.model)
			.navigationBarTitleDisplayMode(.inline)
			.toolbar {
				ToolbarItem(placement: .confirmationAction) {
					Button(L10n.Common.done) { dismiss() }
						.accessibilityIdentifier("modelSheet.done")
				}
			}
		}
		.presentationDetents(UIDevice.current.userInterfaceIdiom == .pad ? [.large] : [.medium, .large])
		.presentationDragIndicator(.visible)
		.presentationSizing(.page)
		.onAppear { initializeTabIfNeeded() }
		.onChange(of: options) { _, next in reconcileTab(with: next) }
	}

	private func initializeTabIfNeeded() {
		guard !tabInitialized, !options.isEmpty else { return }
		tabInitialized = true
		tab = ModelChoice.initialTab(selectedKey: choice.modelKey, options: options, favorites: model.favoriteModelKeys)
	}

	/// A provider the refreshed list no longer offers falls back to the best tab instead of an empty list.
	private func reconcileTab(with options: [RemoteModelOption]) {
		guard !options.isEmpty else { return }
		guard tabInitialized else {
			initializeTabIfNeeded()
			return
		}
		tab = ModelChoice.reconciledTab(tab, options: options, selectedKey: choice.modelKey, favorites: model.favoriteModelKeys)
	}

	// MARK: - iPad Two-Pane Layout (Unified Surface, Borderless Rail + Plain Model List)

	private func twoPaneLayout(
		groups: [(provider: String, models: [RemoteModelOption])],
		favorites: [RemoteModelOption],
		levels: [String]
	) -> some View {
		HStack(alignment: .top, spacing: 0) {
			ScrollView {
				VStack(alignment: .leading, spacing: 4) {
					railItem(
						tab: .favorites,
						title: L10n.Chat.modelFavorites,
						symbol: "star.fill",
						symbolColor: Theme.yellow,
						count: favorites.count
					)
					if !groups.isEmpty {
						Spacer().frame(height: 10)
						ForEach(groups, id: \.provider) { group in
							railItem(
								tab: .provider(group.provider),
								title: group.provider,
								symbol: nil,
								symbolColor: Theme.dim,
								count: group.models.count
							)
						}
					}
				}
				.padding(.leading, 16)
				.padding(.trailing, 8)
				.padding(.vertical, 8)
			}
			.frame(width: 196)

			VStack(spacing: 0) {
				if !levels.isEmpty {
					thinkingBar(levels: levels)
						.padding(.horizontal, 12)
						.padding(.top, 4)
						.padding(.bottom, 6)
				}
				List {
					if offersDefault {
						defaultRow
							.plainModelRow()
					}
					activeTabRows(groups: groups, favorites: favorites)
				}
				.listStyle(.plain)
				.scrollContentBackground(.hidden)
				.animation(.snappy, value: choice.modelKey)
				.animation(.snappy, value: tab)
			}
		}
	}

	private func railItem(tab target: ModelPickerTab, title: String, symbol: String?, symbolColor: Color, count: Int) -> some View {
		let active = tab == target
		return Button {
			tapHaptic()
			tab = target
		} label: {
			HStack(spacing: 8) {
				if let symbol {
					Image(systemName: symbol)
						.font(.caption.weight(.semibold))
						.foregroundStyle(symbolColor)
				}
				Text(title)
					.font(.subheadline.weight(active ? .semibold : .regular))
					.foregroundStyle(active ? Theme.ink : Theme.dim)
					.lineLimit(1)
				Spacer(minLength: 4)
				if count > 0 {
					Text("\(count)")
						.font(.caption2.monospacedDigit())
						.foregroundStyle(active ? Theme.ink2 : Theme.faint)
				}
			}
			.padding(.horizontal, 12)
			.padding(.vertical, 9)
			.background(active ? Theme.card2 : Color.clear, in: .rect(cornerRadius: 10, style: .continuous))
			.contentShape(.rect)
		}
		.buttonStyle(.plain)
	}

	// MARK: - iPhone & Search Layout

	private func compactLayout(
		groups: [(provider: String, models: [RemoteModelOption])],
		favorites: [RemoteModelOption],
		levels: [String]
	) -> some View {
		VStack(spacing: 0) {
			if !searching {
				categoryStrip(groups: groups, favoritesCount: favorites.count)
					.padding(.top, 4)
					.padding(.bottom, 8)
			}
			if !levels.isEmpty {
				thinkingBar(levels: levels)
					.padding(.horizontal, 12)
					.padding(.bottom, 8)
			}
			List {
				if offersDefault && !searching {
					defaultRow
						.plainModelRow()
				}
				if searching {
					searchResults
				} else {
					activeTabRows(groups: groups, favorites: favorites)
				}
			}
			.listStyle(.plain)
			.scrollContentBackground(.hidden)
			.animation(.snappy, value: choice.modelKey)
			.animation(.snappy, value: tab)
		}
	}

	private func categoryStrip(groups: [(provider: String, models: [RemoteModelOption])], favoritesCount: Int) -> some View {
		ScrollView(.horizontal, showsIndicators: false) {
			HStack(spacing: 8) {
				categoryChip(
					target: .favorites,
					title: favoritesCount > 0 ? "\(L10n.Chat.modelFavorites) \(favoritesCount)" : L10n.Chat.modelFavorites,
					symbol: "star.fill",
					symbolColor: Theme.yellow
				)
				ForEach(groups, id: \.provider) { group in
					categoryChip(target: .provider(group.provider), title: group.provider, symbol: nil, symbolColor: Theme.dim)
				}
			}
			.padding(.horizontal, 16)
		}
	}

	private func categoryChip(target: ModelPickerTab, title: String, symbol: String?, symbolColor: Color) -> some View {
		let active = tab == target
		return Button {
			tapHaptic()
			tab = target
		} label: {
			HStack(spacing: 5) {
				if let symbol {
					Image(systemName: symbol)
						.font(.caption2.weight(.semibold))
						.foregroundStyle(active ? Theme.pillInk : symbolColor)
				}
				Text(title).lineLimit(1)
			}
			.font(.subheadline.weight(.medium))
			.foregroundStyle(active ? Theme.pillInk : Theme.ink2)
			.padding(.horizontal, 12)
			.padding(.vertical, 7)
			.background(active ? Theme.pill : Theme.card2, in: .capsule)
			.contentShape(.capsule)
		}
		.buttonStyle(.plain)
		.accessibilityAddTraits(active ? .isSelected : [])
	}

	// MARK: - Thinking Level Bar

	private func thinkingBar(levels: [String]) -> some View {
		HStack(spacing: 10) {
			Text(L10n.Chat.thinkingLevel)
				.font(.caption.weight(.medium))
				.foregroundStyle(Theme.dim)
				.padding(.leading, 8)
			LevelPicker(levels: levels, selected: choice.thinkingLevel ?? current?.defaultThinkingLevel) { level in
				update { $0.thinkingLevel = level }
			}
		}
	}

	// MARK: - Rows

	@ViewBuilder
	private func activeTabRows(
		groups: [(provider: String, models: [RemoteModelOption])],
		favorites: [RemoteModelOption]
	) -> some View {
		switch tab {
		case .favorites:
			if favorites.isEmpty {
				ContentUnavailableView {
					Label(L10n.Chat.modelFavorites, systemImage: "star")
				} description: {
					Text(L10n.Chat.modelFavoritesEmpty)
				}
				.padding(.top, 40)
				.plainModelRow()
			} else {
				ForEach(favorites) { option in
					modelRow(option, showProvider: true)
						.plainModelRow()
				}
			}
		case let .provider(provider):
			if let group = groups.first(where: { $0.provider == provider }) {
				ForEach(group.models) { option in
					modelRow(option, showProvider: false)
						.plainModelRow()
				}
			}
		}
	}

	@ViewBuilder
	private var searchResults: some View {
		let matched = ModelChoice.searchResults(options, query: query)
		if matched.isEmpty {
			ContentUnavailableView.search(text: query)
				.padding(.top, 40)
				.plainModelRow()
		} else {
			ForEach(matched, id: \.provider) { group in
				Text(group.provider)
					.font(.caption.weight(.semibold))
					.foregroundStyle(Theme.dim)
					.padding(.horizontal, 20)
					.padding(.top, 14)
					.padding(.bottom, 4)
					.plainModelRow()
				ForEach(group.models) { option in
					modelRow(option, showProvider: false)
						.plainModelRow()
				}
			}
		}
	}

	private var defaultRow: some View {
		let selected = choice.modelKey == nil
		return Button {
			update { $0.pick(nil, in: options) }
		} label: {
			HStack(spacing: 12) {
				VStack(alignment: .leading, spacing: 2) {
					Text(L10n.NewSession.defaultModel)
						.font(.body.weight(selected ? .semibold : .regular))
						.foregroundStyle(Theme.ink)
					Text(L10n.NewSession.defaultModelHint)
						.font(.caption)
						.foregroundStyle(Theme.dim)
				}
				Spacer(minLength: 0)
				if selected {
					Image(systemName: "checkmark")
						.font(.subheadline.weight(.semibold))
						.foregroundStyle(Theme.ink)
				}
			}
			.padding(.horizontal, 14)
			.padding(.vertical, 10)
			.background(selected ? Theme.card2 : Color.clear, in: .rect(cornerRadius: 12, style: .continuous))
			.contentShape(.rect)
		}
		.buttonStyle(.plain)
		.padding(.horizontal, 12)
		.padding(.vertical, 2)
		.accessibilityAddTraits(selected ? .isSelected : [])
		.accessibilityIdentifier("modelSheet.model.default")
	}

	private func modelRow(_ option: RemoteModelOption, showProvider: Bool) -> some View {
		let selected = choice.modelKey == option.key
		let favorited = model.favoriteModelKeys.contains(option.key)
		return HStack(spacing: 8) {
			Button {
				update { $0.pick(option.key, in: options) }
			} label: {
				HStack(spacing: 10) {
					VStack(alignment: .leading, spacing: 2) {
						Text(option.name)
							.font(.body.weight(selected ? .semibold : .regular))
							.foregroundStyle(Theme.ink)
							.lineLimit(1)
						if showProvider {
							Text(option.provider)
								.font(.caption)
								.foregroundStyle(Theme.dim)
								.lineLimit(1)
						}
					}
					Spacer(minLength: 0)
					if selected {
						Image(systemName: "checkmark")
							.font(.subheadline.weight(.semibold))
							.foregroundStyle(Theme.ink)
					}
				}
				.contentShape(.rect)
			}
			.buttonStyle(.plain)
			.accessibilityAddTraits(selected ? .isSelected : [])
			.accessibilityIdentifier("modelSheet.model.\(option.key)")

			Button {
				tapHaptic()
				withAnimation(.snappy) { model.toggleFavoriteModel(option.key) }
			} label: {
				Image(systemName: favorited ? "star.fill" : "star")
					.font(.subheadline)
					.foregroundStyle(favorited ? Theme.yellow : Theme.faint)
					.frame(width: 30, height: 30)
					.contentShape(.rect)
			}
			.buttonStyle(.plain)
			.accessibilityLabel(favorited ? L10n.Chat.modelFavoriteRemove : L10n.Chat.modelFavoriteAdd)
			.accessibilityIdentifier("modelSheet.favorite.\(option.key)")
		}
		.padding(.leading, 14)
		.padding(.trailing, 8)
		.padding(.vertical, 8)
		.background(selected ? Theme.card2 : Color.clear, in: .rect(cornerRadius: 12, style: .continuous))
		.padding(.horizontal, 12)
		.padding(.vertical, 1)
	}

	private func update(_ change: (inout ModelChoice) -> Void) {
		var next = choice
		change(&next)
		guard next != choice else { return }
		choice = next
		onChange(next)
	}
}

private extension View {
	func plainModelRow() -> some View {
		listRowInsets(EdgeInsets())
			.listRowSeparator(.hidden)
			.listRowBackground(Color.clear)
	}
}

/// The chosen model's thinking levels as a row of capsules.
private struct LevelPicker: View {
	var levels: [String]
	var selected: String?
	var onSelect: (String) -> Void

	var body: some View {
		ScrollView(.horizontal) {
			HStack(spacing: 6) {
				ForEach(levels, id: \.self) { level in
					let on = level == selected
					Button { onSelect(level) } label: {
						Text(L10n.Chat.level(level))
							.font(.caption.weight(.medium))
							.foregroundStyle(on ? Theme.pillInk : Theme.ink2)
							.padding(.horizontal, 12)
							.frame(height: 28)
							.background(on ? Theme.pill : Theme.card2, in: .capsule)
					}
					.buttonStyle(.plain)
					.accessibilityAddTraits(on ? .isSelected : [])
					.accessibilityIdentifier("modelSheet.level.\(level)")
				}
			}
			.padding(.vertical, 4)
		}
		.scrollIndicators(.hidden)
		.animation(.snappy, value: selected)
	}
}

/// A page's title with the model and thinking level under it, as the chat and New Session
/// show it at the top; tapping it opens the model sheet.
struct ModelTitle: View {
	var title: String
	var detail: String
	var online: Bool
	/// The chevron, while there is a list to pick from.
	var picks: Bool
	/// Stronger where the bar has a picture behind it.
	var detailColor = Color.secondary

	var body: some View {
		VStack(alignment: .leading, spacing: 1) {
			Text(title).font(.headline).lineLimit(1)
			HStack(spacing: 4) {
				Circle().fill(online ? Theme.green : Color.secondary).frame(width: 6, height: 6)
				Text(detail).lineLimit(1)
				if picks {
					Image(systemName: "chevron.down").font(.caption2.weight(.semibold))
				}
			}
			.font(.caption)
			.foregroundStyle(detailColor)
		}
	}
}

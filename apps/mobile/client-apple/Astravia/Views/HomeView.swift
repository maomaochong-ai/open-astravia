import SwiftUI
import AstraviaKit

/// The drawer over the slot: the Astravia title and Close stay at the top, then a short list of
/// ways in (New Session, pairing, the remote screen) and every session under a status filter that sticks
/// to the top. The link pill, Search and Settings float at the bottom, and Search opens its
/// field there. Only there once a desktop is paired.
struct HomeView: View {
	@Environment(AppModel.self) private var model
	@Environment(Router.self) private var router
	@Environment(\.homeBeside) private var homeBeside
	@State private var filter = SessionFilter()
	@State private var query = ""
	@State private var searchActive = false
	@State private var desktopsOpen = false
	/// The session whose delete is waiting on confirmation.
	@State private var deleting: RemoteSessionSummary?
	@State private var depth = ScrollDepth()

	/// Searching folds the top bar and the ways in away and lists matching projects, from the first tap until cancelled.
	private var searching: Bool { searchActive || !query.isEmpty }

	private var rows: [RemoteSessionSummary] {
		// Narrow before sorting: typing and filtering never sort sessions that are not shown.
		let matched = model.sessions.filter { filter.matches($0, conversationCwd: model.conversationCwd) && HomeSearch.matches($0, query) }
		return SessionFilter.ordered(matched)
	}

	var body: some View {
		let rows = rows
		List {
			Section {
				if searching {
					projectResults
				} else {
					entries
				}
			}
			Section {
				SessionCardRows(rows: rows, deleting: $deleting)
				if rows.isEmpty { emptyState }
			} header: {
				FilterBar(filter: $filter).pinnedFilterHeader(depth)
			}
		}
		.listStyle(.plain)
		// The ways in lead straight into the list's header.
		.listSectionSpacing(0)
		.scrollContentBackground(.hidden)
		.scrollDismissesKeyboard(.immediately)
		.background { (homeBeside ? Theme.sidebar : Theme.page).ignoresSafeArea() }
		.trackScrollDepth(depth)
		// Pinning moves the row to the top; let it travel there.
		.animation(.snappy, value: rows.map(\.id))
		.animation(.snappy, value: searching)
		.refreshable { await model.refreshSessions() }
		.sessionDeleteDialog($deleting, model: model)
		.sheet(isPresented: $desktopsOpen) {
			DesktopSwitcherSheet()
				.environment(router)
		}
		// The title only names the page for Back and VoiceOver.
		.navigationTitle(L10n.Home.title)
		.toolbarVisibility(.hidden, for: .navigationBar)
		.safeAreaBar(edge: .top) {
			if !searching {
				topBar.transition(.move(edge: .top).combined(with: .opacity))
			}
		}
		.safeAreaBar(edge: .bottom) { bottomBar }
		// A workspace the desktop has since dropped falls back to the main one.
		.onChange(of: model.spaces) {
			filter.scope = model.workspaces.normalized(filter.scope)
		}
	}

	private var topBar: some View {
		HStack {
			HStack(spacing: 4) {
				Image("AstraviaMark")
					.resizable()
					.scaledToFit()
					.frame(width: 26, height: 26)
					.accessibilityHidden(true)
				Text(L10n.appName)
					.font(.title3.bold())
					.foregroundStyle(Theme.ink)
					.accessibilityAddTraits(.isHeader)
			}
			Spacer()
			if !homeBeside {
				GlassCircleButton(symbol: "xmark", size: 48, label: L10n.Common.close, identifier: "home.close") {
					tapHaptic()
					router.closeDrawer()
				}
			}
		}
		.padding(.horizontal, 16)
		.padding(.top, 4)
		.padding(.bottom, 8)
	}

	@ViewBuilder
	private var bottomBar: some View {
		if searching {
			NativeSearchBar(text: $query, active: $searchActive.animation(.snappy), placeholder: L10n.Home.searchPlaceholder, focused: true)
				.padding(.horizontal, 8)
				.padding(.bottom, 4)
				.transition(.opacity)
		} else {
			HStack(spacing: 12) {
				LinkPill()
				Spacer()
				Group {
					GlassCircleButton(symbol: "magnifyingglass", size: 56, label: L10n.Home.search, identifier: "home.search") {
						withAnimation(.snappy) { searchActive = true }
					}
					// Nothing to search until there is a session.
					.disabled(model.sessions.isEmpty)
					GlassCircleButton(symbol: "gearshape", size: 56, label: L10n.Settings.title, identifier: "home.settings") {
						router.openSettings()
					}
				}
			}
			.padding(.bottom, 4)
			.padding(.horizontal, 16)
			.transition(.opacity)
		}
	}

	/// Where New Session starts, when the filter has chosen a place.
	private var newSessionDetail: String? {
		switch (filter.scope, SessionTarget(filter.scope)) {
		case (.all, _): nil
		case let (_, .project(cwd)): projectName(cwd)
		case let (_, .conversation(spaceId)):
			model.workspaces.hasCustom ? L10n.Space.conversations(in: model.workspaces.workspace(spaceId)) : nil
		}
	}

	/// Ways in, as plain icon-and-label rows. One list row, so they sit closer than list rows can.
	private var entries: some View {
		VStack(spacing: 0) {
			EntryRow(
				symbol: "square.and.pencil",
				title: L10n.NewSession.title,
				detail: newSessionDetail,
				identifier: "home.newSession"
			) {
				router.startNewSession(in: SessionTarget(filter.scope))
			}
			EntryRow(symbol: "qrcode.viewfinder", title: L10n.Home.connectComputer, detail: model.desktop?.desktopName, identifier: "home.connect") {
				router.showPairing = true
			}
			if model.pairedDesktops.count > 1 {
				EntryRow(symbol: "desktopcomputer", title: L10n.Home.computers, detail: model.desktop?.desktopName, identifier: "home.desktops") {
					desktopsOpen = true
				}
			}
			if RemoteControlEntry.isOffered {
				EntryRow(symbol: "display", title: L10n.Remote.title, identifier: "home.remote") {
					router.openRemote()
				}
			}
		}
		.bareRow()
	}

	/// Projects whose name matches, above the matching sessions.
	@ViewBuilder
	private var projectResults: some View {
		let projects = ProjectDigest.all(model.sessions, projects: model.projects, conversationCwd: model.conversationCwd)
			.filter { HomeSearch.matches($0, query) }
		if !projects.isEmpty {
			Text(L10n.Home.kindProject)
				.font(.headline)
				.foregroundStyle(Theme.dim)
				.padding(.horizontal, 20)
				.bareRow(top: 12, bottom: 4)
			ForEach(projects) { project in
				Button { router.path.append(.project(project.cwd)) } label: {
					ProjectRow(project: project, workspace: model.workspaces.hasCustom ? L10n.Space.name(model.workspaces.workspace(project.spaceId)) : nil)
						.frame(maxWidth: .infinity, alignment: .leading)
						.contentShape(.rect)
				}
				.buttonStyle(.plain)
				.padding(.horizontal, 20)
				.bareRow(bottom: 4)
			}
		}
	}

	@ViewBuilder
	private var emptyState: some View {
		Group {
			if model.sessions.isEmpty {
				if model.sessionsLoaded || LinkIndicator(model.link) == .offline {
					// New Session is the floating button at the bottom.
					ContentUnavailableView(L10n.Home.empty, systemImage: "tray", description: Text(L10n.Home.emptyDescription))
				}
			} else if !query.trimmingCharacters(in: .whitespaces).isEmpty {
				ContentUnavailableView.search(text: query)
			} else {
				ContentUnavailableView {
					Label(L10n.Home.emptyFiltered, systemImage: "line.3.horizontal.decrease.circle")
				} description: {
					Text(L10n.Home.emptyFilteredDescription)
				} actions: {
					Button(L10n.Home.clearFilters) { withAnimation { filter = SessionFilter() } }
						.accessibilityIdentifier("filter.clear")
				}
			}
		}
		.bareRow(top: 24)
	}

	private func projectName(_ cwd: String) -> String {
		model.projects.first { $0.cwd == cwd }?.name
			?? model.sessions.first { $0.projectCwd == cwd }?.projectName
			?? URL(fileURLWithPath: cwd).lastPathComponent
	}
}

/// Switches the active paired computer while every other one keeps its link alive.
struct DesktopSwitcherSheet: View {
	@Environment(AppModel.self) private var model
	@Environment(Router.self) private var router
	@Environment(\.dismiss) private var dismiss
	@State private var unpairTargetKey: String?

	var body: some View {
		NavigationStack {
			List {
				Section {
					ForEach(model.pairedDesktops, id: \.desktopIdentityKey) { desktop in
						let current = desktop.desktopIdentityKey == model.desktopKey
						Button {
							model.switchDesktop(to: desktop.desktopIdentityKey)
							dismiss()
							router.startNewSession()
						} label: {
							HStack(spacing: 14) {
								Image(systemName: "laptopcomputer")
									.font(.system(size: 22, weight: .medium))
									.foregroundStyle(Theme.pillInk)
									.frame(width: 46, height: 46)
									.background(Theme.pill.gradient, in: .rect(cornerRadius: 12))
								VStack(alignment: .leading, spacing: 2) {
									Text(desktop.desktopName)
										.font(.body.weight(.medium))
										.foregroundStyle(Theme.ink)
										.lineLimit(1)
									Text(linkLine(model.desktopLinks[desktop.desktopIdentityKey] ?? .offline))
										.font(.subheadline)
										.foregroundStyle(.secondary)
										.lineLimit(1)
								}
								Spacer(minLength: 8)
								if current {
									Image(systemName: "checkmark.circle.fill")
										.foregroundStyle(Theme.green)
										.accessibilityLabel(L10n.Settings.currentComputer)
								}
							}
							.contentShape(.rect)
						}
						.buttonStyle(.plain)
						.accessibilityIdentifier("desktops.row.\(desktop.desktopIdentityKey)")
						.swipeActions(edge: .trailing, allowsFullSwipe: false) {
							Button(role: .destructive) {
								unpairTargetKey = desktop.desktopIdentityKey
							} label: {
								Label(L10n.Settings.unpair, systemImage: "trash")
							}
						}
					}
				} footer: {
					Text(L10n.Settings.switchComputerHint)
				}
				Section {
					Button {
						dismiss()
						router.openPairing()
					} label: {
						Label(L10n.Settings.rescan, systemImage: "qrcode.viewfinder")
					}
					.foregroundStyle(Theme.ink)
				}
			}
			.navigationTitle(L10n.Settings.computers)
			.navigationBarTitleDisplayMode(.inline)
			.toolbar {
				ToolbarItem(placement: .topBarTrailing) {
					Button(L10n.Common.close, systemImage: "xmark") { dismiss() }
				}
			}
		}
		.presentationDetents([.medium, .large])
		.alert(L10n.Settings.unpair, isPresented: Binding(get: { unpairTargetKey != nil }, set: { if !$0 { unpairTargetKey = nil } })) {
			Button(L10n.Common.cancel, role: .cancel) { unpairTargetKey = nil }
			Button(L10n.Settings.unpair, role: .destructive) {
				model.unpair(unpairTargetKey)
				unpairTargetKey = nil
			}
		} message: {
			Text(L10n.Settings.unpairConfirm)
		}
	}

	private func linkLine(_ link: LinkSnapshot) -> String {
		switch LinkIndicator(link) {
		case .online:
			guard let channel = link.channel else { return L10n.Common.online }
			return "\(L10n.Common.online) · \(channel.label)"
		case .connecting: return L10n.Link.connecting
		case let .reconnecting(attempt): return L10n.Link.reconnecting(attempt)
		case .offline: return L10n.Common.offline
		}
	}
}

/// One of Home's ways in: an icon and a label, no background.
private struct EntryRow: View {
	var symbol: String
	var title: String
	var detail: String? = nil
	var identifier: String
	var action: () -> Void

	var body: some View {
		Button {
			tapHaptic()
			action()
		} label: {
			HStack(spacing: 14) {
				Image(systemName: symbol)
					.font(.title3)
					.frame(width: 28)
				Text(title)
					.font(.body.weight(.medium))
				Spacer(minLength: 0)
				if let detail {
					Text(detail)
						.font(.subheadline)
						.foregroundStyle(Theme.dim)
						.lineLimit(1)
				}
			}
			.foregroundStyle(Theme.ink)
			.padding(.horizontal, 20)
			.padding(.vertical, 8)
			.contentShape(.rect)
		}
		.buttonStyle(.plain)
		.accessibilityIdentifier(identifier)
	}
}

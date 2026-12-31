import SwiftUI
import AstraviaKit

/// The one place a project is chosen, rising from the bottom: the desktop's conversations and
/// every project, most recently active first, with a search once there are many. New Session
/// picks where to start; Home's filter adds a first row for every session. With custom
/// workspaces on the desktop, a switcher above the rows picks whose conversations and
/// projects they list; without any the sheet is just the rows. The plus makes a new project on
/// the desktop, in the workspace shown, and picks it.
struct ProjectSheet: View {
	var selection: ProjectScope
	/// Adds "All Sessions" above the conversations (Home's filter).
	var offersAll = false
	var onPick: (ProjectScope) -> Void
	@Environment(AppModel.self) private var model
	@Environment(\.dismiss) private var dismiss
	@State private var query = ""
	/// The workspace the rows show once the user taps a chip; until then the selection's own.
	@State private var browsing: String?
	@State private var naming = false
	@State private var newName = ""
	@State private var creating = false
	@State private var problem: String?

	private var searching: Bool { !query.trimmingCharacters(in: .whitespaces).isEmpty }

	var body: some View {
		let workspaces = model.workspaces
		let digests = ProjectDigest.all(model.sessions, projects: model.projects, conversationCwd: model.conversationCwd)
		let current = browsing.map(workspaces.resolve) ?? workspaces.selected(selection, projects: digests)
		// Searching looks through every workspace; otherwise only the current one's projects.
		let projects = searching
			? digests.filter { HomeSearch.matches($0, query) }
			: workspaces.projects(digests, in: current)
		NavigationStack {
			List {
				if !searching {
					if workspaces.hasCustom {
						switcher(workspaces, current: current)
							.listRowSeparator(.hidden)
							.listRowBackground(Color.clear)
							.listRowInsets(EdgeInsets(top: 4, leading: 0, bottom: 4, trailing: 0))
					}
					Section {
						if offersAll {
							row(.all, symbol: "tray.full", title: L10n.Home.allSessions, detail: L10n.Home.sessionCount(model.sessions.count))
							if workspaces.hasCustom {
								row(.space(current), symbol: "square.stack", title: L10n.Space.allInSpace, detail: L10n.Home.sessionCount(count(.space(current))))
							}
						}
						row(.conversations(current), symbol: "bubble.left", title: L10n.Home.conversation, detail: L10n.Home.sessionCount(count(.conversations(current))))
					}
				}
				if !projects.isEmpty {
					Section(L10n.Home.kindProject) {
						ForEach(projects) { project in
							row(
								.project(project.cwd),
								symbol: projectSymbol,
								title: project.name,
								detail: ProjectRow.detail(project, workspace: searching && workspaces.hasCustom ? L10n.Space.name(workspaces.workspace(project.spaceId)) : nil)
							)
						}
					}
				}
			}
			.overlay {
				if searching, projects.isEmpty { ContentUnavailableView.search(text: query) }
			}
			// Under the title, as the skill sheet has it: iOS 26 otherwise floats the field at the
			// bottom, over the last rows of the half-height sheet, and taps on them land on it.
			.searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always))
			.navigationTitle(L10n.Home.pickProject)
			.navigationBarTitleDisplayMode(.inline)
			.toolbar {
				ToolbarItem(placement: .cancellationAction) {
					Button(L10n.Common.close, systemImage: "xmark") { dismiss() }
				}
				if creating {
					ToolbarItem(placement: .primaryAction) {
						ProgressView().accessibilityLabel(L10n.NewProject.creating)
					}
				} else if model.canCreateProjects {
					ToolbarItem(placement: .primaryAction) {
						Button(L10n.NewProject.title, systemImage: "plus") {
							newName = ""
							naming = true
						}
						.accessibilityIdentifier("projectSheet.newProject")
					}
				}
			}
			.alert(L10n.NewProject.title, isPresented: $naming) {
				TextField(L10n.NewProject.name, text: $newName)
				Button(L10n.Common.cancel, role: .cancel) {}
				Button(L10n.NewProject.create) { Task { await create(in: current) } }
					.disabled(newName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
			} message: {
				Text(L10n.NewProject.message)
			}
			.alert(L10n.NewProject.failedTitle, isPresented: Binding { problem != nil } set: { if !$0 { problem = nil } }, presenting: problem) { _ in
				Button(L10n.Common.cancel, role: .cancel) {}
				// Back to the name, as typed.
				Button(L10n.NewProject.rename) { naming = true }
			} message: { problem in
				Text(problem)
			}
		}
		.presentationDetents(UIDevice.current.userInterfaceIdiom == .pad ? [.large] : [.medium, .large])
		.presentationDragIndicator(.visible)
		.presentationSizing(.page)
		// Brings in projects the phone has no session for yet.
		.task(id: model.online) {
			if model.online { await model.refreshProjects() }
		}
	}

	private func create(in spaceId: String) async {
		guard !creating else { return }
		creating = true
		defer { creating = false }
		switch await model.createProject(newName, spaceId: spaceId) {
		case let .created(project):
			onPick(.project(project.cwd))
			dismiss()
		case .exists: problem = L10n.NewProject.exists(newName.trimmingCharacters(in: .whitespacesAndNewlines))
		case .invalidName: problem = L10n.NewProject.invalidName
		case .failed: problem = L10n.NewProject.failed
		}
	}

	private static func identifier(_ scope: ProjectScope) -> String {
		switch scope {
		case .all: "projectSheet.all"
		case let .space(id): "projectSheet.space.\(id)"
		case let .conversations(id): "projectSheet.conversations.\(id)"
		case let .project(cwd): "projectSheet.\(cwd)"
		}
	}

	private func count(_ scope: ProjectScope) -> Int {
		let filter = SessionFilter(scope: scope)
		return model.sessions.count { filter.matches($0, conversationCwd: model.conversationCwd) }
	}

	/// One chip per workspace, the main one first. Tapping only changes the rows below.
	private func switcher(_ workspaces: Workspaces, current: String) -> some View {
		ScrollView(.horizontal, showsIndicators: false) {
			HStack(spacing: 8) {
				ForEach(workspaces.all) { workspace in
					let chosen = workspace.id == current
					Button { browsing = workspace.id } label: {
						HStack(spacing: 6) {
							SpaceGlyphView(glyph: workspace.glyph)
							Text(L10n.Space.name(workspace)).lineLimit(1)
						}
						.font(.subheadline.weight(.medium))
						.foregroundStyle(chosen ? Theme.pillInk : Theme.ink2)
						.padding(.horizontal, 12)
						.padding(.vertical, 8)
						.background(chosen ? Theme.pill : Theme.card2, in: .rect(cornerRadius: 10, style: .continuous))
						.contentShape(.rect)
					}
					.buttonStyle(.plain)
					.accessibilityAddTraits(chosen ? .isSelected : [])
					.accessibilityIdentifier("projectSheet.workspace.\(workspace.id)")
				}
			}
			.padding(.horizontal, Self.switcherInset)
		}
		// The row is clipped by the list cell's rounded corners; fading both edges over the
		// padding hides that cut while scrolling and leaves the chips at rest untouched.
		.mask {
			HStack(spacing: 0) {
				LinearGradient(colors: [.clear, .black], startPoint: .leading, endPoint: .trailing)
					.frame(width: Self.switcherInset)
				Rectangle()
				LinearGradient(colors: [.black, .clear], startPoint: .leading, endPoint: .trailing)
					.frame(width: Self.switcherInset)
			}
		}
		.accessibilityLabel(L10n.Space.title)
	}

	private static let switcherInset: CGFloat = 20

	private func row(_ scope: ProjectScope, symbol: String, title: String, detail: String) -> some View {
		let chosen = scope == model.workspaces.normalized(selection)
		return Button {
			onPick(scope)
			dismiss()
		} label: {
			HStack(spacing: 12) {
				Image(systemName: symbol)
					.font(.body.weight(.medium))
					.foregroundStyle(Theme.ink2)
					.frame(width: 36, height: 36)
					.background(Theme.card2, in: .rect(cornerRadius: 10, style: .continuous))
				VStack(alignment: .leading, spacing: 2) {
					Text(title).foregroundStyle(Theme.ink).lineLimit(1)
					Text(detail).font(.caption).foregroundStyle(Theme.dim).lineLimit(1)
				}
				Spacer(minLength: 0)
				if chosen {
					Image(systemName: "checkmark").font(.body.weight(.semibold)).foregroundStyle(Theme.ink)
				}
			}
			.contentShape(.rect)
		}
		// The default style, so the list makes the whole cell the button: `.plain` leaves only
		// the label tappable and a tap on the cell's top or bottom margin does nothing.
		.accessibilityAddTraits(chosen ? .isSelected : [])
		.accessibilityIdentifier(Self.identifier(scope))
	}
}

/// A workspace's icon: an SF Symbol, or its emoji as text.
struct SpaceGlyphView: View {
	var glyph: SpaceGlyph

	var body: some View {
		switch glyph {
		case let .symbol(name): Image(systemName: name)
		case let .text(emoji): Text(emoji)
		}
	}
}

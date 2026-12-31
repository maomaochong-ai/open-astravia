import SwiftUI
import AstraviaKit

enum SwarmRoute: Hashable {
	case worker(String)
	case record(String)
	case file(String)
}

private enum SwarmTab: String, CaseIterable, Identifiable {
	case overview, board, hive, landings

	var id: String { rawValue }

	var title: String {
		switch self {
		case .overview: L10n.Swarm.overview
		case .board: L10n.Swarm.board
		case .hive: L10n.Swarm.hive
		case .landings: L10n.Swarm.landings
		}
	}
}

/// The session's swarm in full (ADR-0191): how far it is, what its members tell each other, who sits
/// where in the hive and what landed, with the decisions it waits for. An ended swarm is only looked at.
struct SwarmPanel: View {
	@State private var panel: SwarmPanelModel
	@State private var path: [SwarmRoute] = []
	@State private var confirmingEnd = false
	@State private var choosingUnlanded = false
	@State private var actionFailed = false
	@AppStorage("swarm.tab") private var storedTab = SwarmTab.overview
	@Environment(AppModel.self) private var model

	init(app: AppModel, sessionId: String) {
		_panel = State(initialValue: SwarmPanelModel(app: app, sessionId: sessionId))
	}

	private var tabs: [SwarmTab] {
		SwarmTab.allCases.filter { $0 != .landings || panel.shown?.detail?.landings.isEmpty == false }
	}

	private var tab: SwarmTab { tabs.contains(storedTab) ? storedTab : .overview }

	var body: some View {
		NavigationStack(path: $path) {
			Group {
				if let swarm = panel.shown {
					VStack(spacing: 0) {
						header(swarm)
						content(swarm)
							.frame(maxWidth: .infinity, maxHeight: .infinity)
					}
				} else if panel.loadFailed {
					SwarmLoadFailure { Task { await panel.retry() } }
				} else {
					ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
				}
			}
			.background(Theme.page)
			.navigationTitle(L10n.Swarm.title)
			.navigationBarTitleDisplayMode(.inline)
			.toolbar {
				ToolbarItem(placement: .topBarTrailing) { menu }
			}
			.navigationDestination(for: SwarmRoute.self) { route in
				switch route {
				case let .worker(name): SwarmWorkerScreen(panel: panel, name: name)
				case let .record(name): SwarmRecordScreen(panel: panel, name: name)
				case let .file(file): FilePreviewScreen(sessionId: panel.sessionId, path: file, title: file.split(separator: "/").last.map(String.init) ?? file)
				}
			}
		}
		// Links to files on the computer open here, over the panel, rather than in Safari.
		.environment(\.openURL, OpenURLAction { url in
			guard case let .desktopFile(href) = ReplyLink.classify(url) else { return .systemAction }
			path.append(.file(href))
			return .handled
		})
		.onChange(of: panel.shown, initial: true) { sync() }
		.onChange(of: model.online) { _, online in if online { sync() } }
		.confirmationDialog(L10n.Swarm.endTitle, isPresented: $confirmingEnd, titleVisibility: .visible) {
			Button(L10n.Swarm.end, role: .destructive) { act { await panel.end() } }
			Button(L10n.Common.cancel, role: .cancel) {}
		} message: {
			Text(L10n.Swarm.endMessage)
		}
		.confirmationDialog(L10n.Swarm.unlandedTitle, isPresented: $choosingUnlanded, titleVisibility: .visible) {
			Button(L10n.Swarm.landAll) { act { await panel.end(.land) } }
			Button(L10n.Swarm.discardAll, role: .destructive) { act { await panel.end(.discard) } }
			Button(L10n.Common.cancel, role: .cancel) {}
		} message: {
			Text(L10n.Swarm.unlandedMessage)
		}
		.alert(L10n.Swarm.actionFailed, isPresented: $actionFailed) {
			Button(L10n.Common.done) {}
		}
		.presentationDetents([.medium, .large])
		.presentationDragIndicator(.visible)
		.presentationSizing(.page)
	}

	private func sync() { Task { await panel.syncBoard() } }

	private func act(_ action: @escaping () async -> SwarmPanelModel.Outcome) {
		Task {
			switch await action() {
			case .done: break
			case .needsChoice: choosingUnlanded = true
			case .failed: actionFailed = true
			}
		}
	}

	private func askToEnd(_ swarm: SwarmView) {
		if swarm.phase == .ending || swarm.unlandedFiles > 0 { choosingUnlanded = true } else { confirmingEnd = true }
	}

	// MARK: Header

	private func header(_ swarm: SwarmView) -> some View {
		VStack(alignment: .leading, spacing: 12) {
			HStack(spacing: 12) {
				Text(swarm.summary)
					.font(.subheadline)
					.foregroundStyle(Theme.ink2)
					.frame(maxWidth: .infinity, alignment: .leading)
				if !panel.readOnly { mainAction(swarm) }
			}
			if !panel.readOnly, let notice = swarm.notice {
				HStack(alignment: .firstTextBaseline, spacing: 12) {
					Text(notice)
						.foregroundStyle(Theme.orange)
						.frame(maxWidth: .infinity, alignment: .leading)
					Button(swarm.decision == .unlanded ? L10n.Swarm.decide : L10n.Swarm.end) { askToEnd(swarm) }
						.fontWeight(.semibold)
						.foregroundStyle(Theme.ink)
						.buttonStyle(.plain)
						.disabled(!panel.canAct)
						.accessibilityIdentifier("swarm.decide")
				}
				.font(.footnote)
			}
			Picker(L10n.Swarm.title, selection: Binding(get: { tab }, set: { storedTab = $0 })) {
				ForEach(tabs) { Text($0.title).tag($0) }
			}
			.pickerStyle(.segmented)
			.labelsHidden()
			.accessibilityIdentifier("swarm.tabs")
		}
		.padding(.horizontal, 20)
		.padding(.top, 8)
		.padding(.bottom, 12)
	}

	@ViewBuilder
	private func mainAction(_ swarm: SwarmView) -> some View {
		switch swarm.phase {
		case .running:
			Button(L10n.Swarm.pause, systemImage: "pause.fill") { Task { await panel.pause() } }
				.modifier(SwarmActionStyle(enabled: panel.canAct))
				.accessibilityIdentifier("swarm.pause")
		case .paused:
			Button(L10n.Swarm.resume, systemImage: "play.fill") { act { await panel.resume() } }
				.modifier(SwarmActionStyle(enabled: panel.canAct))
				.accessibilityIdentifier("swarm.resume")
		case .ending, .ended:
			EmptyView()
		}
	}

	@ViewBuilder
	private var menu: some View {
		let earlier = panel.latest?.detail?.earlier ?? []
		if !panel.readOnly || !earlier.isEmpty {
			Menu {
				if let latest = panel.latest, !earlier.isEmpty {
					Picker(L10n.Swarm.pickSwarm, selection: Binding(get: { panel.pickedId }, set: { id in Task { await panel.pick(id) } })) {
						Text(L10n.Swarm.latestSwarm(TimeFormat.relative(latest.detail?.startedAt ?? 0))).tag(String?.none)
						ForEach(earlier) { Text(L10n.Swarm.earlierSwarm(TimeFormat.relative($0.startedAt))).tag(Optional($0.swarmId)) }
					}
					.pickerStyle(.inline)
				}
				if !panel.readOnly, let swarm = panel.latest {
					Button(L10n.Swarm.end, systemImage: "stop.circle", role: .destructive) { askToEnd(swarm) }
						.disabled(!panel.canAct)
				}
			} label: {
				Image(systemName: "ellipsis")
			}
			.accessibilityLabel(L10n.Chat.more)
			.accessibilityIdentifier("swarm.more")
		}
	}

	@ViewBuilder
	private func content(_ swarm: SwarmView) -> some View {
		switch tab {
		case .overview: SwarmOverview(swarm: swarm)
		case .board: SwarmBoardList(panel: panel, swarm: swarm)
		case .hive: SwarmHiveMap(swarm: swarm, callouts: panel.readOnly ? [] : panel.board.callouts) { path.append(.worker($0)) }
		case .landings:
			SwarmLandingList(swarm: swarm, canRevert: panel.canAct) { landing in act { await panel.revert(landing) } }
		}
	}
}

private struct SwarmActionStyle: ViewModifier {
	let enabled: Bool

	func body(content: Content) -> some View {
		content
			.font(.footnote.weight(.semibold))
			.foregroundStyle(enabled ? Theme.ink : Theme.faint)
			.buttonStyle(.plain)
			.disabled(!enabled)
	}
}

struct SwarmLoadFailure: View {
	let retry: () -> Void

	var body: some View {
		ContentUnavailableView {
			Label(L10n.Swarm.loadFailed, systemImage: "wifi.slash")
		} actions: {
			Button(L10n.Common.retry, action: retry).buttonStyle(.glass)
		}
	}
}

/// A quiet title over a part of a page, set off by space alone.
struct SwarmSection<Content: View>: View {
	let title: String
	var trailing: String?
	@ViewBuilder let content: Content

	var body: some View {
		VStack(alignment: .leading, spacing: 10) {
			HStack {
				Text(title)
				Spacer()
				if let trailing { Text(trailing) }
			}
			.font(.footnote.weight(.medium))
			.foregroundStyle(Theme.dim)
			.accessibilityAddTraits(.isHeader)
			content
		}
		.frame(maxWidth: .infinity, alignment: .leading)
	}
}

/// Text that may run long: cut to a few lines until opened.
struct SwarmFoldedText: View {
	let text: String
	var lines = 6
	@State private var open = false

	/// Rough on purpose: a text near the limit at worst offers a button that reveals little.
	private var long: Bool { text.count > lines * 24 || text.count { $0 == "\n" } >= lines }

	var body: some View {
		VStack(alignment: .leading, spacing: 6) {
			Text(text)
				.font(.subheadline)
				.lineSpacing(3)
				.foregroundStyle(Theme.ink)
				.lineLimit(open || !long ? nil : lines)
				.textSelection(.enabled)
			if long {
				Button(open ? L10n.Swarm.showLess : L10n.Swarm.showMore) { open.toggle() }
					.font(.footnote.weight(.medium))
					.foregroundStyle(Theme.dim)
					.buttonStyle(.plain)
			}
		}
	}
}

// MARK: - Overview

/// What the swarm is to achieve, how far each task is, and everyone in it.
private struct SwarmOverview: View {
	let swarm: SwarmView

	var body: some View {
		let detail = swarm.detail
		let tasks = detail?.tasks ?? []
		let progress = detail?.progress ?? SwarmTodo(done: 0, total: 0)
		let roster = swarm.roster
		ScrollView {
			VStack(alignment: .leading, spacing: 28) {
				SwarmSection(title: L10n.Swarm.goal) {
					if let goal = detail?.goal {
						SwarmFoldedText(text: goal)
					} else {
						placeholder(L10n.Swarm.noGoal)
					}
				}
				SwarmSection(title: L10n.Swarm.tasks, trailing: progress.total > 0 ? L10n.Swarm.progress(progress.done, progress.total) : nil) {
					if tasks.isEmpty {
						placeholder(L10n.Swarm.noTasks)
					} else {
						ForEach(tasks) { task in SwarmTaskRow(task: task, worker: task.worker.flatMap(swarm.member)) }
					}
				}
				if swarm.sharesFolder {
					SwarmSection(title: L10n.Swarm.sharedFolder) { placeholder(L10n.Swarm.sharedFolderHint) }
				}
				// Waiting minutes move on while the page is open.
				TimelineView(.periodic(from: .now, by: 30)) { context in
					let now = context.date.timeIntervalSince1970 * 1000
					VStack(alignment: .leading, spacing: 28) {
						if !roster.active.isEmpty {
							SwarmSection(title: L10n.Swarm.workers(roster.active.count)) { members(roster.active, now: now) }
						}
						if !roster.retired.isEmpty {
							SwarmSection(title: L10n.Swarm.retiredGroup(roster.retired.count)) { members(roster.retired, now: now) }
						}
					}
				}
			}
			.padding(.horizontal, 20)
			.padding(.top, 8)
			.padding(.bottom, 32)
		}
	}

	private func placeholder(_ text: String) -> some View {
		Text(text).font(.subheadline).foregroundStyle(Theme.dim)
	}

	private func members(_ members: [SwarmMember], now: Double) -> some View {
		ForEach(members) { member in
			NavigationLink(value: SwarmRoute.worker(member.name)) {
				SwarmMemberRow(member: member, now: now).contentShape(Rectangle())
			}
			.buttonStyle(.plain)
		}
	}
}

/// How a task or a todo stands, as a square mark: filled when done, half when under way.
struct SwarmStatusMark: View {
	let status: SwarmTaskStatus

	var body: some View {
		Image(systemName: symbol)
			.font(.footnote)
			.foregroundStyle(status == .inProgress ? Theme.blue : status == .done ? Theme.green : Theme.faint)
			.accessibilityLabel(status.label)
	}

	private var symbol: String {
		switch status {
		case .pending: "square"
		case .inProgress: "square.lefthalf.filled"
		case .done: "checkmark.square.fill"
		case .cancelled: "xmark.square"
		}
	}
}

private struct SwarmTaskRow: View {
	let task: SwarmTask
	let worker: SwarmMember?

	var body: some View {
		if let worker {
			NavigationLink(value: SwarmRoute.worker(worker.name)) { row.contentShape(Rectangle()) }
				.buttonStyle(.plain)
		} else {
			row
		}
	}

	private var row: some View {
		HStack(alignment: .firstTextBaseline, spacing: 10) {
			SwarmStatusMark(status: task.status)
			Text(task.title)
				.font(.subheadline)
				.foregroundStyle(task.status == .done || task.status == .cancelled ? Theme.dim : Theme.ink)
				.strikethrough(task.status == .cancelled)
				.frame(maxWidth: .infinity, alignment: .leading)
				.multilineTextAlignment(.leading)
			if let worker {
				HStack(spacing: 4) {
					Rectangle().fill(Color(worker.color)).frame(width: 7, height: 7)
					Text("@\(worker.name)").lineLimit(1)
				}
				.font(.caption)
				.foregroundStyle(Theme.dim)
			}
		}
		.padding(.vertical, 3)
		.accessibilityElement(children: .combine)
	}
}

// MARK: - Landings

/// What reached the project folder, or was thrown away, newest first.
private struct SwarmLandingList: View {
	let swarm: SwarmView
	let canRevert: Bool
	let revert: (SwarmLanding) -> Void
	@State private var undoing: SwarmLanding?

	var body: some View {
		ScrollView {
			LazyVStack(alignment: .leading, spacing: 24) {
				ForEach(swarm.detail?.landings ?? []) { landing in
					SwarmLandingRow(landing: landing, worker: swarm.member(landing.worker), canRevert: canRevert && !landing.reverted) {
						if landing.kind == .landed { undoing = landing } else { revert(landing) }
					}
				}
			}
			.padding(.horizontal, 20)
			.padding(.top, 8)
			.padding(.bottom, 32)
		}
		.confirmationDialog(L10n.Swarm.undoTitle, isPresented: Binding(get: { undoing != nil }, set: { if !$0 { undoing = nil } }), titleVisibility: .visible, presenting: undoing) { landing in
			Button(L10n.Swarm.undo, role: .destructive) { revert(landing) }
			Button(L10n.Common.cancel, role: .cancel) {}
		} message: { _ in
			Text(L10n.Swarm.undoMessage)
		}
	}
}

private struct SwarmLandingRow: View {
	private static let shortList = 4

	let landing: SwarmLanding
	let worker: SwarmMember?
	let canRevert: Bool
	let revert: () -> Void
	@State private var open = false

	private var state: String {
		var parts = [landing.kind == .landed ? L10n.Swarm.files(landing.fileCount) : L10n.Swarm.discarded]
		if landing.reverted {
			parts.append(landing.kind == .landed ? L10n.Swarm.undone : L10n.Swarm.restored)
		} else if landing.kind == .landed, landing.verdict != .none {
			parts.append(landing.verdict == .verified ? L10n.Swarm.verified : L10n.Swarm.outdated)
		}
		return (parts + [TimeFormat.relative(landing.at)]).joined(separator: " · ")
	}

	var body: some View {
		let files = open ? landing.files : Array(landing.files.prefix(Self.shortList))
		HStack(alignment: .top, spacing: 12) {
			PixelBeeView(state: .working, dispatchIndex: worker?.colorIndex ?? 0, size: 24)
			VStack(alignment: .leading, spacing: 6) {
				HStack(alignment: .firstTextBaseline) {
					VStack(alignment: .leading, spacing: 2) {
						Text("@\(landing.worker)").font(.subheadline.weight(.medium)).foregroundStyle(Theme.ink)
						Text(state).font(.footnote).foregroundStyle(Theme.dim)
					}
					Spacer(minLength: 8)
					if canRevert {
						Button(landing.kind == .landed ? L10n.Swarm.undo : L10n.Swarm.restore, action: revert)
							.font(.footnote.weight(.semibold))
							.foregroundStyle(Theme.ink)
							.buttonStyle(.plain)
					}
				}
				ForEach(files, id: \.self) { file in
					// Undone or discarded changes are not in the folder, so there is nothing to open.
					if landing.kind == .landed, !landing.reverted {
						NavigationLink(value: SwarmRoute.file(file)) { name(file, Theme.ink2) }.buttonStyle(.plain)
					} else {
						name(file, Theme.faint)
					}
				}
				if landing.files.count > files.count {
					Button(L10n.Swarm.moreFiles(landing.fileCount - files.count)) { open = true }
						.font(.footnote)
						.foregroundStyle(Theme.dim)
						.buttonStyle(.plain)
				} else if landing.fileCount > files.count {
					Text(L10n.Swarm.moreFiles(landing.fileCount - files.count)).font(.footnote).foregroundStyle(Theme.faint)
				}
			}
		}
	}

	private func name(_ file: String, _ color: Color) -> some View {
		Text(file)
			.font(.mono(12))
			.foregroundStyle(color)
			.lineLimit(1)
			.truncationMode(.head)
			.padding(.vertical, 2)
			.frame(maxWidth: .infinity, alignment: .leading)
			.contentShape(Rectangle())
	}
}

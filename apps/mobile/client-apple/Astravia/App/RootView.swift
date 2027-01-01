import SwiftUI
import AstraviaKit

/// What the root shows: one session at a time, New Session when there is none.
enum Slot: Hashable {
	/// The target is chosen up front; by default the desktop's main conversations.
	case newSession(SessionTarget)
	case session(String)
}

/// Pages inside the Home drawer.
enum Route: Hashable {
	case project(String)
	case settings
}

/// Navigation state shared by every screen: the session in the root slot, and
/// Home as a drawer over it with its own stack.
@Observable
final class Router {
	var slot: Slot = .newSession(.mainConversation)
	/// Home's pages, kept while the drawer is closed so it reopens where it was left.
	var path: [Route] = []
	var drawerOpen = false
	/// Updated by `HomeDrawer` when the window is wide enough to pin Home beside the slot.
	var homeBeside = false
	/// Whether the pinned sidebar is currently visible on wide windows; defaults to pinned.
	var sidebarVisible = true
	/// The pairing screen, opened on purpose from an empty state or Settings.
	var showPairing = false
	/// Settings as a sheet on wide iPad windows.
	var showSettings = false
	/// The computer's screen, full screen over everything.
	var showRemote = false
	/// Deferred presentation triggered from inside the Settings sheet once it finishes dismissing.
	private var afterSettings: (() -> Void)?

	/// What New Session had when its start failed, put back when it reopens.
	var failedStart: NewSessionStart?
	/// A session a notification asked to open after its desktop becomes active.
	var sessionAfterDesktopSwitch: String?

	func openDrawer() {
		if homeBeside {
			withAnimation(.snappy) { sidebarVisible = true }
			return
		}
		dismissKeyboard()
		withAnimation(.snappy) { drawerOpen = true }
	}

	func toggleSidebar() {
		guard homeBeside else { return }
		withAnimation(.snappy) { sidebarVisible.toggle() }
	}

	func closeDrawer() {
		guard drawerOpen else { return }
		withAnimation(.snappy) { drawerOpen = false }
	}

	func openSettings() {
		dismissKeyboard()
		if homeBeside {
			showSettings = true
		} else {
			if path.last != .settings { path.append(.settings) }
			openDrawer()
		}
	}

	func openPairing() {
		dismissKeyboard()
		if showSettings {
			afterSettings = { [weak self] in self?.showPairing = true }
			showSettings = false
		} else {
			showPairing = true
		}
	}

	func settingsDismissed() {
		let next = afterSettings
		afterSettings = nil
		next?()
	}

	func openRemote() {
		dismissKeyboard()
		if showSettings {
			afterSettings = { [weak self] in self?.showRemote = true }
			showSettings = false
		} else {
			showRemote = true
		}
	}

	/// A blank New Session in the slot, starting at `target`.
	func startNewSession(in target: SessionTarget = .mainConversation) {
		fill(.newSession(target))
	}

	/// Puts `sessionId`'s chat in the slot.
	func show(_ sessionId: String) {
		fill(.session(sessionId))
	}

	/// Another computer became active: leave the previous computer's chat and remote screen.
	func switchDesktop(sessionId: String? = nil) {
		withoutAnimation {
			slot = sessionId.map { .session($0) } ?? .newSession(.mainConversation)
			failedStart = nil
			showRemote = false
			if path.last != .settings { path.removeAll() }
		}
	}

	/// Back to New Session with what was typed, unless the user already left `sessionId`'s chat.
	func returnToNewSession(_ start: NewSessionStart, from sessionId: String) {
		guard slot == .session(sessionId) else { return }
		failedStart = start
		withoutAnimation { slot = .newSession(start.target) }
	}

	/// Unpaired: nothing of the old desktop stays on screen.
	func reset() {
		withoutAnimation {
			slot = .newSession(.mainConversation)
			path.removeAll()
			drawerOpen = false
			showSettings = false
			showRemote = false
			afterSettings = nil
			sessionAfterDesktopSwitch = nil
		}
	}

	/// The slot changes at once, under the drawer as it slides away.
	private func fill(_ next: Slot) {
		withoutAnimation { slot = next }
		showSettings = false
		closeDrawer()
	}

	private func withoutAnimation(_ change: () -> Void) {
		var transaction = Transaction()
		transaction.disablesAnimations = true
		withTransaction(transaction, change)
	}
}

struct RootView: View {
	@Environment(AppModel.self) private var model
	@Environment(SessionNotifier.self) private var notifier
	@State private var router = Router()

	var body: some View {
		HomeDrawer(enabled: model.paired) {
			NavigationStack {
				switch router.slot {
				case let .newSession(target):
					NewSessionView(target: target).id(router.slot)
				// Its worktree was deleted on the desktop, which can no longer open it.
				case let .session(id) where model.session(model.resolve(id))?.worktree?.removed == true:
					RemovedWorktreeView(sessionId: model.resolve(id)).id(id)
				case let .session(id):
					SessionView(sessionId: id).id(id)
				}
			}
		} drawer: {
			NavigationStack(path: $router.path) {
				HomeView()
					.navigationDestination(for: Route.self) { route in
						switch route {
						case let .project(cwd): ProjectView(cwd: cwd)
						case .settings: SettingsView()
						}
					}
			}
		}
		.tint(Theme.ink)
		.environment(router)
		.background {
			if model.paired {
				Group {
					Button("") { router.startNewSession() }
						.keyboardShortcut("n", modifiers: .command)
					Button("") { router.openSettings() }
						.keyboardShortcut(",", modifiers: .command)
					Button("") { router.toggleSidebar() }
						.keyboardShortcut("s", modifiers: [.command, .control])
				}
				.opacity(0)
				.allowsHitTesting(false)
				.accessibilityHidden(true)
			}
		}
		.sheet(isPresented: $router.showPairing, onDismiss: { model.cancelPairing() }) {
			PairView()
				.environment(router)
		}
		.sheet(isPresented: $router.showSettings, onDismiss: { router.settingsDismissed() }) {
			SettingsSheet()
				.environment(router)
		}
		.fullScreenCover(isPresented: $router.showRemote) {
			RemoteDesktopScreen()
		}
		// Content fades out under every bar, as on iOS 26; iOS 27 otherwise draws a hard edge.
		// Outside the sheet above so it reaches every page, sheets included.
		.scrollEdgeEffectStyle(.soft, for: .all)
		.alert(model.lastError ?? "", isPresented: Binding(get: { model.lastError != nil }, set: { if !$0 { model.clearError() } })) {
			Button(L10n.Common.confirm, role: .cancel) { model.clearError() }
		}
		.onChange(of: model.desktopKey) { old, new in
			guard let old, let new, old != new else { return }
			let session = router.sessionAfterDesktopSwitch
			router.sessionAfterDesktopSwitch = nil
			router.switchDesktop(sessionId: session)
		}
		.onChange(of: model.paired) { _, paired in
			if !paired { router.reset() }
			QuickActions.update(paired: paired)
		}
		// The icon's menu asked for the screen; pairing comes first without a computer.
		.onChange(of: QuickActions.shared.remoteRequested, initial: true) { _, requested in
			guard requested, model.ready else { return }
			QuickActions.shared.remoteRequested = false
			if model.paired { router.openRemote() } else { router.showPairing = true }
		}
		.onChange(of: model.ready) { _, ready in
			guard ready else { return }
			openRequestedSession()
			QuickActions.update(paired: model.paired)
			if QuickActions.shared.remoteRequested {
				QuickActions.shared.remoteRequested = false
				if model.paired { router.openRemote() } else { router.showPairing = true }
			}
		}
		// The chat in the slot was deleted, here or on the desktop.
		.onChange(of: model.sessions.map(\.id)) { old, new in
			guard case let .session(slotted) = router.slot else { return }
			let id = model.resolve(slotted)
			if old.contains(id), !new.contains(id) { router.startNewSession() }
		}
		#if DEBUG
		// Screenshots of a chat without driving the UI: `-AstraviaOpenSession <id>` opens it once paired;
		// `-AstraviaOpenSession new` keeps New Session.
		.task(id: model.sessionsLoaded) {
			let arguments = ProcessInfo.processInfo.arguments
			guard model.sessionsLoaded, router.slot == .newSession(.mainConversation),
			      let index = arguments.firstIndex(of: "-AstraviaOpenSession"), index + 1 < arguments.count
			else { return }
			let target = arguments[index + 1]
			if target != "new" { router.show(target) }
		}
		#endif
		// A notification or the Live Activity was tapped.
		.onChange(of: notifier.requestedSession, initial: true) { openRequestedSession() }
		.onOpenURL { url in
			if let sessionId = SessionLink.sessionId(url) {
				notifier.requestedSession = sessionId
				return
			}
			// Case-blind: a code-only QR code is upper case (ADR-0138).
			guard url.scheme?.lowercased() == PairingURI.scheme, url.host?.lowercased() == PairingURI.host else { return }
			Task {
				if await model.pairWithCode(url.absoluteString) {
					router.showPairing = false
					model.refreshLink()
				}
			}
		}
	}

	/// A tap that launched the app arrives before the pairing is loaded, and waits for it.
	private func openRequestedSession() {
		guard model.ready, let sessionId = notifier.requestedSession else { return }
		let desktop = notifier.requestedDesktop
		notifier.requestedSession = nil
		notifier.requestedDesktop = nil
		if let desktop, desktop != model.desktopKey, model.pairedDesktops.contains(where: { $0.desktopIdentityKey == desktop }) {
			router.sessionAfterDesktopSwitch = sessionId
			model.switchDesktop(to: desktop)
			return
		}
		if model.paired { router.show(sessionId) }
	}
}

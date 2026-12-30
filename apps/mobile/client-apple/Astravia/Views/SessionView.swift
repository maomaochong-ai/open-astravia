import SwiftUI
import AstraviaKit

struct SessionView: View {
	let sessionId: String
	@Environment(AppModel.self) private var model
	@Environment(Router.self) private var router
	@Environment(\.slotWidth) private var slotWidth
	@State private var composer = ComposerController()
	@State private var pageWidth: CGFloat = 0
	@State private var renaming = false
	@State private var newTitle = ""
	/// Set when the user sends a prompt so the transcript scrolls to the new message once appended.
	@State private var scrollToBottomPending = false
	/// The panel the More menu opened.
	@State private var panel: SessionPanel?
	/// A desktop file a reply linked to, being previewed, and the link action that opens it.
	@State private var links = ReplyLinks()
	/// Caches `ChatLines` + block-expanded `ChatDisplayRow`s across unrelated view updates.
	@State private var displayCache = SessionDisplayCache()
	/// Turns whose finished work the user opened.
	@State private var openedTurns: Set<String> = []
	/// Reads each reply aloud as it is written; off until the user turns it on.
	@AppStorage(ReadAloud.autoReadKey) private var autoRead = false
	/// How much of the latest reply has gone to the reader.
	@State private var speechFeed = SpeechFeed()

	private var effectivePageWidth: CGFloat { slotWidth > 0 ? slotWidth : pageWidth }

	/// Keeps the reading column centered on wide iPad panes via padding rather than
	/// wrapping `LazyVStack` in `.frame(...)`, which breaks `.scrollPosition` virtualization.
	private var horizontalInset: CGFloat {
		let width = effectivePageWidth
		guard width > 0 else { return 20 }
		return max(20, ((width - CGFloat(AdaptiveLayout.contentMaxWidth)) / 2).rounded())
	}

	/// The desktop's id; a chat opened by New Session starts on a local one.
	private var id: String { model.resolve(sessionId) }
	/// The first prompt of a new session is still on its way to the desktop.
	private var starting: Bool { model.isStarting(sessionId) }
	/// Per-session observable box so streaming in another session never invalidates this view.
	private var box: TranscriptBox { model.transcriptBox(id) }
	/// New Session from here starts in this chat's project; `nil` is the conversations.
	private var newSessionCwd: String? {
		guard let cwd = model.session(id)?.projectCwd, cwd != model.conversationCwd else { return nil }
		return cwd
	}

	var body: some View {
		let transcript = box.state
		let active = transcript.sessionState.status.isActive
		// Tool names the desktop draws with a plugin view.
		let viewTools = model.pluginViews.toolNames
		let built = displayCache.resolve(
			items: transcript.items,
			waiting: active,
			viewTools: viewTools,
			hasOlder: transcript.hasOlder,
			opened: openedTurns
		)
		let rows = built.rows
		let speechSource = SpeechSource.latest(built.lines)

		Group {
			if rows.isEmpty {
				VStack {
					VStack(spacing: 12) {
						Text(emptyText(loaded: transcript.loaded))
							.multilineTextAlignment(.center)
						if !transcript.loaded, model.loadFailed.contains(id) {
							Button(L10n.Common.retry, systemImage: "arrow.clockwise") { model.retryLoading(id) }
						}
					}
					.font(.system(size: 13))
					.foregroundStyle(Theme.dim)
					.frame(maxWidth: .infinity)
					.padding(.vertical, 64)
					.padding(.horizontal, horizontalInset)
					Spacer(minLength: 0)
				}
				.frame(maxWidth: .infinity, maxHeight: .infinity)
				.contentShape(Rectangle())
				.onTapGesture { dismissKeyboard() }
			} else {
				ChatTranscriptView(
					sessionId: id,
					rows: rows,
					hasOlder: transcript.hasOlder,
					olderFailed: model.olderFailed.contains(id),
					oldestItemId: transcript.items.first?.id ?? "",
					needsBackfill: transcript.hasOlder && !transcript.stale && transcript.items.count < AppModel.historyPage,
					historyGeneration: box.historyGeneration,
					liveDetail: transcript.sessionState.detail,
					horizontalInset: horizontalInset,
					links: links,
					scrollToBottomPending: $scrollToBottomPending,
					openedTurns: $openedTurns,
					fetchOlder: { await model.fetchOlder(id) },
					insertOlder: { page, currentTop in
						insertOlder(page, currentTop: currentTop, transcript: transcript, active: active, viewTools: viewTools)
					}
				)
			}
		}
		.background(Theme.page)
		.onGeometryChange(for: CGFloat.self, of: \.size.width) { pageWidth = $0 }
		// A bar, not a plain inset: the conversation fades out under the composer like it
		// does under the title, instead of running into it.
		.safeAreaBar(edge: .bottom) {
			VStack(spacing: 0) {
				if !rows.isEmpty, model.loadFailed.contains(id) {
					LoadFailedBar { model.retryLoading(id) }
				}
				// While the agent waits on an answer, the question takes the composer's place.
				Group {
					if let request = transcript.pendingQuestion {
						QuestionPanel(
							request: request,
							onSubmit: { answers in Task { await model.respond(id, requestId: request.requestId, answers: answers) } },
							onCancel: { Task { await model.respond(id, requestId: request.requestId, answers: [], cancelled: true) } }
						)
						.id(request.requestId)
					} else {
						ChatInputBar(
							composer: composer,
							placeholder: L10n.Chat.composerPlaceholder,
							skillScope: model.session(id)?.projectCwd,
							sendDisabled: !model.online || starting,
							busy: active,
							onStop: { if !starting { Task { await model.abort(id) } } },
							onSend: { sent in
								dismissKeyboard()
								scrollToBottomPending = true
								Task {
									// Keep what was typed so a failed send is not lost.
									if await model.sendPrompt(id, sent.promptText, attachments: sent.attachments) == nil {
										composer.restoreIfEmpty(sent)
										scrollToBottomPending = false
									}
								}
							}
						)
					}
				}
				.frame(maxWidth: CGFloat(AdaptiveLayout.contentMaxWidth))
				.frame(maxWidth: .infinity)
			}
		}
		.animation(.snappy, value: transcript.pendingQuestion?.requestId)
		// The feed moves on even with reading off, so turning it on does not read out a backlog.
		.onChange(of: speechSource, initial: true) { _, source in
			guard let source else { return }
			let lines = speechFeed.next(source)
			if autoRead { ReadAloud.shared.enqueue(lines, turnId: source.turnId) }
		}
		.onChange(of: autoRead) { _, on in
			if !on { ReadAloud.shared.stop() }
		}
		.onDisappear { ReadAloud.shared.stop() }
		.navigationBarTitleDisplayMode(.inline)
		// The composer takes the bottom edge; a tab bar under it would stack two glass bars.
		.toolbar {
			ToolbarItem(placement: .topBarLeading) { DrawerButton() }
			// Beside the drawer button rather than centred, so a long title gets the width the buttons leave.
			ToolbarItem(placement: .topBarLeading) {
				ModelMenu(sessionId: id, busy: active || starting, pageWidth: effectivePageWidth)
			}
			.sharedBackgroundVisibility(.hidden)
			ToolbarItemGroup(placement: .topBarTrailing) {
				Button { router.startNewSession(in: newSessionCwd) } label: {
					Image(systemName: "square.and.pencil")
				}
				.accessibilityLabel(L10n.NewSession.title)
				.accessibilityIdentifier("chat.newSession")
				Menu {
					// The desktop's activity panel tabs, one entry each as the phone gains them.
					Section(L10n.Files.panels) {
						ForEach(SessionPanel.allCases) { item in
							let available = model.isAvailable(item)
							Button { panel = item } label: {
								Label(item.title, systemImage: item.systemImage)
								// Said only once the desktop's status is in, so a slow link does not claim it is old.
								if !available, model.link.desktop != nil { Text(L10n.Files.needsDesktopUpdate) }
							}
							.disabled(!available || !model.online)
						}
					}
					Toggle(L10n.Chat.autoRead, systemImage: "speaker.wave.2", isOn: $autoRead)
					Button(L10n.Chat.resync, systemImage: "arrow.clockwise") { Task { await model.resync(id) } }
					// The desktop's own sidebar actions, so it shows the same title and pin.
					Button(L10n.Session.rename, systemImage: "pencil") {
						newTitle = model.session(id)?.title ?? ""
						renaming = true
					}
					.disabled(!model.online)
					let pinned = model.session(id)?.pinned == true
					Button(pinned ? L10n.Session.unpin : L10n.Session.pin, systemImage: pinned ? "pin.slash" : "pin") {
						Task { await model.setPinned(id, !pinned) }
					}
					.disabled(!model.online)
				} label: {
					Image(systemName: "square.grid.2x2")
				}
				.accessibilityLabel(L10n.Chat.more)
				.accessibilityIdentifier("chat.more")
				// A chat New Session is still starting has no desktop session to act on yet.
				.disabled(starting)
			}
		}
		.sheet(item: $panel) { panel in
			SessionPanelSheet(panel: panel, sessionId: id)
		}
		.sheet(item: $links.file) { file in
			NavigationStack {
				FilePreviewScreen(sessionId: id, path: file.href, title: file.title)
			}
			.presentationDetents([.large])
			.presentationDragIndicator(.visible)
		}
		.alert(L10n.Session.renameTitle, isPresented: $renaming) {
			TextField(L10n.Session.renameTitle, text: $newTitle)
			Button(L10n.Common.cancel, role: .cancel) {}
			Button(L10n.Common.save) { Task { await model.rename(id, to: newTitle) } }
				.disabled(newTitle.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
		}
		// A new session is opened once its prompt is out; `openSession` then skips the history, which may still lack it.
		.task(id: "\(id) \(starting)") {
			guard !starting else { return }
			await model.followSession(id)
		}
	}

	/// What the chat says while it shows no message.
	private func emptyText(loaded: Bool) -> String {
		if loaded { return model.session(id)?.title ?? "" }
		if model.loadFailed.contains(id) { return L10n.Chat.loadFailed }
		return model.online ? L10n.Chat.loadingHistory : L10n.Chat.waitingForLink
	}


	/// Computes the surviving top anchor row before prepending an older page so a turn
	/// split across the page boundary keeps the viewport anchored in place.
	private func insertOlder(
		_ page: OlderPage,
		currentTop: String?,
		transcript: TranscriptState,
		active: Bool,
		viewTools: Set<String>
	) -> String? {
		let before = ChatDisplayRows.build(
			transcript.items,
			waiting: active,
			viewTools: viewTools,
			hideLeadingTimestamp: transcript.hasOlder,
			opened: openedTurns
		).rows.map(\.id)
		let merged = TranscriptReducer.reduce(transcript, .older(entries: page.entries, hasOlder: page.hasOlder))
		let after = Set(ChatDisplayRows.build(
			merged.items,
			waiting: active,
			viewTools: viewTools,
			hideLeadingTimestamp: merged.hasOlder,
			opened: openedTurns
		).rows.map(\.id))
		let anchor = ChatPagination.survivingTopAnchor(currentTop: currentTop, before: before, after: after)
		model.insertOlder(id, page)
		return anchor
	}
}

/// Isolated scrollable transcript view so scroll position writes and scroll-phase transitions
/// never re-evaluate `SessionView`, `ChatInputBar`, `ModelMenu`, or `ChatDisplayRows.build`.
private struct ChatTranscriptView: View {
	let sessionId: String
	let rows: [ChatDisplayRow]
	let hasOlder: Bool
	let olderFailed: Bool
	let oldestItemId: String
	/// Only the first few messages are in; the rest of the first page follows on its own.
	let needsBackfill: Bool
	let historyGeneration: Int
	let liveDetail: String?
	let horizontalInset: CGFloat
	let links: ReplyLinks
	@Binding var scrollToBottomPending: Bool
	@Binding var openedTurns: Set<String>
	let fetchOlder: () async -> OlderPage?
	let insertOlder: (OlderPage, String?) -> String?

	/// Starts anchored at the bottom edge so entering a long session lays out from the
	/// newest blocks upward without estimating or materializing earlier pages.
	@State private var scrollPosition = ScrollPosition(idType: String.self, edge: .bottom)
	/// Visible height of the scroll viewport (excluding bars), used to bottom-align short chats
	/// without out-of-range scroll offsets that make the scroll view bounce.
	@State private var visibleHeight: CGFloat = 0
	/// Far enough from the end to offer a jump there.
	@State private var farFromEnd = false
	/// Older history waits for the user to scroll up manually.
	@State private var userScrolled = false
	/// An older page that arrived while the chat was actively scrolling.
	@State private var heldPage: OlderPage?
	/// Prevents overlapping older-history fetches while scrolling up rapidly.
	@State private var loadingOlder = false
	/// Read only by live streaming text so starting/stopping scroll touches zero settled rows.
	@State private var scrollActivity = ScrollActivity()

	var body: some View {
		let prefetch = ChatPagination.prefetchRowId(in: rows, hasOlder: hasOlder, depth: 10)
		ScrollView {
			LazyVStack(alignment: .leading, spacing: 0) {
				if hasOlder {
					OlderHistoryRow(failed: olderFailed) { loadOlder() }
						.padding(.horizontal, horizontalInset)
						.task(id: "\(oldestItemId) \(userScrolled) \(olderFailed)") { if userScrolled, !olderFailed { loadOlder() } }
				}
				ForEach(rows) { row in
					chatRow(row)
						.padding(.horizontal, horizontalInset)
						.onAppear {
							if row.id == prefetch, userScrolled { loadOlder() }
						}
				}
			}
			.scrollTargetLayout()
			// At least as tall as the viewport so short chats sit above the composer and the
			// bottom scroll position stays in range; out-of-range offsets bounce endlessly.
			.frame(minHeight: max(0, visibleHeight - 24), alignment: .bottom)
			.padding(.top, 8)
			.padding(.bottom, 16)
			.environment(\.scrollActivity, scrollActivity)
			// Tapping the conversation puts the keyboard away; buttons inside keep their own taps.
			.contentShape(Rectangle())
			.onTapGesture { dismissKeyboard() }
		}
		// Opens on the newest line, while streaming never hijacks the user's scroll position.
		.scrollPosition($scrollPosition, anchor: .top)
		.onScrollGeometryChange(for: ScrollMetrics.self, of: { g in
			ScrollMetrics(
				offsetY: g.contentOffset.y,
				contentHeight: g.contentSize.height,
				visibleHeight: g.containerSize.height,
				farFromEnd: ChatViewport.farFromEnd(g)
			)
		}) { _, metrics in
			if abs(metrics.visibleHeight - visibleHeight) > 0.5 { visibleHeight = metrics.visibleHeight }
			// A flag, not the distance, so scrolling only touches view state when the threshold flips.
			if metrics.farFromEnd != farFromEnd {
				withAnimation(.snappy) { farFromEnd = metrics.farFromEnd }
			}
		}
		.onScrollPhaseChange { _, phase in
			let activeScroll = phase.isScrolling
			if scrollActivity.scrolling != activeScroll {
				scrollActivity.scrolling = activeScroll
			}
			if phase == .interacting, !userScrolled { userScrolled = true }
			if !activeScroll, let page = heldPage {
				heldPage = nil
				applyOlder(page)
			}
		}
		.scrollDismissesKeyboard(.interactively)
		// Floats just above the composer, which the safe area already keeps clear.
		.overlay(alignment: .bottom) {
			if farFromEnd {
				Button {
					withAnimation(.smooth(duration: 0.3)) { scrollPosition.scrollTo(edge: .bottom) }
				} label: {
					Image(systemName: "arrow.down")
						.font(.system(size: 17, weight: .semibold))
						.frame(width: 44, height: 44)
						.glassEffect(.regular.interactive(), in: .circle)
				}
				.buttonStyle(.plain)
				.accessibilityLabel(L10n.Chat.scrollToBottom)
				.accessibilityIdentifier("chat.scrollToBottom")
				.padding(.bottom, 12)
				.transition(.scale(scale: 0.6).combined(with: .opacity))
			}
		}
		// When live history replaces a cached snapshot before the user has scrolled away,
		// keep the viewport anchored to the bottom instead of stranding it on stale offsets.
		.onChange(of: historyGeneration) { _, _ in
			guard !userScrolled else { return }
			scrollPosition.scrollTo(edge: .bottom)
		}
		// The first few messages are in before the rest of the first page; fill it in on its own.
		.task(id: "\(oldestItemId) \(needsBackfill) \(olderFailed)") {
			if needsBackfill, !olderFailed { loadOlder() }
		}
		// After sending a message, scroll smoothly to the bottom once the new row lands.
		.onChange(of: rows.last?.id) { _, _ in
			guard scrollToBottomPending else { return }
			scrollToBottomPending = false
			userScrolled = false
			withAnimation(.smooth(duration: 0.25)) {
				scrollPosition.scrollTo(edge: .bottom)
			}
		}
	}

	private func loadOlder() {
		guard heldPage == nil, !loadingOlder else { return }
		loadingOlder = true
		Task {
			defer { loadingOlder = false }
			guard let page = await fetchOlder() else { return }
			if scrollActivity.scrolling { heldPage = page } else { applyOlder(page) }
		}
	}

	private func applyOlder(_ page: OlderPage) {
		guard userScrolled else {
			// Still on the newest message, where the chat opened: stay there.
			_ = insertOlder(page, nil)
			var transaction = Transaction()
			transaction.disablesAnimations = true
			withTransaction(transaction) { scrollPosition.scrollTo(edge: .bottom) }
			return
		}
		let boundTop = scrollPosition.viewID(type: String.self)
		let currentTop = boundTop ?? rows.first?.id
		let surviving = insertOlder(page, currentTop)
		// Without an id bound to the scroll position (the top was a transient row), pin the
		// surviving row explicitly so prepending never jumps to the top of the new page.
		if let surviving, boundTop == nil || surviving != currentTop {
			var transaction = Transaction()
			transaction.disablesAnimations = true
			withTransaction(transaction) {
				scrollPosition.scrollTo(id: surviving, anchor: .top)
			}
		}
	}

	private func chatRow(_ row: ChatDisplayRow) -> some View {
		let note: String? = row.isStreamingHead ? (liveDetail ?? "") : nil
		return ChatRowBox(row: row, note: note, links: links) { rowView(row) }
			.equatable()
	}

	@ViewBuilder
	private func rowView(_ row: ChatDisplayRow) -> some View {
		switch row {
		case let .timestamp(at):
			MarkerRow(text: TimeFormat.clock(at))
		case let .user(_, text, attachments):
			UserBubble(text: text, attachments: attachments)
		case let .marker(_, text):
			MarkerRow(text: text.isEmpty ? L10n.Chat.compacted : text)
		case let .head(id, startedAt, streaming, empty, ends):
			TurnHeader(id: id, startedAt: startedAt, streaming: streaming, empty: empty, note: streaming ? L10n.Chat.activity(liveDetail) : nil)
				.padding(.bottom, ends ? 20 : 10)
				.frame(maxWidth: .infinity, alignment: .leading)
		case let .fold(id, open):
			TurnFoldBar(open: open) {
				withAnimation(.snappy) { openedTurns.formSymmetricDifference([id]) }
			}
			.padding(.bottom, 6)
			.frame(maxWidth: .infinity, alignment: .leading)
		case let .work(_, steps, stage, live, ends, activity):
			WorkGroupView(steps: steps, stage: stage, live: live, activity: activity)
				.padding(.bottom, ends ? 20 : 10)
				.frame(maxWidth: .infinity, alignment: .leading)
		case let .pluginView(card, ends):
			PluginViewCard(tool: card, sessionId: sessionId)
				.padding(.bottom, ends ? 20 : 10)
				.frame(maxWidth: .infinity, alignment: .leading)
		case let .liveText(_, text, ends):
			StreamingMarkdown(text: text, live: true)
				.padding(.bottom, ends ? 20 : 10)
				.frame(maxWidth: .infinity, alignment: .leading)
		case let .markdownBlock(_, block, bottomSpacing):
			MarkdownBlockView(block: block)
				.padding(.bottom, bottomSpacing)
				.frame(maxWidth: .infinity, alignment: .leading)
		case let .error(_, message, count, ends):
			TurnPieceView(segment: .error(id: row.id, message: message, count: count), live: false, activity: nil, sessionId: sessionId)
				.padding(.bottom, ends ? 20 : 10)
				.frame(maxWidth: .infinity, alignment: .leading)
		case let .foot(id, conclusion):
			// The first icon lines up with the text above it.
			HStack(spacing: 4) {
				TurnCopyButton(conclusion: conclusion)
				TurnReadButton(turnId: id, conclusion: conclusion)
			}
			.padding(.leading, -7)
			.padding(.bottom, 20)
			.frame(maxWidth: .infinity, alignment: .leading)
		}
	}
}

/// Memoizes `ChatDisplayRows.build` inside `SessionView` so unrelated updates (toolbar,
/// sheets, width changes, etc.) never re-walk the transcript array.
private final class SessionDisplayCache {
	private var lastItems: [TranscriptItem] = []
	private var lastWaiting = false
	private var lastViewTools: Set<String> = []
	private var lastHasOlder = false
	private var lastOpened: Set<String> = []
	private var hasValue = false
	private var cached: (lines: [ChatLine], rows: [ChatDisplayRow]) = ([], [])

	func resolve(
		items: [TranscriptItem],
		waiting: Bool,
		viewTools: Set<String>,
		hasOlder: Bool,
		opened: Set<String>
	) -> (lines: [ChatLine], rows: [ChatDisplayRow]) {
		if hasValue,
		   lastWaiting == waiting,
		   lastHasOlder == hasOlder,
		   lastOpened == opened,
		   lastViewTools == viewTools,
		   lastItems == items
		{
			return cached
		}
		let built = ChatDisplayRows.build(
			items,
			waiting: waiting,
			viewTools: viewTools,
			hideLeadingTimestamp: hasOlder,
			opened: opened
		)
		lastItems = items
		lastWaiting = waiting
		lastViewTools = viewTools
		lastHasOlder = hasOlder
		lastOpened = opened
		hasValue = true
		cached = built
		return built
	}
}

/// Geometry values the chat updates from a single observer: viewport height for bottom-aligning
/// short chats, and whether the end of the chat is out of reach. Offset and content height make
/// every layout change a distinct value, so the observer never latches a transient reading.
private struct ScrollMetrics: Equatable {
	let offsetY: CGFloat
	let contentHeight: CGFloat
	let visibleHeight: CGFloat
	let farFromEnd: Bool
}

/// Runs on SwiftUI's render thread on device, so it must stay nonisolated.
private enum ChatViewport {
	nonisolated static func farFromEnd(_ geometry: ScrollGeometry) -> Bool {
		ChatScroll.offersJump(below: geometry.contentSize.height - geometry.visibleRect.maxY, viewport: geometry.containerSize.height)
	}
}

/// Says that what is on screen may be out of date, over the composer.
private struct LoadFailedBar: View {
	var retry: () -> Void

	var body: some View {
		HStack(spacing: 8) {
			Text(L10n.Chat.updateFailed)
			Button(L10n.Common.retry, systemImage: "arrow.clockwise", action: retry)
		}
		.font(.system(size: 13))
		.foregroundStyle(Theme.dim)
		.padding(.bottom, 8)
	}
}

/// Where older history is fetched, at the top of the chat.
private struct OlderHistoryRow: View {
	var failed: Bool
	var retry: () -> Void

	var body: some View {
		Group {
			if failed {
				Button(L10n.Common.retry, systemImage: "arrow.clockwise", action: retry)
					.font(.system(size: 13))
					.foregroundStyle(Theme.dim)
			} else {
				ProgressView()
					.accessibilityLabel(L10n.Chat.loadingHistory)
			}
		}
		.frame(maxWidth: .infinity, minHeight: 44)
		.padding(.bottom, 8)
	}
}

/// One chat row, compared by what it shows; its content is only built when that changes.
private struct ChatRowBox<Content: View>: View, Equatable {
	let row: ChatDisplayRow
	let note: String?
	let links: ReplyLinks
	@ViewBuilder let content: () -> Content

	// Set per row rather than on the chat: set there, it counted as changed on every
	// update of the chat, and every text on screen then updated with each streamed word.
	var body: some View { content().environment(\.openURL, links.action) }

	static func == (lhs: Self, rhs: Self) -> Bool {
		lhs.row == rhs.row && lhs.note == rhs.note
	}
}

/// Opens a reply's link to a desktop file in the chat; web links still go to Safari.
@Observable
private final class ReplyLinks {
	var file: LinkedFile?
	@ObservationIgnored private(set) var action = OpenURLAction { _ in .systemAction }

	init() {
		action = OpenURLAction { [weak self] url in
			guard case let .desktopFile(href) = ReplyLink.classify(url) else { return .systemAction }
			self?.file = LinkedFile(href: href)
			return .handled
		}
	}
}

/// A reply's link to a desktop file, kept as written for the desktop to resolve.
private struct LinkedFile: Identifiable {
	let href: String
	var id: String { href }
	var title: String { (href.removingPercentEncoding ?? href).split(separator: "/").last.map(String.init) ?? href }
}

/// The chat's title: what the session is about, with the model and thinking
/// level underneath. Tapping it opens the model sheet, which switches either
/// one on the desktop.
private struct ModelMenu: View {
	let sessionId: String
	var busy: Bool
	var pageWidth: CGFloat
	@Environment(AppModel.self) private var model
	@State private var picking = false

	var body: some View {
		let state = model.transcriptBox(sessionId).state.sessionState
		let options = model.models[sessionId] ?? []
		let current = options.first { $0.key == state.modelKey }
		Button { picking = true } label: {
			ModelTitle(title: title, detail: detail(state: state, current: current), online: model.online, picks: !options.isEmpty)
			// A toolbar item only gets its ideal width; cap at 420pt so sidebar expand keeps this width constant.
			.frame(width: CGFloat(AdaptiveLayout.toolbarTitleWidth(pageWidth: pageWidth, hasDrawerButton: true, trailingSlots: 2)), alignment: .leading)
		}
		.buttonStyle(.plain)
		// Switching mid-turn would change the model under a running reply.
		.disabled(options.isEmpty || busy || !model.online)
		.accessibilityIdentifier("chat.modelMenu")
		.sheet(isPresented: $picking) {
			ModelSheet(options: options, choice: ModelChoice(modelKey: state.modelKey, thinkingLevel: state.thinkingLevel)) { next in
				apply(next, over: state)
			}
		}
	}

	/// Sends what changed. A new model is sent with the level the sheet kept for it,
	/// so the desktop does not fall back to that model's default under the sheet.
	private func apply(_ next: ModelChoice, over state: RemoteSessionState) {
		let modelChanged = next.modelKey != state.modelKey
		let modelKey = modelChanged ? next.modelKey : nil
		let level = modelChanged || next.thinkingLevel != state.thinkingLevel ? next.thinkingLevel : nil
		Task { await model.configure(sessionId, modelKey: modelKey, thinkingLevel: level) }
	}

	private var title: String {
		guard let session = model.session(sessionId) else {
			// A session New Session is still starting is titled by its prompt.
			if case let .user(_, text, _, _)? = model.transcriptBox(sessionId).state.items.first { return text }
			return L10n.Home.untitled
		}
		let title = session.title.trimmingCharacters(in: .whitespaces)
		return title.isEmpty ? L10n.Home.untitled : title
	}

	private func detail(state: RemoteSessionState, current: RemoteModelOption?) -> String {
		let name = current?.name ?? state.model ?? model.desktop?.desktopName ?? ""
		guard let level = state.thinkingLevel, let current, !current.thinkingLevels.isEmpty else { return name }
		return "\(name) · \(L10n.Chat.level(level))"
	}
}

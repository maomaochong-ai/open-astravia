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

	private var id: String { model.resolve(sessionId) }
	/// The first prompt of a new session is still on its way to the desktop.
	private var starting: Bool { model.isStarting(sessionId) }
	/// Per-session observable box so streaming in another session never invalidates this view.
	private var box: TranscriptBox { model.transcriptBox(id) }
	/// New Session from here starts in this chat's project, or in its workspace's conversations.
	private var newSessionTarget: SessionTarget {
		guard let session = model.session(id) else { return .mainConversation }
		if session.projectCwd != model.conversationCwd { return .project(session.projectCwd) }
		return .conversation(spaceId: session.spaceId)
	}

	var body: some View {
		let transcript = box.state
		let active = transcript.sessionState.status.isActive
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
					justStarted: starting,
					live: active,
					hasSwarm: model.swarms[id] != nil,
					openSwarm: { panel = .swarm },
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
			}
			.frame(maxWidth: CGFloat(AdaptiveLayout.contentMaxWidth))
			.frame(maxWidth: .infinity)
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
				ModelMenu(sessionId: id, busy: active || starting, pageWidth: effectivePageWidth, hasDrawerButton: true)
			}
			.sharedBackgroundVisibility(.hidden)
			ToolbarItemGroup(placement: .topBarTrailing) {
				Button { router.startNewSession(in: newSessionTarget) } label: {
					Image(systemName: "square.and.pencil")
				}
				.accessibilityLabel(L10n.NewSession.title)
				.accessibilityIdentifier("chat.newSession")
				Menu {
					// The desktop's activity panel tabs, one entry each as the phone gains them.
					Section(L10n.Files.panels) {
						ForEach(model.panels(for: id)) { item in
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
			.presentationSizing(.page)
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
	/// Opened by sending a new session's first message.
	let justStarted: Bool
	/// A reply is being written.
	let live: Bool
	/// The session has a swarm, whose card closes the chat.
	let hasSwarm: Bool
	let openSwarm: () -> Void
	@Binding var scrollToBottomPending: Bool
	@Binding var openedTurns: Set<String>
	let fetchOlder: () async -> OlderPage?
	let insertOlder: (OlderPage, String?) -> String?

	/// Names the row at the top, for older history. Never set to an edge: SwiftUI then scrolls past
	/// the end of a short chat, or of any chat when the bar below it grows, until it is touched.
	@State private var scrollPosition = ScrollPosition(idType: String.self)
	/// Keeps the chat at its end.
	@State private var follower = ChatFollower()
	/// Visible height of the scroll viewport (excluding bars). The chat is at least this tall, so
	/// the bottom scroll position stays in range; out-of-range offsets bounce endlessly.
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
	/// The last row of the history the chat opened with; empty when it opened with none. Rows after
	/// it are laid out for real, outside the lazy stack. The stack guesses the height of rows it has
	/// not shown from those it has, and one tall reply being written throws the guess, and so the
	/// end of the chat, off by many screens. In the stack plain fillers of a usual row's height
	/// take up the same room.
	@State private var historyEnd: String?
	/// The height of the recent rows with the room kept below them.
	@State private var recentHeight: CGFloat = 0
	/// The usual height of a history row, from when the chat was opened.
	@State private var fillerHeight: CGFloat = 60
	/// Where the message last sent from here starts among the recent rows. The chat keeps a screen's room
	/// from there on, so the message rises to the top and its reply fills the room below it.
	@State private var sentTop: CGFloat?
	/// How far below its place a new session's first message still is as it rises from the composer.
	@State private var entrance: CGFloat = 0
	@State private var entered = false
	@Environment(\.accessibilityReduceMotion) private var reduceMotion

	/// The blank space above and below the rows.
	private static let topPadding: CGFloat = 8
	private static let bottomPadding: CGFloat = 16
	private static let stackSpace = "chat.stack"
	private static let recentSpace = "chat.recent"

	/// The height the rows have on screen.
	private var viewport: CGFloat { visibleHeight - Self.bottomPadding }

	var body: some View {
		let lastSent = ChatScroll.lastUserRow(in: rows)
		let prefetch = ChatPagination.prefetchRowId(in: rows, hasOlder: hasOlder, depth: 10)
		let recent = ChatScroll.recentStart(in: rows, historyEnd: historyEnd, live: live)
		// The swarm's card always goes with the recent rows, so it stays in one place as the chat goes on.
		let hasTail = recent < rows.count || hasSwarm
		ScrollView {
			LazyVStack(alignment: .leading, spacing: 0) {
				if hasOlder {
					OlderHistoryRow(failed: olderFailed) { loadOlder() }
						.padding(.horizontal, horizontalInset)
						.task(id: "\(oldestItemId) \(userScrolled) \(olderFailed)") { if userScrolled, !olderFailed { loadOlder() } }
				}
				ForEach(rows[..<recent]) { placedRow($0, lastSent: lastSent, prefetch: prefetch) }
				// Stands in for the recent rows, which are drawn over it.
				if hasTail {
					ForEach(Array(ChatScroll.fillers(height: recentHeight, rowHeight: fillerHeight).enumerated()), id: \.offset) { index, height in
						Color.clear
							.frame(height: height)
							.anchorPreference(key: FillerAnchor.self, value: .top) { FillerAnchor.Filler(above: height * CGFloat(index), top: $0) }
					}
				}
			}
			.scrollTargetLayout()
			.onGeometryChange(for: CGFloat.self, of: \.size.height) { follower.rowsHeight = $0 }
			.overlayPreferenceValue(FillerAnchor.self) { filler in
				if hasTail {
					GeometryReader { stack in
						VStack(alignment: .leading, spacing: 0) {
							VStack(alignment: .leading, spacing: 0) {
								ForEach(rows[recent...]) { placedRow($0, lastSent: lastSent, prefetch: prefetch) }
							}
							// Without the card: the next message lands above it.
							.onGeometryChange(for: CGFloat.self, of: \.size.height) { follower.recentHeight = $0 }
							if hasSwarm {
								SwarmCard(sessionId: sessionId, openPanel: openSwarm)
									.padding(.horizontal, horizontalInset)
							}
						}
						.coordinateSpace(.named(Self.recentSpace))
						.frame(minHeight: sentTop.map { CGFloat(ChatScroll.minHeight(viewport: viewport, sentTop: $0)) }, alignment: .top)
						.fixedSize(horizontal: false, vertical: true)
						.onGeometryChange(for: CGRect.self, of: { $0.frame(in: .named(Self.stackSpace)) }) { frame in
							if abs(frame.height - recentHeight) > 0.1 { recentHeight = frame.height }
							follower.recentChanged(frame, bottomPadding: Self.bottomPadding)
						}
						// Measured from a filler on screen; fillers further on are guesses as well.
						.offset(y: filler.map { stack[$0.top].y - $0.above } ?? stack.size.height - recentHeight)
						// With no filler on screen its place is a guess, which could be over the history.
						.opacity(filler == nil ? 0 : 1)
					}
				}
			}
			.coordinateSpace(.named(Self.stackSpace))
			.frame(minHeight: max(0, viewport), alignment: .top)
			.padding(.bottom, Self.bottomPadding)
			.environment(\.scrollActivity, scrollActivity)
			// Tapping the conversation puts the keyboard away; buttons inside keep their own taps.
			.contentShape(Rectangle())
			.onTapGesture { dismissKeyboard() }
			.background { ScrollViewFinder { follower.attach($0) } }
		}
		// A chat opened from the list lays out from its newest blocks upward, without
		// materializing earlier pages.
		.defaultScrollAnchor(justStarted ? .top : .bottom, for: .initialOffset)
		.scrollPosition($scrollPosition, anchor: .top)
		// A margin rather than padding: SwiftUI rests rows on the margin's edge, and would nudge a
		// chat with padding by its height on every change.
		.contentMargins(.top, Self.topPadding, for: .scrollContent)
		.onScrollGeometryChange(for: ScrollMetrics.self, of: { g in
			ScrollMetrics(
				offsetY: g.contentOffset.y,
				contentHeight: g.contentSize.height,
				visibleHeight: g.containerSize.height,
				farFromEnd: ChatViewport.farFromEnd(g)
			)
		}) { _, metrics in
			if abs(metrics.visibleHeight - visibleHeight) > 0.5 { visibleHeight = metrics.visibleHeight }
			enter()
			follower.contentChanged()
			// A flag, not the distance, so scrolling only touches view state when the threshold flips.
			if metrics.farFromEnd != farFromEnd { farFromEnd = metrics.farFromEnd }
		}
		.onScrollPhaseChange { _, phase in
			let activeScroll = phase.isScrolling
			if scrollActivity.scrolling != activeScroll {
				scrollActivity.scrolling = activeScroll
			}
			if phase == .interacting {
				follower.release()
				if !userScrolled { userScrolled = true }
			} else if phase == .idle {
				follower.resumeIfAtEnd()
			}
			if !activeScroll, let page = heldPage {
				heldPage = nil
				applyOlder(page)
			}
		}
		.scrollDismissesKeyboard(.interactively)
		// Drawn lower but laid out in place: SwiftUI scrolls to hold rows that move inside the
		// chat where they were, and a chat laid out lower would lose its safe areas on the way.
		.modifier(SlideEffect(y: entrance).ignoredByLayout())
		.opacity(justStarted && !entered ? 0 : 1)
		.task(id: "\(oldestItemId) \(needsBackfill) \(olderFailed)") { if needsBackfill, !olderFailed { loadOlder() } }
		// Floats just above the composer, which the safe area already keeps clear.
		.overlay(alignment: .bottom) {
			ZStack {
				if farFromEnd {
					Button {
						follower.follow()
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
			// Here rather than around the change, which would animate the rows laid out with it.
			.animation(.snappy, value: farFromEnd)
		}
		// When live history replaces a cached snapshot before the user has scrolled away,
		// keep the viewport anchored to the bottom instead of stranding it on stale offsets.
		.onChange(of: historyGeneration, initial: true) { _, _ in
			markHistoryEnd()
			guard !userScrolled else { return }
			follower.follow(animated: false)
		}
		// A chat opened on its first live exchange has no history end yet; once the turn ends,
		// that exchange can go into the lazy stack instead of staying in the overlay.
		.onChange(of: live) { _, _ in markHistoryEnd() }
		// A refetched history takes in the recent rows.
		.onChange(of: recent == rows.count) { _, none in
			if none { sentTop = nil }
		}
		.onChange(of: hasTail) { _, hasTail in
			guard !hasTail else { return }
			recentHeight = 0
			follower.clearRecent()
		}
		// Let go of the end until the new row lands, so the chat does not jump to it.
		.onChange(of: scrollToBottomPending) { _, pending in
			// Back to following when the send failed.
			if pending { follower.hold() } else { follower.resumeIfAtEnd() }
		}
		.onChange(of: lastSent) { _, _ in
			// The desktop's copy of a sent message, or one sent from the desktop, takes over its place.
			guard scrollToBottomPending || (sentTop != nil && follower.following) else { return }
			scrollToBottomPending = false
			raiseSent()
		}
	}

	/// Fixes where the history ends, so rows never move from one side to the other as the chat goes on.
	private func markHistoryEnd() {
		guard let fixed = ChatScroll.settledHistoryEnd(in: rows, previous: historyEnd, live: live), fixed != historyEnd else { return }
		historyEnd = fixed
		guard !fixed.isEmpty, follower.rowsHeight > 0 else { return }
		fillerHeight = min(200, max(30, follower.rowsHeight / CGFloat(max(1, rows.count))))
	}

	/// Brings the message just sent up to the top.
	private func raiseSent() {
		userScrolled = false
		if recentHeight == 0, follower.rowsHeight > 0 { fillerHeight = min(200, max(30, follower.rowsHeight / CGFloat(max(1, rows.count)))) }
		// It lands where the recent rows ended until now; the probe corrects that once it is laid out.
		sentTop = follower.recentHeight
		follower.follow(animated: !reduceMotion)
	}

	/// Lets a new session's first message rise from the composer, once the chat's height is known.
	private func enter() {
		guard !entered, visibleHeight > 0 else { return }
		entered = true
		guard justStarted, !reduceMotion else { return }
		entrance = max(0, visibleHeight - follower.rowsHeight - Self.bottomPadding)
		Task { withAnimation(.smooth(duration: 0.5)) { entrance = 0 } }
	}

	private var sentRowProbe: some View {
		let viewport = viewport
		return Color.clear.onGeometryChange(for: CGFloat.self, of: { geometry in
			let frame = geometry.frame(in: .named(Self.recentSpace))
			return ChatScroll.sentTop(minY: frame.minY, maxY: frame.maxY, viewport: viewport)
		}) { top in
			if let sentTop, abs(top - sentTop) > 0.5 { self.sentTop = top }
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
			follower.follow(animated: false)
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

	private func placedRow(_ row: ChatDisplayRow, lastSent: String?, prefetch: String?) -> some View {
		chatRow(row)
			.padding(.horizontal, horizontalInset)
			.background {
				if row.id == lastSent, sentTop != nil { sentRowProbe }
			}
			.onAppear {
				if row.id == prefetch, userScrolled { loadOlder() }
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

/// Where one of the fillers on screen is, and how much of the recent rows' height is above it.
private struct FillerAnchor: PreferenceKey {
	struct Filler {
		let above: CGFloat
		let top: Anchor<CGPoint>
	}

	static var defaultValue: Filler? { nil }
	static func reduce(value: inout Filler?, nextValue: () -> Filler?) { value = value ?? nextValue() }
}

/// Draws a view lower without moving it.
private struct SlideEffect: GeometryEffect {
	var y: CGFloat
	var animatableData: CGFloat {
		get { y }
		set { y = newValue }
	}

	func effectValue(size: CGSize) -> ProjectionTransform {
		ProjectionTransform(CGAffineTransform(translationX: 0, y: y))
	}
}

/// Geometry values the chat updates from a single observer: viewport height for sizing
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
	var hasDrawerButton: Bool
	@Environment(AppModel.self) private var model
	@State private var picking = false

	var body: some View {
		let state = model.transcriptBox(sessionId).state.sessionState
		let options = model.models[sessionId] ?? []
		let current = options.first { $0.key == state.modelKey }
		Button { picking = true } label: {
			ModelTitle(title: title, detail: detail(state: state, current: current), online: model.online, picks: !options.isEmpty)
			// A toolbar item only gets its ideal width; cap at 420pt so sidebar expand keeps this width constant.
			.frame(width: CGFloat(AdaptiveLayout.toolbarTitleWidth(pageWidth: pageWidth, hasDrawerButton: hasDrawerButton, trailingSlots: 2)), alignment: .leading)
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

/// In place of a chat whose worktree was deleted on the desktop: the desktop can no longer
/// open it, so the page says why and offers to delete it. Once it is gone the root moves on.
struct RemovedWorktreeView: View {
	let sessionId: String
	@Environment(AppModel.self) private var model
	@State private var deleting = false

	var body: some View {
		ContentUnavailableView {
			Label(L10n.Session.worktreeRemoved, systemImage: "arrow.triangle.branch")
		} description: {
			Text(L10n.Session.worktreeRemovedMessage)
		} actions: {
			Button(L10n.Session.delete, role: .destructive) {
				deleting = true
				Task {
					await model.deleteSession(sessionId)
					deleting = false
				}
			}
			.buttonStyle(.glass)
			.disabled(deleting || !model.online)
			.accessibilityIdentifier("chat.deleteRemovedWorktree")
		}
		.background(Theme.page)
		.navigationTitle(model.session(sessionId)?.title ?? "")
		.navigationBarTitleDisplayMode(.inline)
		.toolbar {
			ToolbarItem(placement: .topBarLeading) { DrawerButton() }
		}
	}
}

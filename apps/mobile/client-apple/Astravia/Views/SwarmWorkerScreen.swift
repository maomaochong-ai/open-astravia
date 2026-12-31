import SwiftUI
import AstraviaKit

/// One worker: what it is here for, how far it is, and the way to its own conversation.
struct SwarmWorkerScreen: View {
	let panel: SwarmPanelModel
	let name: String
	@State private var brief: String?

	var body: some View {
		ScrollView {
			if let member = panel.shown?.member(name) {
				let detail = member.detail ?? SwarmMemberDetail(hasRecord: false)
				VStack(alignment: .leading, spacing: 28) {
					TimelineView(.periodic(from: .now, by: 30)) { context in
						SwarmMemberRow(member: member, now: context.date.timeIntervalSince1970 * 1000)
					}
					let facts = [detail.kind.label, detail.unlandedFiles > 0 ? L10n.Swarm.unlanded(detail.unlandedFiles) : nil].compactMap(\.self)
					if !facts.isEmpty {
						Text(facts.joined(separator: " · ")).font(.footnote).foregroundStyle(Theme.dim)
					}
					if detail.hasRecord {
						NavigationLink(value: SwarmRoute.record(name)) {
							HStack {
								Text(L10n.Swarm.openRecord).font(.subheadline.weight(.medium))
								Spacer()
								Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(Theme.faint)
							}
							.foregroundStyle(Theme.ink)
							.contentShape(Rectangle())
						}
						.buttonStyle(.plain)
						.accessibilityIdentifier("swarm.record")
					} else {
						Text(L10n.Swarm.notStarted).font(.subheadline).foregroundStyle(Theme.dim)
					}
					if !detail.todos.isEmpty {
						SwarmSection(title: L10n.Swarm.todos) {
							ForEach(Array(detail.todos.enumerated()), id: \.offset) { _, todo in
								HStack(alignment: .firstTextBaseline, spacing: 10) {
									SwarmStatusMark(status: todo.status)
									Text(todo.content)
										.font(.subheadline)
										.foregroundStyle(todo.status == .done || todo.status == .cancelled ? Theme.dim : Theme.ink)
								}
								.accessibilityElement(children: .combine)
							}
						}
					}
					if let paths = detail.sharedPaths, !paths.isEmpty {
						SwarmSection(title: L10n.Swarm.ownedPaths) {
							ForEach(paths, id: \.self) { Text($0).font(.mono(12)).foregroundStyle(Theme.ink2) }
						}
					}
					if let brief {
						SwarmSection(title: L10n.Swarm.brief) { SwarmFoldedText(text: brief, lines: 10) }
					}
				}
				.padding(.horizontal, 20)
				.padding(.top, 8)
				.padding(.bottom, 32)
			}
		}
		.background(Theme.page)
		.navigationTitle("@\(name)")
		.navigationBarTitleDisplayMode(.inline)
		.task { brief = await panel.brief(name) }
	}
}

/// A worker's own conversation, read-only, from its newest step up.
struct SwarmRecordScreen: View {
	let panel: SwarmPanelModel
	let name: String

	@State private var record: SwarmRecordModel?
	@State private var openedTurns: Set<String> = []
	@State private var position = ScrollPosition(idType: String.self)
	@State private var atEnd = true

	var body: some View {
		Group {
			if let record, record.loaded {
				if record.items.isEmpty {
					ContentUnavailableView(L10n.Swarm.recordEmpty, systemImage: "text.alignleft")
				} else {
					transcript(record)
				}
			} else if record?.failed == true {
				SwarmLoadFailure { Task { await record?.refresh() } }
			} else {
				ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
			}
		}
		.background(Theme.page)
		.navigationTitle("@\(name)")
		.navigationBarTitleDisplayMode(.inline)
		.task(id: record?.live) {
			// Having a record changes the task's id, which starts it again to read.
			guard let record else {
				record = panel.record(name)
				return
			}
			await record.refresh()
			// The desktop pushes no worker's steps, so its record is read again while it is at work.
			while record.live, !Task.isCancelled {
				do { try await Task.sleep(for: .seconds(5)) } catch { return }
				await record.refresh()
			}
		}
	}

	private func transcript(_ record: SwarmRecordModel) -> some View {
		let rows = ChatDisplayRows.build(record.items, waiting: record.live, viewTools: [], hideLeadingTimestamp: record.hasOlder, opened: openedTurns).rows
		return ScrollView {
			LazyVStack(alignment: .leading, spacing: 0) {
				if record.hasOlder {
					Button(L10n.Swarm.loadOlder) { Task { await record.loadOlder() } }
						.font(.footnote)
						.foregroundStyle(Theme.dim)
						.buttonStyle(.plain)
						.frame(maxWidth: .infinity, minHeight: 44)
						.disabled(record.loadingOlder)
				}
				ForEach(rows) { rowView($0) }
			}
			.scrollTargetLayout()
			.padding(.horizontal, 20)
			.padding(.vertical, 12)
		}
		.defaultScrollAnchor(.bottom, for: .initialOffset)
		.scrollPosition($position)
		.onScrollGeometryChange(for: Bool.self, of: { $0.visibleRect.maxY >= $0.contentSize.height - 60 }) { _, end in atEnd = end }
		.onChange(of: record.items.last) {
			if atEnd { withAnimation(.snappy) { position.scrollTo(edge: .bottom) } }
		}
	}

	@ViewBuilder
	private func rowView(_ row: ChatDisplayRow) -> some View {
		switch row {
		case let .timestamp(at):
			MarkerRow(text: TimeFormat.clock(at))
		case let .user(_, text, _):
			// What the worker was told, mostly by the queen: not the user's words, so not their bubble.
			SwarmFoldedText(text: text, lines: 8)
				.padding(12)
				.frame(maxWidth: .infinity, alignment: .leading)
				.background(Theme.card2, in: .rect)
				.padding(.bottom, 16)
		case let .marker(_, text):
			MarkerRow(text: text.isEmpty ? L10n.Chat.compacted : text)
		case let .head(_, startedAt, streaming, _, ends):
			HStack(spacing: 8) {
				if let member = panel.shown?.member(name) {
					PixelBeeView(state: .working, dispatchIndex: member.colorIndex, size: 22)
				}
				Text("@\(name)").font(.subheadline.weight(.semibold))
				if let startedAt { Text(TimeFormat.relative(startedAt)).font(.caption).foregroundStyle(.secondary) }
				if streaming { Text(L10n.Swarm.working).font(.caption).foregroundStyle(.secondary) }
			}
			.padding(.bottom, ends ? 20 : 10)
		case let .fold(id, open):
			TurnFoldBar(open: open) { openedTurns.formSymmetricDifference([id]) }
				.padding(.bottom, 6)
		case let .work(_, steps, stage, live, ends, activity):
			WorkGroupView(steps: steps, stage: stage, live: live, activity: activity)
				.padding(.bottom, ends ? 20 : 10)
				.frame(maxWidth: .infinity, alignment: .leading)
		case .pluginView:
			// Not asked for: `viewTools` is empty.
			EmptyView()
		case let .liveText(_, text, ends):
			MarkdownView(text: text)
				.padding(.bottom, ends ? 20 : 10)
				.frame(maxWidth: .infinity, alignment: .leading)
		case let .markdownBlock(_, block, bottomSpacing):
			MarkdownBlockView(block: block)
				.padding(.bottom, bottomSpacing)
				.frame(maxWidth: .infinity, alignment: .leading)
		case let .error(_, message, count, ends):
			TurnPieceView(segment: .error(id: row.id, message: message, count: count), live: false, activity: nil, sessionId: panel.sessionId)
				.padding(.bottom, ends ? 20 : 10)
		case let .foot(_, conclusion):
			TurnCopyButton(conclusion: conclusion)
				.padding(.leading, -7)
				.padding(.bottom, 20)
		}
	}
}

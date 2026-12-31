import SwiftUI
import AstraviaKit

/// The board, read-only: it opens at its newest post and stays there as others arrive, unless the
/// reader has scrolled up.
struct SwarmBoardList: View {
	let panel: SwarmPanelModel
	let swarm: SwarmView

	@State private var position = ScrollPosition(idType: Int.self)
	@State private var atEnd = true
	/// Posts arrived below while reading further up.
	@State private var unseen = false

	var body: some View {
		let board = panel.board
		if board.loaded, !board.posts.isEmpty {
			ScrollView {
				LazyVStack(alignment: .leading, spacing: 22) {
					if board.hasOlder {
						Button(L10n.Swarm.loadOlder) { Task { await panel.loadOlder() } }
							.font(.footnote)
							.foregroundStyle(Theme.dim)
							.buttonStyle(.plain)
							.frame(maxWidth: .infinity, minHeight: 32)
							.disabled(panel.loadingOlder)
					}
					ForEach(board.posts) { post in SwarmPostRow(post: post, swarm: swarm) }
				}
				.scrollTargetLayout()
				.padding(.horizontal, 20)
				.padding(.top, 8)
				.padding(.bottom, 32)
			}
			.defaultScrollAnchor(.bottom, for: .initialOffset)
			.defaultScrollAnchor(.top, for: .alignment)
			.scrollPosition($position)
			.onScrollGeometryChange(for: Bool.self, of: { $0.visibleRect.maxY >= $0.contentSize.height - 60 }) { _, end in
				atEnd = end
				if end { unseen = false }
			}
			.onChange(of: board.posts.last?.seq) {
				if atEnd { toEnd() } else { unseen = true }
			}
			.overlay(alignment: .bottom) {
				if unseen {
					Button(L10n.Swarm.newPosts, systemImage: "arrow.down", action: toEnd)
						.font(.footnote.weight(.medium))
						.buttonStyle(.glass)
						.padding(.bottom, 16)
				}
			}
		} else if panel.loadFailed {
			SwarmLoadFailure { Task { await panel.retry() } }
		} else if board.loaded {
			ContentUnavailableView(L10n.Swarm.noPosts, systemImage: "text.bubble")
		} else {
			ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
		}
	}

	private func toEnd() {
		withAnimation(.snappy) { position.scrollTo(edge: .bottom) }
	}
}

private struct SwarmPostRow: View {
	let post: SwarmPost
	let swarm: SwarmView
	@State private var open = false

	var body: some View {
		switch post.body {
		case let .event(event, worker):
			linked {
				HStack(alignment: .firstTextBaseline, spacing: 8) {
					Rectangle().fill(color(worker)).frame(width: 7, height: 7)
					Text(SwarmPost.text(event, worker: worker))
						.multilineTextAlignment(.leading)
						.frame(maxWidth: .infinity, alignment: .leading)
					Text(TimeFormat.relative(post.at)).foregroundStyle(Theme.faint)
				}
				.font(.footnote)
				.foregroundStyle(Theme.dim)
			}
		case let .message(from, to, intent, text):
			VStack(alignment: .leading, spacing: 8) {
				linked {
					HStack(alignment: .center, spacing: 8) {
						bee(from)
						VStack(alignment: .leading, spacing: 1) {
							Text("\(Text(SwarmView.displayName(from)).fontWeight(.medium).foregroundStyle(Theme.ink)) → \(to.map(SwarmView.displayName).joined(separator: ", "))")
								.font(.subheadline)
								.lineLimit(1)
							Text("\(intent.label) · #\(post.seq) · \(TimeFormat.relative(post.at))").font(.caption)
						}
						.foregroundStyle(Theme.dim)
						Spacer(minLength: 0)
					}
				}
				words(text)
			}
		}
	}

	/// The heading opens the record of the worker the post is about.
	@ViewBuilder
	private func linked(@ViewBuilder _ content: () -> some View) -> some View {
		if let name = post.recordWorker, swarm.member(name) != nil {
			NavigationLink(value: SwarmRoute.worker(name)) { content().contentShape(Rectangle()) }
				.buttonStyle(.plain)
		} else {
			content()
		}
	}

	@ViewBuilder
	private func words(_ text: String) -> some View {
		let long = text.count > 700 || text.count { $0 == "\n" } > 14
		MarkdownView(text: text)
			.frame(maxHeight: long && !open ? 220 : nil, alignment: .top)
			.clipped()
		if long {
			Button(open ? L10n.Swarm.showLess : L10n.Swarm.showMore) { open.toggle() }
				.font(.footnote.weight(.medium))
				.foregroundStyle(Theme.dim)
				.buttonStyle(.plain)
		}
	}

	@ViewBuilder
	private func bee(_ name: String) -> some View {
		if let member = swarm.member(name) {
			PixelBeeView(state: member.state == .retired ? .retired : .working, dispatchIndex: member.colorIndex, size: 24)
		} else if name == swarmQueenId {
			PixelBeeView(queen: .working, size: 24)
		}
	}

	private func color(_ name: String) -> Color {
		swarm.member(name).map { Color($0.color) } ?? Theme.faint
	}
}

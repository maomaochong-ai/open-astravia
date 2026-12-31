import SwiftUI
import AstraviaKit

/// The session's swarm at the end of the chat, scrolling with it (docs/swarm/ui.md「对话末尾的蜂群卡片」, phone version):
/// a row of bees and one summary line, a stop while it runs, and word of any decision that waits.
/// Tapping it opens the panel, or with a desktop that does not serve one the list of members. It stays
/// once the swarm has ended, for looking back.
struct SwarmCard: View {
	let sessionId: String
	let openPanel: () -> Void
	@Environment(AppModel.self) private var model
	@State private var showingMembers = false

	var body: some View {
		if let swarm = model.swarms[sessionId] {
			let row = swarm.cardRow
			HStack(alignment: .center, spacing: 12) {
				Button {
					if swarm.detail == nil { showingMembers = true } else { openPanel() }
				} label: {
					VStack(alignment: .leading, spacing: 6) {
						HStack(spacing: 2) {
							ForEach(row.bees) { member in
								PixelBeeView(state: member.state.bee, dispatchIndex: member.colorIndex, size: 28)
							}
							if row.more > 0 {
								Text(L10n.Swarm.more(row.more))
									.font(.footnote.weight(.medium))
									.foregroundStyle(Theme.dim)
									.padding(.leading, 4)
							}
						}
						Text(swarm.cardSummary)
							.font(.footnote)
							.foregroundStyle(Theme.ink2)
							.lineLimit(1)
						if let notice = swarm.notice {
							SwarmNotice(text: notice, onDesktop: swarm.detail == nil)
						}
					}
					.frame(maxWidth: .infinity, alignment: .leading)
					.contentShape(Rectangle())
				}
				.buttonStyle(.plain)
				.accessibilityElement(children: .ignore)
				.accessibilityLabel(L10n.Swarm.title)
				.accessibilityValue([swarm.cardSummary, swarm.notice].compactMap(\.self).joined(separator: ", "))
				.accessibilityHint(swarm.detail == nil ? L10n.Swarm.showMembers : L10n.Swarm.openPanel)
				.accessibilityIdentifier("chat.swarm")

				if swarm.canStop {
					Button { Task { await model.abort(sessionId) } } label: {
						Label(L10n.Chat.stop, systemImage: "stop.fill")
							.font(.footnote.weight(.semibold))
							.foregroundStyle(Theme.red)
							.padding(.vertical, 8)
					}
					.buttonStyle(.plain)
					.disabled(!model.online)
					.accessibilityIdentifier("chat.swarm.stop")
				}
			}
			.padding(.vertical, 8)
			.sheet(isPresented: $showingMembers) {
				SwarmMembersSheet(sessionId: sessionId)
					.presentationDetents([.medium, .large])
					.presentationDragIndicator(.visible)
			}
		}
	}
}

private struct SwarmNotice: View {
	let text: String
	/// It can only be decided on the computer.
	let onDesktop: Bool

	var body: some View {
		Label(text, systemImage: onDesktop ? "desktopcomputer" : "exclamationmark.square")
			.font(.footnote)
			.foregroundStyle(Theme.orange)
			.fixedSize(horizontal: false, vertical: true)
	}
}

/// Every member: bee, name, state and what it is about, todo progress and spend; retired ones last.
private struct SwarmMembersSheet: View {
	let sessionId: String
	@Environment(AppModel.self) private var model
	@Environment(\.dismiss) private var dismiss

	var body: some View {
		NavigationStack {
			Group {
				if let swarm = model.swarms[sessionId], swarm.isLive {
					let roster = swarm.roster
					// Waiting minutes move on while the list is open.
					TimelineView(.periodic(from: .now, by: 30)) { context in
						let now = context.date.timeIntervalSince1970 * 1000
						List {
							Section {
								VStack(alignment: .leading, spacing: 6) {
									Text(swarm.summary)
										.font(.subheadline)
										.foregroundStyle(Theme.ink2)
									if let notice = swarm.notice { SwarmNotice(text: notice, onDesktop: true) }
								}
								.listRowSeparator(.hidden)
							}
							Section {
								ForEach(roster.active) { member in
									SwarmMemberRow(member: member, now: now)
								}
							}
							if !roster.retired.isEmpty {
								Section(L10n.Swarm.retiredGroup(roster.retired.count)) {
									ForEach(roster.retired) { member in
										SwarmMemberRow(member: member, now: now)
									}
								}
							}
						}
						.listStyle(.plain)
					}
				} else {
					// The swarm ended while the list was open.
					Color.clear.onAppear { dismiss() }
				}
			}
			.navigationTitle(L10n.Swarm.title)
			.navigationBarTitleDisplayMode(.inline)
			.toolbar {
				ToolbarItem(placement: .confirmationAction) {
					Button(L10n.Common.done) { dismiss() }
				}
			}
		}
	}
}

struct SwarmMemberRow: View {
	let member: SwarmMember
	let now: Double

	var body: some View {
		let status = member.statusText(now: now)
		HStack(alignment: .top, spacing: 12) {
			PixelBeeView(state: member.state.bee, dispatchIndex: member.colorIndex, size: 28)
			VStack(alignment: .leading, spacing: 4) {
				HStack(alignment: .firstTextBaseline) {
					Text("@\(member.name)")
						.font(.body.weight(.medium))
						.foregroundStyle(Theme.ink)
						.lineLimit(1)
					Spacer(minLength: 8)
					Text(SwarmCost.format(member.costTotal))
						.font(.mono(12))
						.foregroundStyle(Theme.dim)
				}
				HStack(spacing: 6) {
					Text(status.state).foregroundStyle(Theme.ink2)
					if let detail = status.detail {
						Text(detail).foregroundStyle(Theme.dim).lineLimit(1)
					}
				}
				.font(.subheadline)
				if let title = member.detail?.title {
					Text(title).font(.footnote).foregroundStyle(Theme.dim).lineLimit(2).multilineTextAlignment(.leading)
				}
				if let todo = member.todo {
					HStack(spacing: 8) {
						TodoBar(fraction: todo.fraction, color: member.color)
						Text("\(todo.done)/\(todo.total)")
							.font(.mono(11))
							.foregroundStyle(Theme.dim)
					}
				}
			}
		}
		.padding(.vertical, 6)
		.listRowSeparator(.hidden)
		.accessibilityElement(children: .combine)
	}
}

/// A thin flat bar in the member's colour.
private struct TodoBar: View {
	let fraction: Double
	let color: PixelColor

	var body: some View {
		Rectangle()
			.fill(Theme.card2)
			.frame(height: 3)
			.overlay(alignment: .leading) {
				Rectangle()
					.fill(Color(color))
					.scaleEffect(x: fraction, y: 1, anchor: .leading)
			}
			.frame(maxWidth: 160)
	}
}

/// A still bee drawn from the pixel data the desktop and Android share. Decorative: the
/// text beside it always carries the state.
struct PixelBeeView: View {
	let state: SwarmBeeState
	/// Nil for the queen.
	let dispatchIndex: Int?
	let size: CGFloat
	@Environment(\.colorScheme) private var colorScheme

	init(state: SwarmBeeState, dispatchIndex: Int, size: CGFloat = 28) {
		self.state = state
		self.dispatchIndex = dispatchIndex
		self.size = size
	}

	init(queen state: SwarmBeeState, size: CGFloat) {
		self.state = state
		dispatchIndex = nil
		self.size = size
	}

	var body: some View {
		let unit = size / CGFloat(PixelBee.viewBox)
		let drawing = dispatchIndex.map { PixelBee.drawing(state, dispatchIndex: $0) } ?? PixelBee.queenDrawing(state)
		let renderer = PixelBeeRenderer(
			geometry: dispatchIndex == nil ? PixelBee.queen : PixelBee.worker,
			drawing: drawing,
			glyph: drawing.badge.map { PixelBee.glyph($0.glyph) } ?? [],
			showsBadge: Double(size) >= PixelBee.badgeMinSize,
			rim: colorScheme == .dark ? Color.white.opacity(0.2) : nil,
			badgeBackdrop: Theme.page,
			badgeInk: drawing.badge.map { badge in
				switch badge.tone {
				case .foreground: Theme.ink
				case .destructive: Theme.red
				case .muted: Theme.dim
				}
			} ?? Theme.ink
		)
		// One unit more above and to the right: the badge sits a unit outside the bee's box.
		Canvas(renderer: renderer.render)
			.frame(width: size + unit, height: size + unit)
			.padding(.top, -unit)
			.padding(.trailing, -unit)
			.accessibilityHidden(true)
	}
}

/// Draws off the main thread when SwiftUI asks it to: everything it reads is a Sendable value.
private nonisolated struct PixelBeeRenderer: Sendable {
	let geometry: PixelBeeGeometry
	let drawing: PixelBeeDrawing
	let glyph: [PixelSpan]
	let showsBadge: Bool
	let rim: Color?
	let badgeBackdrop: Color
	let badgeInk: Color

	func render(_ context: inout GraphicsContext, size: CGSize) {
		// The canvas is the bee's box plus one unit above and to the right.
		let unit = size.width / CGFloat(PixelBee.viewBox + 1)
		let bee = Color(drawing.color)
		var beeContext = context
		beeContext.opacity = drawing.opacity
		let origin = CGPoint(x: unit, y: unit * 2)
		func fill(_ spans: [PixelSpan], _ shading: Color, in target: inout GraphicsContext) {
			var path = Path()
			for span in spans {
				path.addRect(CGRect(x: origin.x + CGFloat(span.x) * unit, y: origin.y + CGFloat(span.y) * unit, width: CGFloat(span.width) * unit, height: CGFloat(span.height) * unit))
			}
			target.fill(path, with: .color(shading))
		}
		if let rim { fill(drawing.wingRaised ? geometry.rimUp : geometry.rimDown, rim, in: &beeContext) }
		for group in (drawing.wingRaised ? geometry.wingUp : geometry.wingDown) + geometry.body {
			fill(group.spans, (group.fill.map(Color.init) ?? bee).opacity(group.opacity), in: &beeContext)
		}

		guard showsBadge, let badge = drawing.badge else { return }
		let side = unit * CGFloat(PixelBee.badgeUnits)
		let frame = CGRect(x: size.width - side, y: 0, width: side, height: side)
		if badge.backdrop { context.fill(Path(frame), with: .color(badgeBackdrop)) }
		let cell = side / CGFloat(PixelBee.badgeCells)
		var path = Path()
		for span in glyph {
			path.addRect(CGRect(x: frame.minX + CGFloat(span.x + 1) * cell, y: frame.minY + CGFloat(span.y + 1) * cell, width: cell, height: cell))
		}
		context.fill(path, with: .color(badgeInk))
	}
}

extension Color {
	nonisolated init(_ color: PixelColor) {
		self.init(.sRGB, red: color.red, green: color.green, blue: color.blue)
	}
}

import SwiftUI
import AstraviaKit

/// Who sits where: the queen in the middle, workers round her in the order they were sent out. A cell's
/// border tells its bee's state, a curve who is waiting to be answered. Still, like the bees.
struct SwarmHiveMap: View {
	let swarm: SwarmView
	let callouts: [SwarmCallout]
	let open: (String) -> Void

	@State private var width: CGFloat = 0
	@Environment(\.colorScheme) private var colorScheme

	private static let margin: CGFloat = 12

	var body: some View {
		let members = swarm.hive
		let lastIndex = members.compactMap(\.worker?.colorIndex).max()
		let radius = SwarmHive.radius(width: width, height: .infinity, lastIndex: lastIndex, margin: Self.margin, limit: 56)
		let rings = max(2, lastIndex.map { SwarmHive.ring(dispatchIndex: $0) } ?? 0)
		let height = (Double(3 * rings + 2) * SwarmHive.gap) * radius + 2 * Self.margin
		ScrollView {
			VStack(alignment: .leading, spacing: 16) {
				ZStack {
					Canvas(renderer: comb(members, radius: radius, rings: rings).render)
						.accessibilityHidden(true)
					ForEach(members) { member in
						let centre = SwarmHive.center(member.cell, radius: radius)
						bee(member, radius: radius)
							.offset(x: centre.x, y: centre.y)
					}
				}
				.frame(maxWidth: .infinity)
				.frame(height: height)
				if !callouts.isEmpty {
					VStack(alignment: .leading, spacing: 6) {
						ForEach(callouts, id: \.self) { callout in
							Text("\(SwarmView.displayName(callout.from)) → \(SwarmView.displayName(callout.to)) · \(callout.question ? L10n.Swarm.intentQuestion : L10n.Swarm.intentInform)")
								.lineLimit(1)
						}
					}
					.font(.footnote)
					.foregroundStyle(Theme.dim)
					.padding(.horizontal, 20)
				}
			}
			.padding(.bottom, 32)
		}
		.onGeometryChange(for: CGFloat.self, of: \.size.width) { width = $0 }
	}

	@ViewBuilder
	private func bee(_ member: SwarmHiveMember, radius: Double) -> some View {
		let size = min(34, radius * 0.8)
		let side = radius * 1.5
		if let worker = member.worker {
			Button { open(worker.name) } label: {
				face(PixelBeeView(state: member.bee, dispatchIndex: worker.colorIndex, size: size), name: worker.name, radius: radius)
					.frame(width: side, height: side)
					.contentShape(Rectangle())
			}
			.buttonStyle(.plain)
			.accessibilityElement(children: .ignore)
			.accessibilityAddTraits(.isButton)
			.accessibilityLabel("@\(worker.name)")
			.accessibilityValue(worker.statusText(now: Date().timeIntervalSince1970 * 1000).state)
		} else {
			face(PixelBeeView(queen: member.bee, size: size * 1.15), name: L10n.Swarm.queen, radius: radius)
				.frame(width: side, height: side)
				.accessibilityElement(children: .ignore)
				.accessibilityLabel(L10n.Swarm.queen)
				.accessibilityValue(swarm.queenStatus)
		}
	}

	private func face(_ bee: PixelBeeView, name: String, radius: Double) -> some View {
		VStack(spacing: 3) {
			bee
			// In a hive of many rings the cells are too small for names; tapping one tells.
			if radius >= 30 {
				Text(name)
					.font(.system(size: 10, weight: .medium))
					.foregroundStyle(Theme.ink2)
					.lineLimit(1)
			}
		}
	}

	private func comb(_ members: [SwarmHiveMember], radius: Double, rings: Int) -> HiveComb {
		let dark = colorScheme == .dark
		let wax = dark ? Color(.sRGB, red: 0xF5 / 255, green: 0xB8 / 255, blue: 0x2E / 255) : Color(.sRGB, red: 0xD9 / 255, green: 0x9A / 255, blue: 0x16 / 255)
		let taken = Dictionary(members.map { ($0.cell, $0) }, uniquingKeysWith: { first, _ in first })
		let places = [HexCell(q: 0, r: 0)] + (0 ..< 3 * rings * (rings + 1)).map { SwarmHive.cell(dispatchIndex: $0) }
		let cells = places.map { cell in
			let member = taken[cell]
			return HiveComb.Cell(place: cell, fill: wax.opacity(member == nil ? (dark ? 0.03 : 0.05) : (dark ? 0.09 : 0.13)), wall: wax.opacity(dark ? 0.24 : 0.34), border: member.flatMap(border))
		}
		let byName = Dictionary(members.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
		let curves = callouts.compactMap { callout -> HiveComb.Curve? in
			guard let from = byName[callout.from], let to = byName[callout.to] else { return nil }
			return HiveComb.Curve(from: from.cell, to: to.cell, color: from.worker.map { Color($0.color) } ?? Color(PixelBee.queenColor), dashed: !callout.question)
		}
		return HiveComb(radius: radius, cells: cells, curves: curves)
	}

	private func border(_ member: SwarmHiveMember) -> HiveComb.Border? {
		guard let worker = member.worker else { return nil }
		return switch member.bee {
		case .working: HiveComb.Border(color: Color(worker.color), dashed: false)
		case .waiting: HiveComb.Border(color: Color(worker.color), dashed: true)
		case .blocked: HiveComb.Border(color: Theme.red, dashed: false)
		case .queued: HiveComb.Border(color: Theme.faint, dashed: true)
		case .idle, .paused, .retired: nil
		}
	}
}

/// Draws off the main thread when SwiftUI asks it to: everything it reads is a Sendable value.
private nonisolated struct HiveComb: Sendable {
	struct Border: Sendable {
		let color: Color
		let dashed: Bool
	}

	struct Cell: Sendable {
		let place: HexCell
		let fill: Color
		let wall: Color
		let border: Border?
	}

	struct Curve: Sendable {
		let from: HexCell
		let to: HexCell
		let color: Color
		let dashed: Bool
	}

	let radius: Double
	let cells: [Cell]
	let curves: [Curve]

	func render(_ context: inout GraphicsContext, size: CGSize) {
		func point(_ cell: HexCell) -> CGPoint {
			let centre = SwarmHive.center(cell, radius: radius)
			return CGPoint(x: size.width / 2 + centre.x, y: size.height / 2 + centre.y)
		}
		func hexagon(_ centre: CGPoint, _ radius: Double) -> Path {
			var path = Path()
			for corner in 0 ..< 6 {
				let angle = Double(corner) * .pi / 3 - .pi / 2
				let at = CGPoint(x: centre.x + radius * cos(angle), y: centre.y + radius * sin(angle))
				if corner == 0 { path.move(to: at) } else { path.addLine(to: at) }
			}
			path.closeSubpath()
			return path
		}
		for cell in cells {
			let centre = point(cell.place)
			let path = hexagon(centre, radius)
			context.fill(path, with: .color(cell.fill))
			context.stroke(path, with: .color(cell.wall), lineWidth: 1.5)
			if let border = cell.border {
				context.stroke(hexagon(centre, radius - 3), with: .color(border.color), style: StrokeStyle(lineWidth: 2, dash: border.dashed ? [5, 4] : []))
			}
		}
		for curve in curves {
			// Whoever is called gets a second ring; between neighbours that says it all.
			context.stroke(hexagon(point(curve.to), radius - 7), with: .color(curve.color), lineWidth: 1.5)
			guard !curve.from.isNextTo(curve.to) else { continue }
			let a = point(curve.from), b = point(curve.to)
			let dx = b.x - a.x, dy = b.y - a.y
			let length = max(1, hypot(dx, dy))
			// From rim to rim, bowed so it passes beside the bees between.
			let inset = radius * 0.8 / length
			var path = Path()
			path.move(to: CGPoint(x: a.x + dx * inset, y: a.y + dy * inset))
			path.addQuadCurve(
				to: CGPoint(x: b.x - dx * inset, y: b.y - dy * inset),
				control: CGPoint(x: (a.x + b.x) / 2 - dy * 0.28, y: (a.y + b.y) / 2 + dx * 0.28)
			)
			context.stroke(path, with: .color(curve.color), style: StrokeStyle(lineWidth: 2, lineCap: .square, dash: curve.dashed ? [4, 5] : []))
		}
	}
}

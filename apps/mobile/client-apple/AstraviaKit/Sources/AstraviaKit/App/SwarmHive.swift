import Foundation

/// The hive map's geometry (port of `packages/theme-ui/src/swarm/hive-geometry.ts`). Nonisolated: shapes
/// and canvases read it on SwiftUI's render thread.
public nonisolated struct HexCell: Hashable, Sendable {
	/// Axial coordinates of a pointy-top grid; the queen sits at 0, 0.
	public var q: Int
	public var r: Int

	public init(q: Int, r: Int) {
		self.q = q
		self.r = r
	}

	public func isNextTo(_ other: HexCell) -> Bool {
		let dq = q - other.q, dr = r - other.r
		return (abs(dq) + abs(dr) + abs(dq + dr)) / 2 == 1
	}
}

public nonisolated enum SwarmHive {
	/// Cell centres sit this much further apart than the cell radius, leaving room for the comb's walls.
	public static let gap = 1.08

	/// Walking a ring clockwise from its upper-right corner.
	private static let steps = [(0, 1), (-1, 1), (-1, 0), (0, -1), (1, -1), (1, 0)]

	/// The first 6 workers fill ring 1, the next 12 ring 2, and so on.
	public static func ring(dispatchIndex: Int) -> Int {
		var ring = 1, before = 0
		while dispatchIndex >= before + 6 * ring {
			before += 6 * ring
			ring += 1
		}
		return ring
	}

	/// The cell a worker gets when it is sent out; it never moves, and nobody else gets it later.
	public static func cell(dispatchIndex: Int) -> HexCell {
		let index = max(0, dispatchIndex)
		let ring = ring(dispatchIndex: index)
		var left = index - 3 * ring * (ring - 1)
		var q = ring, r = -ring
		for (dq, dr) in steps {
			let walked = min(left, ring)
			q += dq * walked
			r += dr * walked
			left -= walked
			if left == 0 { break }
		}
		return HexCell(q: q, r: r)
	}

	/// Where a cell's centre is from the queen's, for cells of `radius`.
	public static func center(_ cell: HexCell, radius: Double) -> (x: Double, y: Double) {
		(radius * 3.0.squareRoot() * (Double(cell.q) + Double(cell.r) / 2) * gap, radius * 1.5 * Double(cell.r) * gap)
	}

	/// The largest cell radius, up to `limit`, that fits the rings in use. At least two rings, so the
	/// hive does not shrink while it fills up.
	public static func radius(width: Double, height: Double, lastIndex: Int?, margin: Double, limit: Double) -> Double {
		let rings = Double(max(2, lastIndex.map { ring(dispatchIndex: $0) } ?? 0))
		let across = (width - 2 * margin) / ((2 * rings + 1) * 3.0.squareRoot() * gap)
		let down = (height - 2 * margin) / ((3 * rings + 2) * gap)
		return max(8, min(limit, across, down))
	}
}

/// A cell of the hive with someone in it.
public struct SwarmHiveMember: Equatable, Identifiable, Sendable {
	public var id: String
	public var cell: HexCell
	public var bee: SwarmBeeState
	/// Nil for the queen.
	public var worker: SwarmMember?
}

extension SwarmView {
	/// The queen in the middle and the workers round her. A retired worker leaves its cell empty, except
	/// in a finished swarm, where it stays as a grey bee.
	public var hive: [SwarmHiveMember] {
		[SwarmHiveMember(id: swarmQueenId, cell: HexCell(q: 0, r: 0), bee: queenBee, worker: nil)]
			+ dispatched.filter { $0.state != .retired || phase == .ended }.map {
				SwarmHiveMember(id: $0.name, cell: SwarmHive.cell(dispatchIndex: $0.colorIndex), bee: $0.state.bee, worker: $0)
			}
	}
}

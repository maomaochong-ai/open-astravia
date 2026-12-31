import Foundation

// The drawing values are nonisolated: a SwiftUI renderer may read them off the main thread on a device.

/// One run of pixels on the 18×18 grid.
nonisolated public struct PixelSpan: Equatable, Hashable, Sendable {
	public var x: Int
	public var y: Int
	public var width: Int
	public var height: Int
}

/// An sRGB colour from the pixel data, 0…1 per channel.
nonisolated public struct PixelColor: Equatable, Sendable {
	public var red: Double
	public var green: Double
	public var blue: Double

	init(hex: String) {
		let value = UInt32(hex.dropFirst(), radix: 16) ?? 0
		red = Double((value >> 16) & 0xFF) / 255
		green = Double((value >> 8) & 0xFF) / 255
		blue = Double(value & 0xFF) / 255
	}
}

/// Spans painted with one fill; `fill == nil` is the bee's own colour.
nonisolated public struct PixelPaintGroup: Equatable, Sendable {
	public var fill: PixelColor?
	public var opacity: Double
	public var spans: [PixelSpan]
}

/// The worker bee, split the way docs/swarm/ui.md draws it: the raised wing (frame A),
/// the folded wing (frame B) and the body, plus the dark-mode rim around each frame.
nonisolated public struct PixelBeeGeometry: Equatable, Sendable {
	public var wingUp: [PixelPaintGroup]
	public var wingDown: [PixelPaintGroup]
	public var body: [PixelPaintGroup]
	public var rimUp: [PixelSpan]
	public var rimDown: [PixelSpan]
}

nonisolated public enum PixelBeeGlyph: String, Sendable, CaseIterable {
	case waitA, waitB, blocked, idle, paused
}

/// How a badge glyph is tinted; the view maps each to its theme colour.
nonisolated public enum PixelBeeGlyphTone: Equatable, Sendable {
	case foreground, destructive, muted
}

nonisolated public struct PixelBeeBadge: Equatable, Sendable {
	public var glyph: PixelBeeGlyph
	public var tone: PixelBeeGlyphTone
	/// A square in the surface colour behind the glyph, so it reads over the bee.
	public var backdrop: Bool
}

/// Everything a view needs to draw one worker bee in one state, still: the phone shows no motion.
nonisolated public struct PixelBeeDrawing: Equatable, Sendable {
	public var wingRaised: Bool
	public var color: PixelColor
	public var opacity: Double
	public var badge: PixelBeeBadge?
}

/// The swarm's pixel bees from the data shared with the desktop and Android (`PixelBeeSprites`).
public enum PixelBee {
	/// The bee's box spans the grid plus one unit of rim on each side.
	nonisolated public static let viewBox = 20
	/// Below this many points the badge is unreadable; the text beside the bee carries the state.
	public static let badgeMinSize: Double = 24
	/// The badge is 6 units square, one unit outside the top-right corner; its glyph grid is 7 cells.
	nonisolated public static let badgeUnits = 6
	nonisolated public static let badgeCells = 7

	public static var palette: [PixelColor] { data.colors.palette.map(PixelColor.init(hex:)) }
	public static var retiredColor: PixelColor { PixelColor(hex: data.colors.retired) }

	/// Workers take palette colours in dispatch order and keep them for the life of the swarm.
	public static func color(dispatchIndex: Int) -> PixelColor {
		let palette = data.colors.palette
		let index = ((dispatchIndex % palette.count) + palette.count) % palette.count
		return PixelColor(hex: palette[index])
	}

	public static let queen = geometry(data.sprites.queen, wingDown: data.wingDown.queen, region: data.wingRegion.queen)
	public static var queenColor: PixelColor { PixelColor(hex: data.colors.coordinator) }

	public static let worker = geometry(data.sprites.worker, wingDown: data.wingDown.worker, region: data.wingRegion.worker)

	/// docs/swarm/ui.md「状态」and「蜜蜂组件」without the motion: idle and paused fold the wing,
	/// queued and retired fade, retired turns grey, and the badge marks waiting, blocked, idle and paused.
	public static func drawing(_ state: SwarmBeeState, dispatchIndex: Int) -> PixelBeeDrawing {
		drawing(state, color: state == .retired ? retiredColor : color(dispatchIndex: dispatchIndex))
	}

	public static func queenDrawing(_ state: SwarmBeeState) -> PixelBeeDrawing { drawing(state, color: queenColor) }

	private static func drawing(_ state: SwarmBeeState, color: PixelColor) -> PixelBeeDrawing {
		let opacity = switch state {
		case .queued: 0.38
		case .retired: 0.55
		default: 1.0
		}
		let badge: PixelBeeBadge? = switch state {
		case .waiting: PixelBeeBadge(glyph: .waitA, tone: .foreground, backdrop: true)
		case .blocked: PixelBeeBadge(glyph: .blocked, tone: .destructive, backdrop: true)
		case .paused: PixelBeeBadge(glyph: .paused, tone: .muted, backdrop: true)
		case .idle: PixelBeeBadge(glyph: .idle, tone: .muted, backdrop: false)
		case .working, .queued, .retired: nil
		}
		return PixelBeeDrawing(wingRaised: state != .idle && state != .paused, color: color, opacity: opacity, badge: badge)
	}

	/// A glyph's lit pixels on its 5×5 grid.
	public static func glyph(_ glyph: PixelBeeGlyph) -> [PixelSpan] {
		(data.glyphs[glyph.rawValue] ?? []).enumerated().flatMap { y, row in
			row.enumerated().compactMap { x, cell in cell == "#" ? PixelSpan(x: x, y: y, width: 1, height: 1) : nil }
		}
	}

	// MARK: Data

	struct Sprite: Decodable {
		var layers: [String: [PixelSpan]]

		init(from decoder: Decoder) throws {
			let raw = try [String: [[Int]]](from: decoder)
			layers = raw.mapValues { $0.map { PixelSpan(x: $0[0], y: $0[1], width: $0[2], height: $0[3]) } }
		}
	}

	struct SpriteFile: Decodable {
		struct Colors: Decodable {
			var coordinator: String
			var retired: String
			var palette: [String]
		}

		struct Paint: Decodable {
			var layer: String
			var fill: String
			var opacity: Double
		}

		struct Region: Decodable {
			var minX: Int
			var maxY: Int
		}

		struct PerKind<T: Decodable>: Decodable {
			var worker: T
			var queen: T
		}

		var grid: Int
		var colors: Colors
		var paint: [Paint]
		var wingRegion: PerKind<Region>
		var sprites: PerKind<Sprite>
		var wingDown: PerKind<Sprite>
		var glyphs: [String: [String]]
	}

	static let data: SpriteFile = {
		do {
			return try JSONDecoder().decode(SpriteFile.self, from: Data(PixelBeeSprites.json.utf8))
		} catch {
			fatalError("the bundled pixel bee data does not decode: \(error)")
		}
	}()

	private static func groups(_ sprite: Sprite, where keep: (PixelSpan) -> Bool) -> [PixelPaintGroup] {
		data.paint.compactMap { paint in
			let spans = (sprite.layers[paint.layer] ?? []).filter(keep)
			guard !spans.isEmpty else { return nil }
			return PixelPaintGroup(fill: paint.fill == "body" ? nil : PixelColor(hex: paint.fill), opacity: paint.opacity, spans: spans)
		}
	}

	private static func geometry(_ sprite: Sprite, wingDown folded: Sprite, region: SpriteFile.Region) -> PixelBeeGeometry {
		let isWing = { (span: PixelSpan) in span.x >= region.minX && span.y <= region.maxY }
		let all = sprite.layers.values.flatMap(\.self)
		let body = all.filter { !isWing($0) }
		return PixelBeeGeometry(
			wingUp: groups(sprite, where: isWing),
			wingDown: groups(folded) { _ in true },
			body: groups(sprite) { !isWing($0) },
			rimUp: rim(body + all.filter(isWing)),
			rimDown: rim(body + folded.layers.values.flatMap(\.self))
		)
	}

	/// Every empty pixel that touches the bee, diagonals included.
	private static func rim(_ spans: [PixelSpan]) -> [PixelSpan] {
		var on = Set<Int>()
		let key = { (x: Int, y: Int) in (y + 2) * 64 + (x + 2) }
		for span in spans {
			for dx in 0..<span.width {
				for dy in 0..<span.height { on.insert(key(span.x + dx, span.y + dy)) }
			}
		}
		let grid = data.grid
		var out: [PixelSpan] = []
		for y in -1...grid {
			for x in -1...grid where !on.contains(key(x, y)) {
				let touches = (-1...1).contains { dx in (-1...1).contains { dy in on.contains(key(x + dx, y + dy)) } }
				if touches { out.append(PixelSpan(x: x, y: y, width: 1, height: 1)) }
			}
		}
		return out
	}
}

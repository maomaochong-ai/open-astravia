import SwiftUI
import AstraviaKit

/// What the activity says at a glance; the face, the colour and the words all follow it.
nonisolated enum ActivityMood: Hashable {
	case working, asking, finished, failed, stopped
	/// Not updated for too long to know.
	case stale

	init(_ digest: LiveDigest, stale: Bool) {
		if let headline = digest.headline {
			self = stale ? .stale : headline.waiting && headline.answering == nil ? .asking : .working
		} else {
			switch digest.ended?.outcome {
			case .failed: self = .failed
			case .stopped: self = .stopped
			case .finished, nil: self = .finished
			}
		}
	}

	/// The app's `Theme` colours, picked by scheme rather than by a dynamic `UIColor`.
	func tint(_ scheme: ColorScheme) -> Color {
		let dark = scheme == .dark
		return switch self {
		case .working: dark ? Color(hex: 0x5B9BFF) : Color(hex: 0x2563EB)
		case .asking: dark ? Color(hex: 0xFFB224) : Color(hex: 0xC96A04)
		case .finished: dark ? Color(hex: 0x34D06F) : Color(hex: 0x15924A)
		case .failed: dark ? Color(hex: 0xFF6B66) : Color(hex: 0xDC2626)
		case .stopped, .stale: dark ? Color(hex: 0x9AA0A6) : Color(hex: 0x6B7077)
		}
	}
}

extension Color {
	nonisolated init(hex: UInt32) {
		self.init(red: Double((hex >> 16) & 0xFF) / 255, green: Double((hex >> 8) & 0xFF) / 255, blue: Double(hex & 0xFF) / 255)
	}
}

/// Astravia's face, the app's `BotAvatar`, with an expression for each mood.
struct ActivityFace: View {
	let mood: ActivityMood
	let size: CGFloat
	@Environment(\.colorScheme) private var scheme

	var body: some View {
		FaceShape(mood: mood)
			.fill(mood.tint(scheme))
			.frame(width: size, height: size)
			.accessibilityHidden(true)
	}
}

/// A rounded square with the eyes cut out, so whatever is behind shows through them.
/// A shape and not a mask or a canvas: those closures would run on SwiftUI's render thread.
nonisolated private struct FaceShape: Shape {
	let mood: ActivityMood

	func path(in rect: CGRect) -> Path {
		let size = min(rect.width, rect.height)
		var path = Path(roundedRect: rect, cornerRadius: size * 0.3, style: .continuous)
		for side in [-1.0, 1.0] {
			path = path.subtracting(eye(side, size: size).offsetBy(dx: rect.midX, dy: rect.midY))
		}
		return path
	}

	/// One eye around the middle of the face; `side` is -1 for the left one.
	private func eye(_ side: CGFloat, size: CGFloat) -> Path {
		let x = side * size * 0.17
		func oval(_ width: CGFloat, _ height: CGFloat, dx: CGFloat = 0, dy: CGFloat = 0) -> Path {
			let box = CGRect(x: x + (dx - width / 2) * size, y: (dy - height / 2) * size, width: width * size, height: height * size)
			return Path(roundedRect: box, cornerRadius: min(box.width, box.height) / 2)
		}
		func line(_ points: [CGPoint]) -> Path {
			var stroke = Path()
			stroke.addLines(points.map { CGPoint(x: x + $0.x * size, y: $0.y * size) })
			return stroke.strokedPath(StrokeStyle(lineWidth: size * 0.085, lineCap: .round, lineJoin: .round))
		}
		return switch mood {
		// Looking down at the work.
		case .working: oval(0.15, 0.15, dx: 0.05, dy: 0.07)
		// Wide open, looking up at you.
		case .asking: oval(0.17, 0.25, dy: -0.04)
		case .finished: line([CGPoint(x: -0.08, y: 0.04), CGPoint(x: 0, y: -0.05), CGPoint(x: 0.08, y: 0.04)])
		case .failed: line([CGPoint(x: side * 0.07, y: -0.07), CGPoint(x: side * -0.06, y: 0), CGPoint(x: side * 0.07, y: 0.07)])
		case .stopped, .stale: oval(0.18, 0.06, dy: 0.03)
		}
	}
}

/// The pixel sky of the app's New Session page, thinning out from the top trailing corner.
struct PixelSky: View {
	let tint: Color

	var body: some View {
		ZStack {
			ForEach(0 ..< 3, id: \.self) { level in
				PixelShape(level: level).fill(tint.opacity([0.05, 0.1, 0.17][level]))
			}
		}
		.accessibilityHidden(true)
	}
}

nonisolated private struct PixelShape: Shape {
	let level: Int

	func path(in rect: CGRect) -> Path {
		let cell: CGFloat = 9
		var path = Path()
		for row in 0 ..< Int((rect.height / cell).rounded(.up)) {
			for column in 0 ..< Int((rect.width * 0.48 / cell).rounded(.up)) {
				// The same scatter every time, so an update does not make it flicker.
				var hash = UInt32(truncatingIfNeeded: row &* 374_761 &+ column &* 668_265 &+ 97) &* 2_654_435_761
				hash = (hash ^ (hash >> 15)) &* 2_246_822_519
				hash ^= hash >> 13
				let far = hypot(CGFloat(column) * cell / (rect.width * 0.48), CGFloat(row) * cell / (rect.height * 1.1))
				guard CGFloat(hash % 1000) / 1000 < 0.85 * (1 - far), Int(hash / 1000 % 3) == level else { continue }
				path.addRect(CGRect(x: rect.maxX - CGFloat(column + 1) * cell, y: rect.minY + CGFloat(row) * cell, width: cell - 1, height: cell - 1))
			}
		}
		return path
	}
}

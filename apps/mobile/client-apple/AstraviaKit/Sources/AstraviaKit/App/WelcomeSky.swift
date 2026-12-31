import Foundation

/// New Session's sky in astravia.dev's pixel-art style: a few flat colours taken from the
/// site's snowfield painting, day and night, shaded into each other by a 4×4 Bayer matrix and
/// thinning out into the page the same way at the bottom while its cells fade, so it never ends
/// on a line. One pixel per painted cell.
/// Android's `WelcomeSky` is the same drawing; change both together.
public enum WelcomeSky {
	/// Side of one painted cell on screen, in points: the site's 3px grain.
	public static let grain = 3

	/// The order in which a 4×4 block of cells fills in.
	private static let bayer = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5]

	/// Top of the sky to the horizon.
	private static let night: [UInt32] = [0x00091E, 0x000E29, 0x001338, 0x03204D, 0x0B2D63, 0x163F80]
	private static let day: [UInt32] = [0x92B5E7, 0xA2C0EA, 0xB4CDED, 0xC8D8EE, 0xDBDFE8, 0xEBE0D9]

	/// Premultiplied RGBA bytes, row by row from the top.
	/// `solid` is the share of the height left whole, give or take the drift, before the sky starts to go.
	public static func pixels(columns: Int, rows: Int, dark: Bool, solid: Double) -> [UInt8] {
		guard columns > 0, rows > 0 else { return [] }
		let palette = dark ? night : day
		var bytes = [UInt8](repeating: 0, count: columns * rows * 4)
		// Everything that depends only on the column is figured once, not once per painted cell.
		var xs = [Double](repeating: 0, count: columns)
		var drifts = [Double](repeating: 0, count: columns)
		for column in 0 ..< columns {
			let x = (Double(column) + 0.5) / Double(columns)
			xs[column] = x
			// The edge drifts up and down across the width; level rows would read as stripes.
			drifts[column] = 0.05 * sin(x * 7.5 + 0.6) + 0.03 * sin(x * 17 + 2)
		}
		for row in 0 ..< rows {
			let y = (Double(row) + 0.5) / Double(rows)
			for column in 0 ..< columns {
				let order = bayer[(row % 4) * 4 + column % 4]
				let x = xs[column]
				let drift = drifts[column]
				let gone = min(1, max(0, (y + drift * y - solid) / (0.96 - solid)))
				// Cells leave in the matrix's order, each over half of the way: on or off at once,
				// the first gaps and the last cells would both draw a line.
				let left = min(1, max(0, gone * 2 - (1 - (Double(order) + 0.5) / 16)))
				let alpha = 1 - left * left * (3 - 2 * left)
				guard alpha > 0 else { continue }
				// The horizon glows from the right, as over the site's hill.
				let glow = max(0, 1 - hypot((x - 1) / 0.75, (y - 0.7) / 0.5))
				let level = min(1, y + glow * 0.3) * Double(palette.count - 1)
				let step = Int(level)
				let next = level - Double(step) > (Double(order) + 0.5) / 16
				let color = palette[min(palette.count - 1, step + (next ? 1 : 0))]
				let at = (row * columns + column) * 4
				bytes[at] = channel(color >> 16, alpha)
				bytes[at + 1] = channel(color >> 8, alpha)
				bytes[at + 2] = channel(color, alpha)
				bytes[at + 3] = channel(0xFF, alpha)
			}
		}
		return bytes
	}

	private static func channel(_ value: UInt32, _ alpha: Double) -> UInt8 {
		UInt8((Double(value & 0xFF) * alpha).rounded())
	}
}

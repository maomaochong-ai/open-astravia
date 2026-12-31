import Testing
import AstraviaKit

@Suite struct WelcomeSkyTests {
	private let columns = 128
	private let rows = 160

	/// How much of each row shows, by its cells' opacity.
	private func coverage(_ pixels: [UInt8]) -> [Double] {
		(0 ..< rows).map { row in
			(0 ..< columns).reduce(0.0) { $0 + Double(pixels[(row * columns + $1) * 4 + 3]) } / Double(columns * 255)
		}
	}

	@Test(arguments: [true, false]) func staysWholeThenFadesIntoThePage(dark: Bool) {
		let pixels = WelcomeSky.pixels(columns: columns, rows: rows, dark: dark, solid: 0.5)
		#expect(pixels.count == columns * rows * 4)
		let rowsCovered = coverage(pixels)
		#expect(rowsCovered[..<(rows * 2 / 5)].allSatisfy { $0 == 1 })
		#expect(rowsCovered.last == 0)
		// Averaged over whole Bayer blocks, it only ever thins out.
		let blocks = stride(from: 0, to: rows, by: 4).map { rowsCovered[$0 ..< $0 + 4].reduce(0, +) }
		#expect(zip(blocks, blocks.dropFirst()).allSatisfy { $0 >= $1 })
		// A cell and the one below it in the matrix never differ much, so neither the first gaps
		// nor the last cells draw a line across the page.
		let steps = (0 ..< (rows - 4) * columns).map { abs(Int(pixels[$0 * 4 + 3]) - Int(pixels[($0 + 4 * columns) * 4 + 3])) }
		#expect((steps.max() ?? 255) < 80)
	}

	@Test func opensOnTheSitesSkyColours() {
		let night = WelcomeSky.pixels(columns: columns, rows: rows, dark: true, solid: 0.5)
		let day = WelcomeSky.pixels(columns: columns, rows: rows, dark: false, solid: 0.5)
		#expect(Array(night[..<4]) == [0x00, 0x09, 0x1E, 255])
		#expect(Array(day[..<4]) == [0x92, 0xB5, 0xE7, 255])
	}

	@Test func drawsNothingWithoutRoom() {
		#expect(WelcomeSky.pixels(columns: 0, rows: 10, dark: true, solid: 0.5).isEmpty)
	}
}

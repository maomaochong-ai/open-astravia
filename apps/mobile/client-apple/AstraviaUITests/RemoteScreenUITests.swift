import UIKit
import XCTest

final class RemoteScreenUITests: XCTestCase {
	override func setUp() { continueAfterFailure = false }

	@MainActor func testVideoUpdatesReceivesInputAndResumesAfterReopening() throws {
		guard let invite = ProcessInfo.processInfo.environment["ASTRAVIA_SCREEN_INVITE"] else {
			throw XCTSkip("Run scripts/screen-test.sh for the synthetic WebRTC host")
		}
		let app = XCUIApplication()
		app.launchArguments = ["-AstraviaEphemeralStorage", "-AstraviaRemoteControl", "-AstraviaPairURI", invite, "-AppleLanguages", "(zh-Hans)", "-AppleLocale", "zh_CN"]
		app.launch()
		openScreen(app)
		assertVideoChanges(app)
		assertNetworkStats(app)
		// The fixture turns green only when an input arrives over the real DataChannel.
		app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
		XCTAssertTrue(waitForColors(app, [.green]), "a tap must reach the host and change the transmitted video")
		attach(app, name: "remote-input-received")
		app.buttons["remote.close"].tap()
		XCTAssertTrue(app.buttons["home.remote"].waitForExistence(timeout: 5))
		app.buttons["home.remote"].tap()
		assertVideoChanges(app)
		assertNetworkStats(app)
		app.buttons["remote.close"].tap()
	}

	@MainActor private func openScreen(_ app: XCUIApplication) {
		XCTAssertTrue(app.buttons["drawer.open"].waitForExistence(timeout: 15))
		app.buttons["drawer.open"].tap()
		XCTAssertTrue(app.buttons["home.remote"].waitForExistence(timeout: 10))
		app.buttons["home.remote"].tap()
		XCTAssertTrue(app.buttons["remote.close"].waitForExistence(timeout: 10))
	}

	@MainActor private func assertVideoChanges(_ app: XCUIApplication) {
		XCTAssertTrue(waitForColors(app, [.red, .blue]), "video must display distinct frames, not a black or frozen surface")
		attach(app, name: "remote-video-updating")
	}

	@MainActor private func assertNetworkStats(_ app: XCUIApplication) {
		let label = app.staticTexts["remote.stats"]
		let predicate = NSPredicate { _, _ in
			guard label.exists else { return false }
			// The local fixture can select a physical, tunnel, or loopback interface.
			// It has no TURN server; loopback has no physical-LAN evidence.
			return ["局域网直连", "VPN 直连", "P2P 直连（网络待确认）"].contains { label.label.contains($0) }
				&& label.label.contains("延迟")
		}
		XCTAssertEqual(XCTWaiter.wait(for: [XCTNSPredicateExpectation(predicate: predicate, object: nil)], timeout: 10), .completed,
			"the real SDK statistics must reach the visible network label, including after reopening")
	}

	private enum Color: Hashable { case red, blue, green }

	@MainActor private func waitForColors(_ app: XCUIApplication, _ expected: Set<Color>) -> Bool {
		var observed = Set<Color>()
		let predicate = NSPredicate { [self] _, _ in
			if let color = centerColor(app.screenshot().image) { observed.insert(color) }
			return expected.isSubset(of: observed)
		}
		return XCTWaiter.wait(for: [XCTNSPredicateExpectation(predicate: predicate, object: nil)], timeout: 15) == .completed
	}

	/// Sample inside the letterboxed video, excluding the navigation bar, counters and controls.
	/// Two dominant colors prove visible, changing pixels; FPS alone also passes on the regression.
	private func centerColor(_ image: UIImage) -> Color? {
		guard let source = image.cgImage else { return nil }
		let area = CGRect(x: Double(source.width) * 0.3, y: Double(source.height) * 0.43,
			width: Double(source.width) * 0.4, height: Double(source.height) * 0.14)
		guard let cropped = source.cropping(to: area) else { return nil }
		var bytes = [UInt8](repeating: 0, count: 16 * 16 * 4)
		let drawn = bytes.withUnsafeMutableBytes { pixels -> Bool in
			guard let context = CGContext(data: pixels.baseAddress, width: 16, height: 16, bitsPerComponent: 8,
				bytesPerRow: 16 * 4, space: CGColorSpaceCreateDeviceRGB(),
				bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue | CGBitmapInfo.byteOrder32Big.rawValue) else { return false }
			context.draw(cropped, in: CGRect(x: 0, y: 0, width: 16, height: 16))
			return true
		}
		guard drawn else { return nil }
		var counts: [Color: Int] = [:]
		for offset in stride(from: 0, to: bytes.count, by: 4) {
			let r = bytes[offset], g = bytes[offset + 1], b = bytes[offset + 2]
			if r > 140 && g < 130 && b < 130 { counts[.red, default: 0] += 1 }
			if b > 140 && r < 110 && g < 180 { counts[.blue, default: 0] += 1 }
			if g > 130 && r < 110 && b < 130 { counts[.green, default: 0] += 1 }
		}
		return counts.first { $0.value > 140 }?.key
	}

	@MainActor private func attach(_ app: XCUIApplication, name: String) {
		let attachment = XCTAttachment(screenshot: app.screenshot())
		attachment.name = name
		attachment.lifetime = .keepAlways
		add(attachment)
	}
}

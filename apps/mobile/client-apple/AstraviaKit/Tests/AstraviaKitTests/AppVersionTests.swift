import Testing
@testable import AstraviaKit

@Suite("App version label")
struct AppVersionTests {
	@Test("shows the version with its build number")
	func versionAndBuild() {
		#expect(AppVersion.label(info: ["CFBundleShortVersionString": "1.0.0", "CFBundleVersion": "7"]) == "1.0.0 (7)")
	}

	@Test("leaves out whatever is missing")
	func missingParts() {
		#expect(AppVersion.label(info: ["CFBundleShortVersionString": "1.0.0"]) == "1.0.0")
		#expect(AppVersion.label(info: ["CFBundleVersion": "7"]) == "—")
		#expect(AppVersion.label(info: nil) == "—")
	}
}

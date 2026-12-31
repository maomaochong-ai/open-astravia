import Testing
import AstraviaKit

@Suite("AdaptiveLayout")
struct AdaptiveLayoutTests {
	@Test func keepsDrawerOnPhoneAndNarrowSplitView() {
		#expect(!AdaptiveLayout.showsSidebarBeside(windowWidth: 393, paired: true))
		#expect(!AdaptiveLayout.showsSidebarBeside(windowWidth: 680, paired: true))
		#expect(!AdaptiveLayout.showsSidebarBeside(windowWidth: 744, paired: true))
		#expect(!AdaptiveLayout.showsSidebarBeside(windowWidth: 839, paired: true))
	}

	@Test func pinsSidebarOnIpadWidthsOnlyWhenPaired() {
		#expect(AdaptiveLayout.showsSidebarBeside(windowWidth: 840, paired: true))
		#expect(AdaptiveLayout.showsSidebarBeside(windowWidth: 1032, paired: true))
		#expect(AdaptiveLayout.showsSidebarBeside(windowWidth: 1376, paired: true))
		#expect(!AdaptiveLayout.showsSidebarBeside(windowWidth: 1376, paired: false))
	}

	@Test func clampsSidebarWidthAcrossWindowSizes() {
		#expect(AdaptiveLayout.sidebarWidth(for: 840) == 320)
		#expect(AdaptiveLayout.sidebarWidth(for: 1032) == 320)
		#expect(AdaptiveLayout.sidebarWidth(for: 1194) == 358)
		#expect(AdaptiveLayout.sidebarWidth(for: 1376) == 380)
	}

	@Test func reservesToolbarSpaceWithAndWithoutDrawerButton() {
		#expect(AdaptiveLayout.toolbarTitleWidth(pageWidth: 400, hasDrawerButton: true, trailingSlots: 0) == 290)
		#expect(AdaptiveLayout.toolbarTitleWidth(pageWidth: 400, hasDrawerButton: true, trailingSlots: 2) == 164)
		#expect(AdaptiveLayout.toolbarTitleWidth(pageWidth: 680, hasDrawerButton: false, trailingSlots: 2) == 420)
		#expect(AdaptiveLayout.toolbarTitleWidth(pageWidth: 200, hasDrawerButton: true, trailingSlots: 2) == 80)
	}

	/// iOS folds the last button into a "…" menu at 212pt reserved, measured on a 402pt iPhone; 222pt is safe.
	@Test(arguments: [320.0, 375, 393, 402, 440])
	func leavesRoomForBothChatButtonsOnEveryPhoneWidth(pageWidth: Double) {
		let title = AdaptiveLayout.toolbarTitleWidth(pageWidth: pageWidth, hasDrawerButton: true, trailingSlots: 2)
		#expect(pageWidth - title >= 222)
	}
}

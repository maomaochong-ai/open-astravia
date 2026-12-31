import Foundation

/// Layout rules shared across iPhone and iPad window sizes, including Split View and Stage Manager.
public enum AdaptiveLayout: Sendable {
	/// Window width from which Home stays pinned beside the slot instead of sliding over it.
	/// Narrower Split View / Stage Manager windows and iPhones restore the slide-over drawer.
	public static let sidebarMinWindowWidth: Double = 840
	/// Minimum and maximum width of the pinned Home sidebar.
	public static let sidebarMinWidth: Double = 320
	public static let sidebarMaxWidth: Double = 380
	/// Comfortable reading width for chat messages, composer, welcome content, and panels on wide panes.
	public static let contentMaxWidth: Double = 760
	/// Maximum width for centered forms such as pairing sheets on iPad.
	public static let formMaxWidth: Double = 460

	/// True when Home should stay pinned beside the active slot.
	public static func showsSidebarBeside(windowWidth: Double, paired: Bool) -> Bool {
		paired && windowWidth >= sidebarMinWindowWidth
	}

	/// Sidebar width in side-by-side mode, scaled gently with window width within `[sidebarMinWidth, sidebarMaxWidth]`.
	public static func sidebarWidth(for windowWidth: Double) -> Double {
		min(sidebarMaxWidth, max(sidebarMinWidth, (windowWidth * 0.30).rounded()))
	}

	/// Available width for a toolbar title menu after reserving space for leading/trailing toolbar controls.
	/// Capped so wide panes do not force the navigation bar to squish adjacent leading buttons during resize.
	public static func toolbarTitleWidth(pageWidth: Double, hasDrawerButton: Bool, trailingSlots: Int) -> Double {
		let leading: Double = hasDrawerButton ? 110 : 48
		// The buttons' own width plus slack: without it the bar is exactly full, and iOS folds
		// the last button into its own "…" menu, which nests the chat's More menu one tap deeper.
		let trailing: Double = trailingSlots > 0 ? Double(trailingSlots) * 51 + 24 : 0
		// The floor stays below what a 320pt page leaves, so the narrowest phones keep their buttons too.
		return min(420, max(80, pageWidth - leading - trailing))
	}
}

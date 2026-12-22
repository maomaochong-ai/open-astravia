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

	/// Number of waterfall columns for the task board at a given container width.
	public static func boardColumns(for width: Double) -> Int {
		if width >= 900 { return 4 }
		if width >= 600 { return 3 }
		return 2
	}

	/// Available width for a toolbar title menu after reserving space for leading/trailing toolbar controls.
	/// Capped so wide panes do not force the navigation bar to squish adjacent leading buttons during resize.
	public static func toolbarTitleWidth(pageWidth: Double, hasDrawerButton: Bool, trailingSlots: Int) -> Double {
		let leading: Double = hasDrawerButton ? 110 : 48
		let trailing: Double = Double(max(0, trailingSlots)) * 51
		return min(420, max(120, pageWidth - leading - trailing))
	}
}

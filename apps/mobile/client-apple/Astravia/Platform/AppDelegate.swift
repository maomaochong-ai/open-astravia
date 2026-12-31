import Observation
import UIKit
import AstraviaKit

/// Portrait everywhere on iPhone except the remote desktop, which may turn to landscape.
/// iPad allows every orientation at all times so multitasking and Stage Manager work freely.
enum OrientationLock {
	static private(set) var mask: UIInterfaceOrientationMask = UIDevice.current.userInterfaceIdiom == .pad ? .all : .portrait

	static var supported: UIInterfaceOrientationMask {
		UIDevice.current.userInterfaceIdiom == .pad ? .all : mask
	}

	/// Allows `next` and turns the screen to `turn` (or the first of `next`) at once on iPhone.
	static func allow(_ next: UIInterfaceOrientationMask, turn: UIInterfaceOrientationMask? = nil) {
		guard UIDevice.current.userInterfaceIdiom != .pad else { return }
		mask = next
		for scene in UIApplication.shared.connectedScenes.compactMap({ $0 as? UIWindowScene }) {
			for window in scene.windows { window.rootViewController?.setNeedsUpdateOfSupportedInterfaceOrientations() }
			scene.requestGeometryUpdate(.iOS(interfaceOrientations: turn ?? next)) { _ in }
		}
	}
}

/// Remote Control is not mature enough to ship, so every way into it is hidden. Turn `isOffered`
/// to true to bring back the entries in the drawer, Settings and the app icon's menu.
enum RemoteControlEntry {
	/// `-AstraviaRemoteControl` shows the entries anyway, for `scripts/screen-test.sh`.
	static let isOffered = ProcessInfo.processInfo.arguments.contains("-AstraviaRemoteControl")
}

/// Long-pressing the app icon offers Remote Control once a computer is paired; picking it
/// opens the remote desktop, whether the app was running or not.
@Observable
final class QuickActions {
	static let shared = QuickActions()
	static let remoteType = "com.astravia.mobile.remote"

	/// Set by the icon's menu, taken by the root view once it can act on it.
	var remoteRequested = false

	@discardableResult
	func handle(_ item: UIApplicationShortcutItem) -> Bool {
		guard RemoteControlEntry.isOffered, item.type == Self.remoteType else { return false }
		remoteRequested = true
		return true
	}

	/// Offered only while a computer is paired: without one there is no screen to show.
	static func update(paired: Bool) {
		UIApplication.shared.shortcutItems = paired && RemoteControlEntry.isOffered
			? [UIApplicationShortcutItem(type: remoteType, localizedTitle: L10n.Remote.title, localizedSubtitle: nil, icon: UIApplicationShortcutIcon(systemImageName: "display"))]
			: []
	}
}

final class AppDelegate: NSObject, UIApplicationDelegate {
	func application(_ application: UIApplication, supportedInterfaceOrientationsFor window: UIWindow?) -> UIInterfaceOrientationMask {
		OrientationLock.supported
	}

	func application(_ application: UIApplication, configurationForConnecting session: UISceneSession, options: UIScene.ConnectionOptions) -> UISceneConfiguration {
		// Launched from the icon's menu.
		if let item = options.shortcutItem { QuickActions.shared.handle(item) }
		let configuration = UISceneConfiguration(name: nil, sessionRole: session.role)
		configuration.delegateClass = SceneDelegate.self
		return configuration
	}
}

final class SceneDelegate: NSObject, UIWindowSceneDelegate {
	/// Picked from the icon's menu while the app was already running.
	func windowScene(_ windowScene: UIWindowScene, performActionFor shortcutItem: UIApplicationShortcutItem) async -> Bool {
		QuickActions.shared.handle(shortcutItem)
	}
}

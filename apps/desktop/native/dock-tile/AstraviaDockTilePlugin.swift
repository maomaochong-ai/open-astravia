// Dock 图标插件（NSDockTilePlugIn）。
//
// Electron 的 app.dock.setIcon 只对运行中的进程有效，退出后 Dock 会改画 .app 包自带的图标。
// Astravia 固定在 Dock 时，系统会把这个插件加载进 Dock 的辅助进程，由它在应用没运行时画出用户选的图标。
// 不用 NSWorkspace.setIcon 改写 .app：那会往包里写文件，破坏代码签名，自动更新后也会丢。
//
// 与主应用的约定（写入方是 src/main/app-icon/app-icon-service.ts，改名要两边一起改）：
//   - 主应用的用户默认值 DockTileIcon：内置图标的 id；
//   - 主应用的用户默认值 DockTileIconFile：插件图标成品的绝对路径，它不在 .app 包里；
//     两个键最多有一个，都没有或文件读不到时用出厂图标；
//   - 分布式通知 <主应用 bundle id>.DockTileIconChanged：默认值变了，重新读一次；
//   - 内置图片在主应用的 Contents/Resources/build/app-icons/<id>-mac.png。

import AppKit

@objc(AstraviaDockTilePlugin)
final class AstraviaDockTilePlugin: NSObject, NSDockTilePlugIn {
	private let appURL = Bundle(for: AstraviaDockTilePlugin.self).bundleURL
		.deletingLastPathComponent()  // PlugIns
		.deletingLastPathComponent()  // Contents
		.deletingLastPathComponent()  // Astravia.app
	private var observer: NSObjectProtocol?

	func setDockTile(_ dockTile: NSDockTile?) {
		if let observer {
			DistributedNotificationCenter.default().removeObserver(observer)
			self.observer = nil
		}
		// 从 Dock 移除时系统传 nil，表示插件即将卸载。
		guard let dockTile, let appId = Bundle(url: appURL)?.bundleIdentifier else { return }
		observer = DistributedNotificationCenter.default().addObserver(
			forName: Notification.Name("\(appId).DockTileIconChanged"),
			object: nil,
			queue: .main
		) { [weak self] _ in
			self?.render(dockTile, appId: appId)
		}
		render(dockTile, appId: appId)
	}

	private func render(_ dockTile: NSDockTile, appId: String) {
		// contentView 为 nil 时 Dock 画 .app 自带的图标，Liquid Glass 效果由系统处理。
		dockTile.contentView = selectedIcon(appId: appId).map { image in
			let view = NSImageView(frame: NSRect(origin: .zero, size: dockTile.size))
			view.image = image
			view.imageScaling = .scaleProportionallyUpOrDown
			return view
		}
		dockTile.display()
	}

	private func selectedIcon(appId: String) -> NSImage? {
		CFPreferencesAppSynchronize(appId as CFString)
		if let file = CFPreferencesCopyAppValue("DockTileIconFile" as CFString, appId as CFString) as? String {
			return NSImage(contentsOfFile: file)
		}
		guard
			let id = CFPreferencesCopyAppValue("DockTileIcon" as CFString, appId as CFString) as? String,
			id.range(of: "^[a-z0-9-]+$", options: .regularExpression) != nil
		else { return nil }
		return NSImage(contentsOf: appURL.appendingPathComponent("Contents/Resources/build/app-icons/\(id)-mac.png"))
	}
}

import SwiftUI
import UIKit

/// Astravia palette carried over from the Expo design. Every token resolves per
/// trait collection, so the app follows the system light/dark setting with no
/// in-app switch: dark emphasises white, light emphasises black.
enum Theme {
	/// Main canvas background (chat, welcome, sheets), lifted slightly above the sidebar.
	static let page = dynamic(light: 0xFFFFFF, dark: 0x0F1115)
	/// Sidebar / drawer background, darker in dark mode and slightly cool-tinted in light mode.
	static let sidebar = dynamic(light: 0xF2F3F6, dark: 0x08090C)
	static let card = dynamic(light: 0xFFFFFF, dark: 0x15171A)
	static let card2 = dynamic(light: 0xF0F1F3, dark: 0x1C1F23)
	static let line = dynamic(light: 0xE3E5E8, dark: 0x24272C)
	static let ink = dynamic(light: 0x0B0C0E, dark: 0xF4F5F6)
	static let ink2 = dynamic(light: 0x3F444B, dark: 0xB3B8BE)
	static let dim = dynamic(light: 0x6B7077, dark: 0x8B9096)
	static let faint = dynamic(light: 0x9AA0A6, dark: 0x5B6067)
	/// Inverted surface for primary pills.
	static let pill = dynamic(light: 0x0B0C0E, dark: 0xF4F5F6)
	static let pillInk = dynamic(light: 0xFFFFFF, dark: 0x0A0B0D)
	/// The caret, selection handles and highlight in every text, iOS blue whatever the accent.
	nonisolated static let selectionUI = UIColor.systemBlue
	static let selection = Color(uiColor: selectionUI)
	/// The user's own message, iMessage blue with white text in both modes.
	static let userBubble = Color(uiColor: .systemBlue)
	/// Switches are on in black, or mid grey in dark mode where a white track would hide the knob.
	static let switchOn = dynamic(light: 0x0B0C0E, dark: 0x6B7077)
	static let green = dynamic(light: 0x16A34A, dark: 0x22C55E)
	static let greenSoft = Color(red: 34 / 255, green: 197 / 255, blue: 94 / 255).opacity(0.14)
	static let orange = dynamic(light: 0xD97706, dark: 0xF59E0B)
	static let orangeSoft = Color(red: 245 / 255, green: 158 / 255, blue: 11 / 255).opacity(0.14)
	static let red = dynamic(light: 0xDC2626, dark: 0xF0524F)
	/// A session that is working.
	static let blue = dynamic(light: 0x2563EB, dark: 0x3B82F6)
	/// The pin on a pinned session.
	static let yellow = dynamic(light: 0xE0A100, dark: 0xFACC15)
	/// The bot avatar's face in the desktop's black-and-white theme; its eyes are cut out.
	static let botFace = dynamic(light: 0x000000, dark: 0xE4E4E4)
	/// New Session's backdrop, violet at the top left into blue at the right; light mode tones it down.
	static let welcomeViolet = dynamic(light: 0x7B4DDB, dark: 0x7B4DDB)
	static let welcomeBlue = dynamic(light: 0x3A5BD9, dark: 0x3A5BD9)
	/// The greeting's accent line over that backdrop: lighter in dark, deeper in light, to stay readable.
	static let greetingStart = dynamic(light: 0x6D3FD6, dark: 0xD2BCFF)
	static let greetingEnd = dynamic(light: 0x2F55D4, dark: 0x9DB4FF)
	/// The soft light at the top of Home and a project's page.
	static let glow = dynamic(light: 0xFFFFFF, dark: 0x34373D)

	/// The chips behind inline code and links in selectable text, which UIKit
	/// may draw off the main actor; the same colours as `card2`, `line` and `blue`.
	nonisolated enum Chip {
		static let codeFill = dynamicUI(light: 0xF0F1F3, dark: 0x1C1F23)
		static let codeStroke = dynamicUI(light: 0xE3E5E8, dark: 0x24272C)
		static let link = dynamicUI(light: 0x2563EB, dark: 0x3B82F6)
	}

	/// UIKit resolves the colour on SwiftUI's render thread on device, so the
	/// provider must not inherit the module's main-actor isolation: a main-actor
	/// closure traps there (EXC_BREAKPOINT on com.apple.SwiftUI.AsyncRenderer).
	private nonisolated static func dynamic(light: UInt32, dark: UInt32) -> Color {
		Color(uiColor: dynamicUI(light: light, dark: dark))
	}

	private nonisolated static func dynamicUI(light: UInt32, dark: UInt32) -> UIColor {
		UIColor { @Sendable traits in
			UIColor(rgb: traits.userInterfaceStyle == .dark ? dark : light)
		}
	}
}

extension UIColor {
	nonisolated convenience init(rgb: UInt32) {
		self.init(
			red: CGFloat((rgb >> 16) & 0xFF) / 255,
			green: CGFloat((rgb >> 8) & 0xFF) / 255,
			blue: CGFloat(rgb & 0xFF) / 255,
			alpha: 1
		)
	}
}

extension Font {
	static func mono(_ size: CGFloat, weight: Font.Weight = .regular) -> Font {
		.system(size: size, weight: weight, design: .monospaced)
	}
}

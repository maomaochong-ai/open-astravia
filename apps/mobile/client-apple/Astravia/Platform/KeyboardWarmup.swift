import UIKit

/// iOS loads the keyboard / IME extension the first time a text input takes focus,
/// so after a cold start the first tap on the composer can stall while the system
/// spins up `UITextView`'s keyboard session. Focusing and releasing an off-screen
/// `UITextView` (matching `TextField(..., axis: .vertical)`) shortly after the first
/// frame pays that cost up front without delaying launch or showing the keyboard.
enum KeyboardWarmup {
	private static var done = false
	private static var scheduled = false

	static func schedule() {
		guard !done, !scheduled else { return }
		scheduled = true
		Task { @MainActor in
			defer { scheduled = false }
			// Let the initial frame paint cleanly before warming the IME XPC process.
			try? await Task.sleep(for: .milliseconds(150))
			for attempt in 0 ..< 4 {
				if runOnce() { return }
				if attempt < 3 { try? await Task.sleep(for: .milliseconds(200)) }
			}
		}
	}

	@discardableResult
	private static func runOnce() -> Bool {
		guard !done else { return true }
		let window = UIApplication.shared.connectedScenes
			.compactMap { $0 as? UIWindowScene }
			.first { $0.activationState == .foregroundActive }?
			.keyWindow
			?? UIApplication.shared.connectedScenes
			.compactMap { ($0 as? UIWindowScene)?.keyWindow }
			.first
		guard let window else { return false }
		// Do not steal focus if the user already tapped into a real field.
		if window.firstResponder != nil {
			done = true
			return true
		}
		done = true
		UIView.performWithoutAnimation {
			let view = UITextView(frame: CGRect(x: -100, y: -100, width: 1, height: 1))
			view.alpha = 0
			view.isUserInteractionEnabled = false
			view.autocorrectionType = .default
			window.addSubview(view)
			view.becomeFirstResponder()
			view.resignFirstResponder()
			view.removeFromSuperview()
		}
		return true
	}
}

private extension UIView {
	var firstResponder: UIResponder? {
		if isFirstResponder { return self }
		for subview in subviews {
			if let responder = subview.firstResponder { return responder }
		}
		return nil
	}
}

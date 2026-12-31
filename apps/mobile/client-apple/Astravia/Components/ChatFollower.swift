import SwiftUI
import UIKit
import AstraviaKit

/// Keeps a chat's scroll view at its end while the reply grows, and glides there after a send.
///
/// It drives the scroll view frame by frame from wherever it is towards wherever the end is by then.
/// A SwiftUI scroll animation aims at one offset and stalls with every update of the content, and
/// a streaming reply updates it many times during one animation.
///
/// The end itself is not to be trusted: the lazy stack guesses the height of the history it has not
/// shown, and the guess can swing by many screens from frame to frame. So the follower remembers how
/// far from the end the chat is, lets only real growth change that, and moves along with the guess.
@MainActor
final class ChatFollower: NSObject {
	/// Off while the user reads elsewhere in the chat.
	private(set) var following = true
	/// The laid-out height of the chat's rows.
	var rowsHeight: CGFloat = 0
	/// The laid-out height of the rows after the opened history, for placing the next message.
	var recentHeight: CGFloat = 0

	private var holding = false
	private weak var scrollView: UIScrollView?
	private var link: CADisplayLink?
	/// How far the chat still is from its end.
	private var distance: Double = 0
	private var velocity: Double = 0
	private var viewport: CGFloat = 0
	/// Where the recent rows and the room kept below them end, and their height; both exact.
	private var recentEnd: CGFloat?
	private var recentRoom: CGFloat = 0
	private var frames = 0
	/// Moves at once instead of gliding: while a chat that was just opened settles, and for
	/// a viewport that is already animating.
	private var snaps = true
	private var settledBy = CACurrentMediaTime() + 0.6

	func attach(_ view: UIScrollView) {
		guard scrollView !== view else { return }
		scrollView = view
		settledBy = CACurrentMediaTime() + 0.6
		wake()
	}

	/// Hands the chat to the user's finger.
	func release() {
		following = false
		holding = false
		stop()
	}

	/// Keeps the chat still between a send and its message landing, while the keyboard closes.
	func hold() {
		release()
		holding = true
	}

	func follow(animated: Bool = true) {
		defer { following = true }
		holding = false
		snaps = !animated
		if animated {
			settledBy = 0
			dropSystemAnimation()
		}
		if let scrollView, !following {
			distance = Double(end(of: scrollView) - scrollView.contentOffset.y)
			viewport = Self.viewport(of: scrollView)
		}
		wake()
	}

	/// Follows again once the user is back at the end.
	func resumeIfAtEnd() {
		holding = false
		guard !following, let scrollView, end(of: scrollView) - scrollView.contentOffset.y < 2 else { return }
		follow()
	}

	/// The recent rows, or the room kept below them, moved or changed height.
	func recentChanged(_ frame: CGRect, bottomPadding: CGFloat) {
		var growth = Double(frame.height - recentRoom)
		recentRoom = frame.height
		recentEnd = frame.maxY + bottomPadding
		// While the chat still fits the screen its end stays put. Counted as distance, each new line
		// would push the whole chat down and let it glide back.
		if let scrollView { growth = ChatScroll.endShift(end: Double(offset(ofEnd: frame.maxY + bottomPadding, in: scrollView)), growth: growth, floor: Double(-scrollView.adjustedContentInset.top)) }
		// The end may come up to a chat resting on it, but never past it.
		distance = growth < 0 ? min(distance, max(0, distance + growth)) : distance + growth
		contentChanged()
	}

	/// There are no recent rows any more; the history ends the chat.
	func clearRecent() {
		recentHeight = 0
		recentRoom = 0
		recentEnd = nil
	}

	/// The chat was laid out again or its viewport changed size.
	func contentChanged() {
		if holding { dropSystemAnimation() }
		guard following, let scrollView else { return }
		if link != nil, !snaps { dropSystemAnimation() }
		let height = Self.viewport(of: scrollView)
		// A bar that grows moves the end a little every frame, and the chat keeps up with it.
		// The keyboard moves it all at once, which has to glide.
		if abs(height - viewport) >= 60 { distance -= Double(height - viewport) }
		viewport = height
		if snaps || UIAccessibility.isReduceMotionEnabled || CACurrentMediaTime() < settledBy { distance = 0 }
		place()
		if distance != 0 || snaps { wake() }
	}

	/// Puts the chat `distance` from wherever its end is now.
	private func place() {
		guard let scrollView, !scrollView.isTracking, !scrollView.isDecelerating else { return }
		let y = end(of: scrollView) - CGFloat(distance)
		guard abs(scrollView.contentOffset.y - y) > 0.4 else { return }
		UIView.performWithoutAnimation { scrollView.contentOffset.y = y }
	}

	/// A closing keyboard animates the scroll position on its own. Added to the glide, it would
	/// throw the chat up by the keyboard's height and let it fall back.
	private func dropSystemAnimation() {
		guard let layer = scrollView?.layer else { return }
		for key in layer.animationKeys() ?? [] where key.hasPrefix("bounds") { layer.removeAnimation(forKey: key) }
		// The fades at the edges are its direct children, animated the other way to stay put.
		for child in layer.sublayers ?? [] {
			for key in child.animationKeys() ?? [] where key.hasPrefix("position") { child.removeAnimation(forKey: key) }
		}
	}

	private func wake() {
		frames = 0
		guard link == nil, scrollView != nil else { return }
		velocity = 0
		let link = CADisplayLink(target: self, selector: #selector(tick))
		link.preferredFrameRateRange = CAFrameRateRange(minimum: 60, maximum: 120, preferred: 120)
		link.add(to: .main, forMode: .common)
		self.link = link
	}

	private func stop() {
		link?.invalidate()
		link = nil
		velocity = 0
	}

	@objc private func tick(_ link: CADisplayLink) {
		guard following, let scrollView, scrollView.window != nil else { return stop() }
		// The finger wins, and so does the glide it leaves behind.
		guard !scrollView.isTracking, !scrollView.isDecelerating else { return stop() }
		if link.timestamp <= settledBy {
			distance = 0
		} else {
			snaps = false
			(distance, velocity) = ChatScroll.glide(
				distance: distance,
				velocity: velocity,
				elapsed: min(link.targetTimestamp - link.timestamp, 1.0 / 30)
			)
		}
		if abs(distance) < 0.3, abs(velocity) < 5 {
			distance = 0
			velocity = 0
			// Stay a few frames: rows still being laid out move the end again.
			frames += 1
		} else {
			frames = 0
		}
		place()
		if frames > 6 { stop() }
	}

	private func end(of view: UIScrollView) -> CGFloat {
		max(-view.adjustedContentInset.top, offset(ofEnd: recentEnd ?? view.contentSize.height, in: view))
	}

	/// The scroll offset that puts `y` at the bottom of the viewport.
	private func offset(ofEnd y: CGFloat, in view: UIScrollView) -> CGFloat {
		y + view.adjustedContentInset.bottom - view.bounds.height
	}

	private static func viewport(of view: UIScrollView) -> CGFloat {
		view.bounds.height - view.adjustedContentInset.top - view.adjustedContentInset.bottom
	}
}

/// Hands over the UIKit scroll view it is placed in.
struct ScrollViewFinder: UIViewRepresentable {
	var found: (UIScrollView) -> Void

	func makeUIView(context _: Context) -> Probe {
		let probe = Probe()
		probe.found = found
		probe.isUserInteractionEnabled = false
		return probe
	}

	func updateUIView(_: Probe, context _: Context) {}

	final class Probe: UIView {
		var found: ((UIScrollView) -> Void)?

		override func didMoveToWindow() {
			super.didMoveToWindow()
			guard window != nil else { return }
			var view = superview
			while let current = view, !(current is UIScrollView) { view = current.superview }
			if let scrollView = view as? UIScrollView { found?(scrollView) }
		}
	}
}

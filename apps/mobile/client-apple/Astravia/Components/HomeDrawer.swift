import SwiftUI
import UIKit
import AstraviaKit

extension EnvironmentValues {
	/// True while Home stays pinned beside the slot on wide windows (iPad / Stage Manager).
	@Entry var homeBeside = false
	/// Exact width of the active detail pane, known before a newly pushed page lays out.
	@Entry var slotWidth: CGFloat = 0
}

/// Home as a full-width drawer over the slot on compact widths, or a pinned sidebar beside
/// the slot on wide windows. Keeping both panes in one `ZStack` preserves view identity,
/// scroll position, and composer drafts when rotating or resizing across the breakpoint.
struct HomeDrawer<Content: View, Drawer: View>: View {
	/// Off while unpaired: there is no Home to open.
	var enabled: Bool
	@ViewBuilder var content: Content
	@ViewBuilder var drawer: Drawer
	@Environment(Router.self) private var router
	@Environment(\.horizontalSizeClass) private var horizontalSizeClass
	/// The finger's travel while dragging the drawer open or shut.
	@State private var drag: CGFloat = 0

	var body: some View {
		GeometryReader { proxy in
			let width = proxy.size.width
			let canPin = horizontalSizeClass == .regular && AdaptiveLayout.showsSidebarBeside(windowWidth: width, paired: enabled)
			let pinned = canPin && router.sidebarVisible
			let sidebar = CGFloat(AdaptiveLayout.sidebarWidth(for: width))
			let base: CGFloat = router.drawerOpen ? 1 : 0
			let progress: CGFloat = canPin ? 0 : (width > 0 ? min(max(base + drag / width, 0), 1) : base)
			let open = !canPin && router.drawerOpen
			let slotWidth = pinned ? max(0, width - sidebar) : width
			ZStack(alignment: .leading) {
				content
					.frame(width: slotWidth)
					.environment(\.slotWidth, slotWidth)
					.overlay {
						if !canPin {
							Color.black.opacity(0.3 * progress)
								.ignoresSafeArea()
								.allowsHitTesting(false)
						}
					}
					.offset(x: pinned ? sidebar : (canPin ? 0 : progress * width * 0.25))
					.allowsHitTesting(canPin || !open)
					.accessibilityHidden(open)
					.gesture(DrawerPan(
						opens: true,
						canBegin: { !canPin && enabled && !router.drawerOpen },
						onChange: { drag = max(0, $0) },
						onEnd: { settle(translation: $0, velocity: $1, width: width, beside: canPin) }
					))
				if enabled {
					drawer
						.frame(width: canPin ? sidebar : width)
						.offset(x: canPin ? (router.sidebarVisible ? 0 : -sidebar) : (progress - 1) * width)
						.allowsHitTesting(pinned || open)
						.accessibilityHidden(!pinned && !open)
						.accessibilityAction(.escape) { if !canPin { router.closeDrawer() } }
						.gesture(DrawerPan(
							opens: false,
							canBegin: { !canPin && router.drawerOpen && router.path.isEmpty },
							onChange: { drag = min(0, $0) },
							onEnd: { settle(translation: $0, velocity: $1, width: width, beside: canPin) }
						))
				}
			}
			.frame(width: width, height: proxy.size.height, alignment: .leading)
			.environment(\.homeBeside, canPin)
			.onChange(of: canPin, initial: true) { _, isBeside in
				router.homeBeside = isBeside
				if isBeside {
					drag = 0
					router.drawerOpen = false
				}
			}
		}
	}

	/// Past halfway, or flicked, it goes the rest of the way; otherwise it springs back.
	private func settle(translation: CGFloat, velocity: CGFloat, width: CGFloat, beside: Bool) {
		guard !beside else { return }
		let reached = (router.drawerOpen ? 1 : 0) + translation / max(width, 1)
		let open = abs(velocity) > 500 ? velocity > 0 : reached > 0.5
		withAnimation(.snappy) {
			drag = 0
			router.drawerOpen = open
		}
	}
}

/// Opens Home from the slot's top-left corner, or toggles the pinned sidebar on wide iPad windows.
struct DrawerButton: View {
	@Environment(Router.self) private var router
	@Environment(\.homeBeside) private var homeBeside

	var body: some View {
		Button(L10n.Home.title, systemImage: homeBeside ? "sidebar.left" : "line.3.horizontal") {
			tapHaptic()
			if homeBeside {
				router.toggleSidebar()
			} else {
				router.openDrawer()
			}
		}
		.id(homeBeside)
		.accessibilityIdentifier("drawer.open")
	}
}

/// Opening: a rightward drag that starts at the screen's left edge.
/// Closing: a leftward drag anywhere on Home's first page, except over a row that scrolls sideways.
/// A plain pan rather than a screen-edge one, which never fires when attached from SwiftUI.
private struct DrawerPan: UIGestureRecognizerRepresentable {
	var opens: Bool
	var canBegin: () -> Bool
	var onChange: (CGFloat) -> Void
	var onEnd: (CGFloat, CGFloat) -> Void

	func makeCoordinator(converter: CoordinateSpaceConverter) -> Coordinator { Coordinator(opens: opens) }

	func makeUIGestureRecognizer(context: Context) -> UIPanGestureRecognizer {
		let pan = UIPanGestureRecognizer()
		pan.delegate = context.coordinator
		return pan
	}

	func updateUIGestureRecognizer(_ pan: UIPanGestureRecognizer, context: Context) {
		context.coordinator.canBegin = canBegin
	}

	func handleUIGestureRecognizerAction(_ pan: UIPanGestureRecognizer, context: Context) {
		if opens, pan.state == .began { dismissKeyboard() }
		let translation = pan.translation(in: pan.view).x
		switch pan.state {
		case .began, .changed: onChange(translation)
		case .ended: onEnd(translation, pan.velocity(in: pan.view).x)
		case .cancelled, .failed: onEnd(0, 0)
		default: break
		}
	}

	final class Coordinator: NSObject, UIGestureRecognizerDelegate {
		let opens: Bool
		var canBegin: () -> Bool = { false }

		init(opens: Bool) { self.opens = opens }

		func gestureRecognizerShouldBegin(_ recognizer: UIGestureRecognizer) -> Bool {
			guard canBegin(), let pan = recognizer as? UIPanGestureRecognizer, let view = pan.view else { return false }
			let velocity = pan.velocity(in: view)
			guard (velocity.x > 0) == opens, abs(velocity.x) > abs(velocity.y) * 1.5 else { return false }
			if opens {
				let start = pan.location(in: nil).x - pan.translation(in: nil).x
				return start <= 24
			}
			// A row that scrolls sideways, like the filter chips, keeps its own swipe.
			var hit = view.hitTest(pan.location(in: view), with: nil)
			while let current = hit, current !== view {
				if let scroll = current as? UIScrollView, scrollsSideways(scroll) { return false }
				hit = current.superview
			}
			return true
		}

		/// Alongside the list's own scrolling, which a sideways drag barely moves.
		func gestureRecognizer(_ recognizer: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool {
			guard let scroll = other.view as? UIScrollView else { return false }
			return !scrollsSideways(scroll)
		}

		private func scrollsSideways(_ scroll: UIScrollView) -> Bool {
			scroll.contentSize.width > scroll.bounds.width + 1
		}
	}
}

import SwiftUI
import UIKit
import AstraviaKit

/// Read-only text the user can long-press to select any part of, with the
/// system's handles and Copy menu; SwiftUI's `Text` on iOS only copies all of it.
/// Hugs its text, so a bubble around it stays as narrow as the words.
struct SelectableText: UIViewRepresentable {
	let text: NSAttributedString
	/// The handles and highlight; the bubble passes white since blue vanishes on it.
	var tint: UIColor = Theme.selectionUI
	@Environment(\.openURL) private var openURL

	func makeCoordinator() -> Coordinator { Coordinator() }

	func makeUIView(context: Context) -> UITextView {
		let view = FittedTextView(usingTextLayoutManager: true)
		view.isEditable = false
		view.isSelectable = true
		view.isScrollEnabled = false
		view.backgroundColor = .clear
		view.textContainerInset = .zero
		view.textContainer.lineFragmentPadding = 0
		// Links keep the colour the text gives them.
		view.linkTextAttributes = [:]
		view.delegate = context.coordinator
		view.textLayoutManager?.delegate = context.coordinator.chips
		view.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
		return view
	}

	func updateUIView(_ view: UITextView, context: Context) {
		context.coordinator.openURL = openURL
		// SwiftUI updates every text on screen whenever anything above changes, which
		// while a reply streams is many times a second: only touch what really changed.
		if view.tintColor != tint { view.tintColor = tint }
		guard context.coordinator.shown !== text else { return }
		context.coordinator.shown = text
		if !view.attributedText.isEqual(to: text) { view.attributedText = text }
	}

	func sizeThatFits(_ proposal: ProposedViewSize, uiView: UITextView, context: Context) -> CGSize? {
		if let proposed = proposal.width, proposed.isNaN || proposed <= 0 { return .zero }
		return TextMeasure.shared.size(of: text, width: proposal.width)
	}

	final class Coordinator: NSObject, UITextViewDelegate {
		var openURL: OpenURLAction?
		/// The text last handed to the view, by identity.
		var shown: NSAttributedString?
		/// Held here: the layout manager keeps its delegate weakly.
		let chips = ChipLayoutDelegate()


		/// A tap on a link goes where SwiftUI's links go, so a desktop file opens in the app.
		func textView(_ textView: UITextView, primaryActionFor textItem: UITextItem, defaultAction: UIAction) -> UIAction? {
			guard case let .link(url) = textItem.content, let openURL else { return defaultAction }
			return UIAction { _ in openURL(url) }
		}
	}
}

/// Keeps its text container as wide as itself. Measuring happens in `TextMeasure`,
/// since SwiftUI tries widths it never lays out at: a list item's `HStack` asks for
/// 0 and for infinity too, and a container left at 0 draws no text on device.
final class FittedTextView: UITextView {
	override func layoutSubviews() {
		if textContainer.size.width != bounds.width {
			textContainer.size = CGSize(width: bounds.width, height: .greatestFiniteMagnitude)
		}
		super.layoutSubviews()
	}
}

/// Shared off-screen TextKit 2 measurer for `SelectableText.sizeThatFits`.
/// Sharing one pipeline and caching sizes across cell recycling avoids allocating
/// three TextKit 2 objects per paragraph while scrolling through long chats.
final class TextMeasure {
	static let shared = TextMeasure()

	private final class CacheEntry {
		weak var text: NSAttributedString?
		let size: CGSize

		init(text: NSAttributedString, size: CGSize) {
			self.text = text
			self.size = size
		}
	}

	private let storage = NSTextContentStorage()
	private let layout = NSTextLayoutManager()
	private let container = NSTextContainer()
	private let sizeCache: NSCache<NSString, CacheEntry> = {
		let cache = NSCache<NSString, CacheEntry>()
		cache.countLimit = 2048
		return cache
	}()
	private weak var lastMeasured: NSAttributedString?

	private init() {
		container.lineFragmentPadding = 0
		layout.textContainer = container
		storage.addTextLayoutManager(layout)
	}

	func size(of text: NSAttributedString, width: CGFloat?) -> CGSize {
		guard text.length > 0 else { return .zero }
		if let width, width.isNaN || width <= 0 { return .zero }
		let quantizedWidth = TextMeasureWidth.quantize(width.map(Double.init))
		let containerWidth: CGFloat = quantizedWidth < 0 ? .greatestFiniteMagnitude : (width ?? .greatestFiniteMagnitude)
		let cacheKey = "\(ObjectIdentifier(text).hashValue)_\(quantizedWidth)" as NSString
		if let cached = sizeCache.object(forKey: cacheKey), cached.text === text {
			return cached.size
		}
		if lastMeasured !== text {
			storage.attributedString = text
			lastMeasured = text
		}
		container.size = CGSize(width: containerWidth, height: .greatestFiniteMagnitude)
		layout.ensureLayout(for: layout.documentRange)
		let used = layout.usageBoundsForTextContainer
		let measuredWidth = used.width.isFinite ? ceil(min(used.width, containerWidth)) : 0
		let measuredHeight = used.height.isFinite ? ceil(used.height) : 0
		let size = CGSize(width: measuredWidth, height: measuredHeight)
		sizeCache.setObject(CacheEntry(text: text, size: size), forKey: cacheKey)
		return size
	}
}

/// Lays text out in fragments that draw chips. Nonisolated, like the fragments,
/// since TextKit may lay out and draw off the main actor.
nonisolated final class ChipLayoutDelegate: NSObject, NSTextLayoutManagerDelegate {
	func textLayoutManager(
		_ textLayoutManager: NSTextLayoutManager,
		textLayoutFragmentFor location: any NSTextLocation,
		in textElement: NSTextElement
	) -> NSTextLayoutFragment {
		ChipLayoutFragment(textElement: textElement, range: textElement.elementRange)
	}
}

nonisolated extension NSAttributedString.Key {
	/// Marks an inline-code span or a link, drawn as a chip behind its text.
	static let astraviaChip = NSAttributedString.Key("astravia.chip")
}

/// The value behind `.astraviaChip`; one object per span, so touching spans stay apart.
nonisolated final class ChipMark: NSObject, Sendable {
	let kind: InlineChip.Kind

	init(kind: InlineChip.Kind) {
		self.kind = kind
	}
}

/// Draws the chips `InlineChipRenderer` draws for SwiftUI text: a soft grey
/// tile behind inline code and a tinted, outlined pill behind a link, one per
/// line a span covers, before the text itself.
private nonisolated final class ChipLayoutFragment: NSTextLayoutFragment {
	override var renderingSurfaceBounds: CGRect {
		super.renderingSurfaceBounds.insetBy(dx: -4, dy: -4)
	}

	override func draw(at point: CGPoint, in context: CGContext) {
		if let string = (textElement as? NSTextParagraph)?.attributedString {
			for line in textLineFragments {
				drawChips(in: line, of: string, at: point, context: context)
			}
		}
		super.draw(at: point, in: context)
	}

	private func drawChips(in line: NSTextLineFragment, of string: NSAttributedString, at point: CGPoint, context: CGContext) {
		let lineRange = line.characterRange
		guard lineRange.length > 0, NSMaxRange(lineRange) <= string.length else { return }
		// The line's baseline sits its tallest font's ascent below its top; line spacing goes below.
		var ascent: CGFloat = 0
		string.enumerateAttribute(.font, in: lineRange) { value, _, _ in
			if let font = value as? UIFont { ascent = max(ascent, font.ascender) }
		}
		let bounds = line.typographicBounds
		let baseline = point.y + bounds.minY + ascent
		string.enumerateAttribute(.astraviaChip, in: lineRange) { value, range, _ in
			guard let chip = value as? ChipMark else { return }
			// The chip is as tall as the text around it, not the code's smaller font.
			let font = string.attribute(.font, at: range.location, effectiveRange: nil) as? UIFont ?? .systemFont(ofSize: 16)
			let start = line.locationForCharacter(at: range.location).x
			let end = line.locationForCharacter(at: NSMaxRange(range)).x
			var rect = CGRect(
				x: point.x + bounds.minX + start,
				y: baseline - font.ascender,
				width: end - start,
				height: font.ascender - font.descender
			)
			let link = chip.kind == .link
			rect = rect.insetBy(dx: -1.5, dy: link ? -2.5 : -1.5)
			let path = UIBezierPath(roundedRect: rect, cornerRadius: link ? 7 : 6).cgPath
			context.saveGState()
			context.addPath(path)
			context.setFillColor((link ? Theme.Chip.link.withAlphaComponent(0.1) : Theme.Chip.codeFill).cgColor)
			context.fillPath()
			context.addPath(path)
			context.setStrokeColor((link ? Theme.Chip.link.withAlphaComponent(0.32) : Theme.Chip.codeStroke).cgColor)
			context.setLineWidth(link ? 1 : 0.75)
			context.strokePath()
			context.restoreGState()
		}
	}
}

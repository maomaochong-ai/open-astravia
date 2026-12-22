import SwiftUI
import UIKit
import AstraviaKit

/// Opacity of a rendered character by its distance from the end of the text
/// (0 is the last one), for a reply that is still fading in; `span` bounds how
/// far from the end anything is still translucent.
struct FadeTail {
	var span: Int
	var opacity: (Int) -> Double
}

/// Renders one settled Markdown block directly as a lazy row in the chat list.
struct MarkdownBlockView: View {
	var block: MarkdownBlock

	var body: some View {
		switch block {
		case let .heading(level, content):
			let size: CGFloat = level == 1 ? 22 : level == 2 ? 19.5 : 17.5
			SelectableText(text: MarkdownView.cachedHeadingText(content, level: level, size: size))
		case let .paragraph(content):
			settledBody(content)
		case let .bullets(items):
			VStack(alignment: .leading, spacing: 8) {
				ForEach(Array(items.enumerated()), id: \.offset) { _, item in
					HStack(alignment: .firstTextBaseline, spacing: 8) {
						Text("•").font(.system(size: MarkdownView.bodySize)).foregroundStyle(Theme.dim)
						settledBody(item)
					}
				}
			}
		case let .ordered(items):
			VStack(alignment: .leading, spacing: 8) {
				ForEach(Array(items.enumerated()), id: \.offset) { _, item in
					HStack(alignment: .firstTextBaseline, spacing: 8) {
						Text("\(item.number).").font(.system(size: MarkdownView.bodySize)).foregroundStyle(Theme.dim).monospacedDigit()
						settledBody(item.text)
					}
				}
			}
		case let .code(content):
			ScrollView(.horizontal, showsIndicators: false) {
				SelectableText(text: MarkdownView.cachedCodeText(content))
					.fixedSize(horizontal: true, vertical: false)
					.padding(12)
			}
			.background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(Theme.card))
			.overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).stroke(Theme.line, lineWidth: 1))
		case let .quote(content):
			HStack(spacing: 10) {
				Rectangle().fill(Theme.faint).frame(width: 2)
				settledBody(content)
			}
			.padding(.horizontal, 12)
			.padding(.vertical, 6)
			.background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(Theme.card))
			.fixedSize(horizontal: false, vertical: true)
		case .rule:
			Rectangle().fill(Theme.line).frame(height: 1).padding(.vertical, 4)
		case let .table(header, rows):
			MarkdownTable(header: header, rows: rows)
		}
	}

	private func settledBody(_ content: String) -> some View {
		let ascender = MarkdownView.bodyFont.ascender
		return SelectableText(text: MarkdownView.cachedBodyText(content))
			.alignmentGuide(.firstTextBaseline) { _ in ascender }
			.fixedSize(horizontal: false, vertical: true)
	}
}

/// Block-level Markdown for assistant replies: headings, lists, fenced code,
/// quotes, rules and tables, with inline styling from Foundation's parser.
struct MarkdownView: View {
	var text: String
	/// The newest characters of a streaming reply, fading in.
	var fade: FadeTail?

	var body: some View {
		VStack(alignment: .leading, spacing: 16) {
			if fade == nil {
				ForEach(Array(MarkdownBlock.parse(text).enumerated()), id: \.offset) { _, block in
					MarkdownBlockView(block: block)
				}
			} else {
				ForEach(Array(RenderedBlock.render(MarkdownBlock.parse(text), fade: fade).enumerated()), id: \.offset) { _, block in
					// While a reply fades in, only its last blocks change from frame to frame;
					// the ones above are left alone instead of being laid out again every frame.
					MarkdownBlockBox(block: block, selectable: false) { view(for: block) }
						.equatable()
				}
			}
		}
		.frame(maxWidth: .infinity, alignment: .leading)
	}

	@ViewBuilder
	private func view(for block: RenderedBlock) -> some View {
		switch block {
		case let .heading(level, content):
			let size: CGFloat = level == 1 ? 22 : level == 2 ? 19.5 : 17.5
			if fade == nil {
				SelectableText(text: Self.uiText(content, font: .systemFont(ofSize: size, weight: level <= 2 ? .bold : .semibold)))
			} else {
				Self.text(content)
					.font(.system(size: size, weight: level <= 2 ? .bold : .semibold))
					.foregroundStyle(Theme.ink)
					.textRenderer(InlineChipRenderer.theme)
			}
		case let .paragraph(content):
			body(content)
		case let .bullets(items):
			VStack(alignment: .leading, spacing: 8) {
				ForEach(Array(items.enumerated()), id: \.offset) { _, item in
					HStack(alignment: .firstTextBaseline, spacing: 8) {
						Text("•").font(.system(size: Self.bodySize)).foregroundStyle(Theme.dim).opacity(item.markerOpacity)
						body(item.text)
					}
				}
			}
		case let .ordered(items):
			VStack(alignment: .leading, spacing: 8) {
				ForEach(Array(items.enumerated()), id: \.offset) { _, item in
					HStack(alignment: .firstTextBaseline, spacing: 8) {
						Text("\(item.number).").font(.system(size: Self.bodySize)).foregroundStyle(Theme.dim).monospacedDigit().opacity(item.markerOpacity)
						body(item.text)
					}
				}
			}
		case let .code(content):
			ScrollView(.horizontal, showsIndicators: false) {
				Group {
					if fade == nil {
						SelectableText(text: NSAttributedString(
							string: String(content.characters),
							attributes: [.font: UIFont.monospacedSystemFont(ofSize: 13.5, weight: .regular), .foregroundColor: UIColor(Theme.ink)]
						))
					} else {
						Text(content)
							.font(.mono(13.5))
							.foregroundStyle(Theme.ink)
					}
				}
				.fixedSize(horizontal: true, vertical: false)
				.padding(12)
			}
			.background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(Theme.card))
			.overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).stroke(Theme.line, lineWidth: 1))
		case let .quote(content):
			HStack(spacing: 10) {
				Rectangle().fill(Theme.faint).frame(width: 2)
				body(content)
			}
			.padding(.horizontal, 12)
			.padding(.vertical, 6)
			.background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(Theme.card))
			.fixedSize(horizontal: false, vertical: true)
		case .rule:
			Rectangle().fill(Theme.line).frame(height: 1).padding(.vertical, 4)
		case let .table(header, rows):
			MarkdownTable(header: header, rows: rows)
		}
	}

	static let bodySize: CGFloat = 16.5
	static let bodyFont: UIFont = .systemFont(ofSize: bodySize)
	private static let codeFont: UIFont = .monospacedSystemFont(ofSize: 13.5, weight: .regular)
	private static let bodyLineSpacing: CGFloat = 7

	private final class InlineEntry {
		let value: AttributedString
		init(_ value: AttributedString) { self.value = value }
	}

	private static let inlineCache: NSCache<NSString, InlineEntry> = {
		let cache = NSCache<NSString, InlineEntry>()
		cache.countLimit = 1024
		return cache
	}()

	private static let uiTextCache: NSCache<NSString, NSAttributedString> = {
		let cache = NSCache<NSString, NSAttributedString>()
		cache.countLimit = 1024
		return cache
	}()

	static func cachedBodyText(_ content: String) -> NSAttributedString {
		let key = "b|\(content)" as NSString
		if let cached = uiTextCache.object(forKey: key) { return cached }
		let built = uiText(inline(content), font: bodyFont, lineSpacing: bodyLineSpacing)
		uiTextCache.setObject(built, forKey: key)
		return built
	}

	static func cachedHeadingText(_ content: String, level: Int, size: CGFloat) -> NSAttributedString {
		let key = "h\(level)|\(content)" as NSString
		if let cached = uiTextCache.object(forKey: key) { return cached }
		let built = uiText(inline(content), font: .systemFont(ofSize: size, weight: level <= 2 ? .bold : .semibold))
		uiTextCache.setObject(built, forKey: key)
		return built
	}

	static func cachedCodeText(_ content: String) -> NSAttributedString {
		let key = "c|\(content)" as NSString
		if let cached = uiTextCache.object(forKey: key) { return cached }
		let built = NSAttributedString(
			string: content,
			attributes: [.font: codeFont, .foregroundColor: UIColor(Theme.ink)]
		)
		uiTextCache.setObject(built, forKey: key)
		return built
	}

	/// Body text, selectable once it has settled. While a reply fades in it is
	/// SwiftUI text, which draws the fade; `textSelection` would turn the chip renderer off.
	@ViewBuilder
	private func body(_ content: AttributedString) -> some View {
		if fade == nil {
			let font = UIFont.systemFont(ofSize: Self.bodySize)
			SelectableText(text: Self.uiText(content, font: font, lineSpacing: Self.bodyLineSpacing))
				// A list's marker lines up with the first line, as it does with `Text`.
				.alignmentGuide(.firstTextBaseline) { _ in font.ascender }
				.fixedSize(horizontal: false, vertical: true)
		} else {
			Self.text(content)
				.font(.system(size: Self.bodySize))
				.foregroundStyle(Theme.ink)
				.lineSpacing(Self.bodyLineSpacing)
				.textRenderer(InlineChipRenderer.theme)
				.fixedSize(horizontal: false, vertical: true)
		}
	}

	/// Parsed inline Markdown for `SelectableText`: the same styling and chip
	/// padding as `text(_:)`, in UIKit attributes, with each chip marked for
	/// `ChipLayoutFragment` to draw.
	static func uiText(_ content: AttributedString, font: UIFont, lineSpacing: CGFloat = 0) -> NSAttributedString {
		let paragraph = NSMutableParagraphStyle()
		paragraph.lineSpacing = lineSpacing
		let base: [NSAttributedString.Key: Any] = [.font: font, .foregroundColor: UIColor(Theme.ink), .paragraphStyle: paragraph]
		let result = NSMutableAttributedString()
		for (chip, range) in content.runs[InlineChipKey.self] {
			guard let chip else {
				result.append(runs(content[range], base: base))
				continue
			}
			let value = ChipMark(kind: chip.kind)
			var padding = base
			padding[.astraviaChip] = value
			// A no-break narrow space before, a word joiner and a thin space after.
			result.append(NSAttributedString(string: "\u{202F}", attributes: padding))
			let span = NSMutableAttributedString(attributedString: runs(content[range], base: base))
			span.addAttribute(.astraviaChip, value: value, range: NSRange(location: 0, length: span.length))
			result.append(span)
			if chip.kind == .link {
				// TextKit may break around an attachment, so the icon is held by a no-break space and a word joiner.
				result.append(NSAttributedString(string: "\u{202F}\u{2060}", attributes: padding))
				let symbol = UIImage(
					systemName: chip.file ? "doc.text" : "arrow.up.right",
					withConfiguration: UIImage.SymbolConfiguration(pointSize: font.pointSize * (chip.file ? 0.72 : 0.62), weight: .bold)
				)
				if let symbol {
					let arrow = NSMutableAttributedString(attachment: NSTextAttachment(image: symbol.withTintColor(Theme.Chip.link, renderingMode: .alwaysOriginal)))
					arrow.addAttributes(padding, range: NSRange(location: 0, length: arrow.length))
					result.append(arrow)
				}
			}
			result.append(NSAttributedString(string: "\u{2060}\u{2009}", attributes: padding))
		}
		return result
	}

	/// Inline runs in UIKit attributes: bold, italic, code and struck-through
	/// text, links (which `SelectableText` opens) and their colours.
	private static func runs(_ content: AttributedSubstring, base: [NSAttributedString.Key: Any]) -> NSAttributedString {
		let result = NSMutableAttributedString()
		let font = base[.font] as? UIFont ?? .systemFont(ofSize: bodySize)
		for run in content.runs {
			var attributes = base
			let intent = run.inlinePresentationIntent ?? []
			if intent.contains(.code) {
				attributes[.font] = UIFont.monospacedSystemFont(ofSize: font.pointSize - 1.5, weight: .regular)
			} else {
				var traits = font.fontDescriptor.symbolicTraits
				if intent.contains(.stronglyEmphasized) { traits.insert(.traitBold) }
				if intent.contains(.emphasized) { traits.insert(.traitItalic) }
				if let descriptor = font.fontDescriptor.withSymbolicTraits(traits) {
					attributes[.font] = UIFont(descriptor: descriptor, size: font.pointSize)
				}
			}
			if intent.contains(.strikethrough) { attributes[.strikethroughStyle] = NSUnderlineStyle.single.rawValue }
			if let link = run.link {
				attributes[.link] = link
				attributes[.foregroundColor] = Theme.Chip.link
			}
			result.append(NSAttributedString(string: String(content[run.range].characters), attributes: attributes))
		}
		return result
	}

	/// Parsed inline Markdown as `Text`, with each inline-code span and link
	/// tagged for `InlineChipRenderer` and given a narrow space of padding on
	/// either side (a link also gets a small arrow, a file link a document), since a text run cannot
	/// carry padding of its own. The padding never wraps away from the span.
	static func text(_ content: AttributedString) -> Text {
		var result = Text(verbatim: "")
		for (chip, range) in content.runs[InlineChipKey.self] {
			let part = Text(AttributedString(content[range]))
			guard var chip else {
				result = result + part
				continue
			}
			chip.opacity = content[range.lowerBound ..< content.index(afterCharacter: range.lowerBound)][InlineFadeKey.self] ?? 1
			// A no-break narrow space before, a word joiner and a thin space after.
			let lead = Text(verbatim: "\u{202F}").font(.system(size: bodySize)).customAttribute(chip)
			let trail = Text(verbatim: "\u{2060}\u{2009}").font(.system(size: bodySize)).customAttribute(chip)
			var span = lead + part.customAttribute(chip)
			if chip.kind == .link {
				span = span + Text(verbatim: "\u{2060}\u{2009}").customAttribute(chip)
					+ Text(Image(systemName: chip.file ? "doc.text" : "arrow.up.right"))
					.font(.system(size: bodySize * (chip.file ? 0.72 : 0.62), weight: .bold))
					.foregroundStyle(Theme.blue.opacity(chip.opacity))
					.customAttribute(chip)
			}
			result = result + span + trail
		}
		return result
	}

	/// Inline Markdown with the design's inline-code and link treatments; the
	/// chips behind them are drawn by `InlineChipRenderer` (see `text(_:)`).
	static func inline(_ content: String) -> AttributedString {
		let key = content as NSString
		if let cached = inlineCache.object(forKey: key) { return cached.value }
		var attributed = (try? AttributedString(
			markdown: content,
			options: AttributedString.MarkdownParsingOptions(interpretedSyntax: .inlineOnlyPreservingWhitespace)
		)) ?? AttributedString(content)
		// Adjacent runs of one link (say, partly bold) share a chip; a code span inside a link joins the link's.
		var chips = 0
		var previous: (link: URL?, code: Bool)?
		for run in attributed.runs {
			let code = run.inlinePresentationIntent?.contains(.code) == true
			let kind: InlineChip.Kind? = run.link != nil ? .link : code ? .code : nil
			if let kind {
				if previous?.link != run.link || previous?.code != code && run.link == nil { chips += 1 }
				let file = run.link.map { ReplyLink.classify($0) != .system } ?? false
				attributed[run.range][InlineChipKey.self] = InlineChip(kind: kind, file: file, id: chips)
				previous = (run.link, code)
			} else {
				previous = nil
			}
			if code {
				attributed[run.range].font = .mono(bodySize - 1.5)
				attributed[run.range].foregroundColor = Theme.ink
			}
			if run.link != nil {
				attributed[run.range].foregroundColor = Theme.blue
			}
		}
		inlineCache.setObject(InlineEntry(attributed), forKey: key)
		return attributed
	}
}

/// A Markdown block with its text parsed and, near the end of a streaming
/// reply, the fading characters made translucent.
private enum RenderedBlock: Equatable {
	struct Item: Equatable {
		var number = 0
		var text: AttributedString
		var markerOpacity = 1.0
	}

	case heading(Int, AttributedString)
	case paragraph(AttributedString)
	case bullets([Item])
	case ordered([Item])
	case code(AttributedString)
	case quote(AttributedString)
	case rule
	case table(header: [String], rows: [[String]])

	/// Walks the blocks from the end, so each text knows how far it sits from the last character.
	static func render(_ blocks: [MarkdownBlock], fade: FadeTail?) -> [RenderedBlock] {
		var distance = 0
		func faded(_ source: AttributedString) -> AttributedString {
			// Past the fading tail nothing changes, and counting a long reply's characters
			// block by block on every frame was most of the cost.
			guard let fade, distance < fade.span else {
				// Whatever comes before sits past the tail too, list markers included.
				distance = .max / 2
				return source
			}
			var text = source
			let count = text.characters.count
			defer { distance += count }
			guard count > 0 else { return text }
			// Opacity in tenths, set once per stretch of equal steps: a run of its own for each
			// fading character made SwiftUI resolve dozens of runs on every frame.
			func step(_ fromEnd: Int) -> Double { (fade.opacity(fromEnd) * 10).rounded(.up) / 10 }
			func tint(_ range: Range<AttributedString.Index>, _ opacity: Double) {
				guard opacity < 1 else { return }
				// Runs inside the stretch keep their own colours, a link's or a chip's.
				for run in text[range].runs {
					text[run.range][InlineFadeKey.self] = opacity
					text[run.range].foregroundColor = (run.foregroundColor ?? Theme.ink).opacity(opacity)
					if let background = run.backgroundColor { text[run.range].backgroundColor = background.opacity(opacity) }
				}
			}
			var end = text.characters.endIndex
			var index = end
			var fromEnd = distance
			var current = step(fromEnd)
			while index > text.characters.startIndex, fromEnd < fade.span {
				let opacity = step(fromEnd)
				if opacity != current {
					tint(index ..< end, current)
					end = index
					current = opacity
				}
				index = text.characters.index(before: index)
				fromEnd += 1
			}
			tint(index ..< end, current)
			return text
		}
		func item(_ source: String, number: Int = 0) -> Item {
			let text = faded(MarkdownView.inline(source))
			// The marker belongs to the item's first character.
			let markerOpacity = fade.map { distance - 1 < $0.span ? $0.opacity(distance - 1) : 1 } ?? 1
			return Item(number: number, text: text, markerOpacity: markerOpacity)
		}
		var rendered: [RenderedBlock] = []
		for block in blocks.reversed() {
			switch block {
			case let .heading(level, content): rendered.append(.heading(level, faded(MarkdownView.inline(content))))
			case let .paragraph(content): rendered.append(.paragraph(faded(MarkdownView.inline(content))))
			case let .bullets(items): rendered.append(.bullets(items.reversed().map { item($0) }.reversed()))
			case let .ordered(items): rendered.append(.ordered(items.reversed().map { item($0.text, number: $0.number) }.reversed()))
			case let .code(content): rendered.append(.code(faded(AttributedString(content))))
			case let .quote(content): rendered.append(.quote(faded(MarkdownView.inline(content))))
			case .rule: rendered.append(.rule)
			case let .table(header, rows):
				distance += (header + rows.flatMap(\.self)).reduce(0) { $0 + $1.count }
				rendered.append(.table(header: header, rows: rows))
			}
		}
		return rendered.reversed()
	}
}

/// One rendered block, built again only when it changes.
private struct MarkdownBlockBox<Content: View>: View, Equatable {
	let block: RenderedBlock
	let selectable: Bool
	@ViewBuilder let content: () -> Content

	var body: some View { content() }

	static func == (lhs: Self, rhs: Self) -> Bool {
		lhs.selectable == rhs.selectable && lhs.block == rhs.block
	}
}

/// An inline-code span or a link, drawn as a rounded chip behind its text.
nonisolated struct InlineChip: TextAttribute {
	enum Kind: Hashable, Sendable { case code, link }
	var kind: Kind
	/// A link to a file on the desktop rather than a web page.
	var file = false
	/// Tells apart two spans that touch.
	var id: Int
	/// Follows the span's first character while a streaming reply fades in.
	var opacity = 1.0
}

private nonisolated enum InlineChipKey: AttributedStringKey {
	typealias Value = InlineChip
	static let name = "astravia.inlineChip"
}

/// A character's opacity while it fades in, which the chip behind it follows.
private nonisolated enum InlineFadeKey: AttributedStringKey {
	typealias Value = Double
	static let name = "astravia.inlineFade"
}

/// Draws the chips behind inline code (a soft grey tile) and links (a tinted,
/// outlined pill), one per line a span covers, before the text itself.
/// SwiftUI calls it on the render thread on device, so it is nonisolated.
/// The palette is passed in because `Theme` is main-actor.
nonisolated struct InlineChipRenderer: TextRenderer {
	var codeFill: Color
	var codeStroke: Color
	var link: Color

	@MainActor static var theme: Self { Self(codeFill: Theme.card2, codeStroke: Theme.line, link: Theme.blue) }

	func draw(layout: Text.Layout, in context: inout GraphicsContext) {
		for line in layout {
			var spans: [(chip: InlineChip, rect: CGRect)] = []
			for run in line {
				guard let chip = run[InlineChip.self] else { continue }
				let rect = run.typographicBounds.rect
				if let last = spans.last, last.chip.id == chip.id, last.chip.kind == chip.kind {
					spans[spans.count - 1].rect = last.rect.union(rect)
				} else {
					spans.append((chip, rect))
				}
			}
			for span in spans {
				let shape = RoundedRectangle(cornerRadius: span.chip.kind == .link ? 7 : 6, style: .continuous)
					.path(in: span.rect.insetBy(dx: -1.5, dy: span.chip.kind == .link ? -2.5 : -1.5))
				switch span.chip.kind {
				case .code:
					context.fill(shape, with: .color(codeFill.opacity(span.chip.opacity)))
					context.stroke(shape, with: .color(codeStroke.opacity(span.chip.opacity)), lineWidth: 0.75)
				case .link:
					context.fill(shape, with: .color(link.opacity(0.1 * span.chip.opacity)))
					context.stroke(shape, with: .color(link.opacity(0.32 * span.chip.opacity)), lineWidth: 1)
				}
			}
		}
		for line in layout {
			context.draw(line)
		}
	}
}

private struct MarkdownTable: View {
	var header: [String]
	var rows: [[String]]

	var body: some View {
		ScrollView(.horizontal, showsIndicators: false) {
			Grid(alignment: .leading, horizontalSpacing: 0, verticalSpacing: 0) {
				GridRow {
					ForEach(Array(header.enumerated()), id: \.offset) { _, cell in
						MarkdownView.text(MarkdownView.inline(cell))
							.font(.system(size: 12, weight: .medium))
							.textRenderer(InlineChipRenderer.theme)
							.foregroundStyle(Theme.dim)
							.padding(.horizontal, 12)
							.padding(.vertical, 9)
							.frame(maxWidth: .infinity, alignment: .leading)
					}
				}
				.background(Theme.card)
				ForEach(Array(rows.enumerated()), id: \.offset) { _, row in
					Divider().overlay(Theme.line)
					GridRow {
						ForEach(0 ..< header.count, id: \.self) { index in
							MarkdownView.text(MarkdownView.inline(index < row.count ? row[index] : ""))
								.font(.mono(13))
								.textRenderer(InlineChipRenderer.theme)
								.foregroundStyle(Theme.ink)
								.padding(.horizontal, 12)
								.padding(.vertical, 10)
								.frame(maxWidth: .infinity, alignment: .leading)
						}
					}
				}
			}
			.fixedSize(horizontal: true, vertical: false)
			.frame(minWidth: 0)
			.clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
			.overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).stroke(Theme.line, lineWidth: 1))
		}
	}
}

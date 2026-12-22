import Foundation

/// Block-level Markdown structure parsed from an assistant reply.
/// Lives in `AstraviaKit` so long settled replies can be expanded into individual
/// lazy list rows without inflating an entire reply into one giant scroll item.
public enum MarkdownBlock: Equatable, Hashable, Sendable {
	case heading(Int, String)
	case paragraph(String)
	case bullets([String])
	case ordered([OrderedItem])
	case code(String)
	case quote(String)
	case rule
	case table(header: [String], rows: [[String]])

	public struct OrderedItem: Equatable, Hashable, Sendable {
		public var number: Int
		public var text: String

		public init(number: Int, text: String) {
			self.number = number
			self.text = text
		}
	}

	private final class CacheEntry {
		let blocks: [MarkdownBlock]
		init(_ blocks: [MarkdownBlock]) { self.blocks = blocks }
	}

	private static let cache: NSCache<NSString, CacheEntry> = {
		let cache = NSCache<NSString, CacheEntry>()
		cache.countLimit = 512
		return cache
	}()

	public static func parse(_ text: String) -> [MarkdownBlock] {
		let key = text as NSString
		if let cached = cache.object(forKey: key) {
			return cached.blocks
		}
		let parsed = parseUncached(text)
		cache.setObject(CacheEntry(parsed), forKey: key)
		return parsed
	}

	static func parseUncached(_ text: String) -> [MarkdownBlock] {
		let normalized = text.utf8.contains(0x0D) ? text.replacingOccurrences(of: "\r\n", with: "\n") : text
		let lines = normalized.components(separatedBy: "\n")
		var blocks: [MarkdownBlock] = []
		var paragraph: [String] = []
		var index = 0

		func flushParagraph() {
			if !paragraph.isEmpty {
				blocks.append(.paragraph(paragraph.joined(separator: "\n")))
				paragraph.removeAll(keepingCapacity: true)
			}
		}

		while index < lines.count {
			let line = lines[index]
			let trimmed = line.trimmingCharacters(in: .whitespaces)
			if trimmed.hasPrefix("```") || trimmed.hasPrefix("~~~") {
				flushParagraph()
				let fence = String(trimmed.prefix(3))
				var body: [String] = []
				index += 1
				while index < lines.count, !lines[index].trimmingCharacters(in: .whitespaces).hasPrefix(fence) {
					body.append(lines[index])
					index += 1
				}
				blocks.append(.code(body.joined(separator: "\n")))
				index += 1
				continue
			}
			if trimmed.isEmpty {
				flushParagraph()
				index += 1
				continue
			}
			if let heading = headingLevel(trimmed) {
				flushParagraph()
				blocks.append(.heading(heading.level, heading.text))
				index += 1
				continue
			}
			if isRule(trimmed) {
				flushParagraph()
				blocks.append(.rule)
				index += 1
				continue
			}
			if trimmed.contains("|"), index + 1 < lines.count, isTableSeparator(lines[index + 1]) {
				flushParagraph()
				let header = tableCells(trimmed)
				var rows: [[String]] = []
				index += 2
				while index < lines.count, lines[index].contains("|"), !lines[index].trimmingCharacters(in: .whitespaces).isEmpty {
					rows.append(tableCells(lines[index]))
					index += 1
				}
				blocks.append(.table(header: header, rows: rows))
				continue
			}
			if trimmed.hasPrefix(">") {
				flushParagraph()
				var quoted: [String] = []
				while index < lines.count, lines[index].trimmingCharacters(in: .whitespaces).hasPrefix(">") {
					quoted.append(String(lines[index].trimmingCharacters(in: .whitespaces).dropFirst()).trimmingCharacters(in: .whitespaces))
					index += 1
				}
				blocks.append(.quote(quoted.joined(separator: "\n")))
				continue
			}
			if bulletText(line) != nil {
				flushParagraph()
				var items: [String] = []
				while index < lines.count, let item = bulletText(lines[index]) {
					items.append(item)
					index += 1
				}
				blocks.append(.bullets(items))
				continue
			}
			if orderedItem(line) != nil {
				flushParagraph()
				var items: [OrderedItem] = []
				while index < lines.count, let item = orderedItem(lines[index]) {
					items.append(item)
					index += 1
				}
				blocks.append(.ordered(items))
				continue
			}
			paragraph.append(line)
			index += 1
		}
		flushParagraph()
		return blocks
	}

	private static func headingLevel(_ line: String) -> (level: Int, text: String)? {
		let hashes = line.prefix { $0 == "#" }.count
		guard (1 ... 6).contains(hashes), line.dropFirst(hashes).first == " " else { return nil }
		return (hashes, String(line.dropFirst(hashes + 1)).trimmingCharacters(in: .whitespaces))
	}

	private static func isRule(_ line: String) -> Bool {
		let compact = line.replacingOccurrences(of: " ", with: "")
		guard compact.count >= 3, let first = compact.first, "-*_".contains(first) else { return false }
		return compact.allSatisfy { $0 == first }
	}

	private static func isTableSeparator(_ line: String) -> Bool {
		let trimmed = line.trimmingCharacters(in: .whitespaces)
		guard trimmed.contains("-") else { return false }
		return trimmed.allSatisfy { "|:- ".contains($0) }
	}

	private static func tableCells(_ line: String) -> [String] {
		var trimmed = line.trimmingCharacters(in: .whitespaces)
		if trimmed.hasPrefix("|") { trimmed.removeFirst() }
		if trimmed.hasSuffix("|") { trimmed.removeLast() }
		return trimmed.components(separatedBy: "|").map { $0.trimmingCharacters(in: .whitespaces) }
	}

	private static func bulletText(_ line: String) -> String? {
		let trimmed = line.drop { $0 == " " }
		guard let marker = trimmed.first, "-*+".contains(marker), trimmed.dropFirst().first == " " else { return nil }
		return String(trimmed.dropFirst(2))
	}

	private static func orderedItem(_ line: String) -> OrderedItem? {
		let trimmed = line.drop { $0 == " " }
		let digits = trimmed.prefix { $0.isASCII && $0.isNumber }
		guard !digits.isEmpty, digits.count <= 9, let number = Int(digits) else { return nil }
		let rest = trimmed.dropFirst(digits.count)
		guard let marker = rest.first, marker == "." || marker == ")", rest.dropFirst().first == " " else { return nil }
		return OrderedItem(number: number, text: String(rest.dropFirst(2)))
	}
}

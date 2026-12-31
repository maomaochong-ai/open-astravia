import Foundation

/// Steadies the last line of a reply that is still being written. Half-written Markdown reads as
/// something else until the rest arrives: a lone "-" is a paragraph and then a list item, an open
/// "**" shows its asterisks and then loses them. Each such switch makes the reply taller and then
/// shorter again, which shows as the chat twitching.
public enum StreamingTail {
	/// `text` without a last line that is only a marker so far, and with the bold, code or link
	/// its last line leaves open shown as it will look once closed.
	public static func steady(_ text: String) -> String {
		let start = text.lastIndex(of: "\n").map { text.index(after: $0) } ?? text.startIndex
		let line = text[start...]
		let trimmed = line.trimmingCharacters(in: .whitespaces)
		guard !trimmed.isEmpty else { return text }
		if insideFence(text[..<start]) {
			// The closing fence, partly written, is not a line of the code.
			return trimmed == "`" || trimmed == "``" || trimmed == "~" || trimmed == "~~" ? String(text[..<start]) : text
		}
		if trimmed.hasPrefix("```") || trimmed.hasPrefix("~~~") { return text }
		if isMarkerOnly(trimmed) { return String(text[..<start]) }
		guard trimmed.contains(where: { "*`[".contains($0) }) else { return text }
		return text[..<start] + closed(String(line))
	}

	private static func isMarkerOnly(_ line: String) -> Bool {
		if line.allSatisfy({ "-*+_#>`~| ".contains($0) }) {
			// A table's separator row is what makes the line above it a table.
			return !(line.contains("|") && line.contains("-"))
		}
		let rest = line.drop { $0.isASCII && $0.isNumber }
		return rest.count < line.count && line.count <= 10 && (rest.isEmpty || rest == "." || rest == ")")
	}

	/// Whether `text` ends inside a code block, read the way `MarkdownBlock.parse` does.
	private static func insideFence(_ text: Substring) -> Bool {
		guard text.contains("```") || text.contains("~~~") else { return false }
		var open: String?
		for line in text.split(separator: "\n") {
			let trimmed = line.trimmingCharacters(in: .whitespaces)
			if let fence = open {
				if trimmed.hasPrefix(fence) { open = nil }
			} else if trimmed.hasPrefix("```") || trimmed.hasPrefix("~~~") {
				open = String(trimmed.prefix(3))
			}
		}
		return open != nil
	}

	private static func closed(_ line: String) -> String {
		var line = line
		// A link whose address is still arriving shows its label alone.
		if let link = line.range(of: #"\[[^\[\]]*\]\([^()\s]*$"#, options: .regularExpression),
		   let end = line[link].firstIndex(of: "]")
		{
			line.replaceSubrange(link, with: String(line[line.index(after: link.lowerBound) ..< end]))
		}
		let characters = Array(line)
		var code: Int?
		var bold: Int?
		var index = 0
		while index < characters.count {
			if characters[index] == "`" {
				code = code == nil ? index : nil
			} else if code == nil, characters[index] == "*", index + 1 < characters.count, characters[index + 1] == "*" {
				bold = bold == nil ? index : nil
				index += 1
			}
			index += 1
		}
		var end = characters.count
		var suffix = ""
		if let code {
			if code == end - 1 { end = code } else { suffix = "`" }
		}
		if let bold {
			// Half of the closing marker is already there.
			if suffix.isEmpty, end > bold + 2, characters[end - 1] == "*" { end -= 1 }
			// A marker does not close after a space.
			while suffix.isEmpty, end > bold + 2, characters[end - 1].isWhitespace { end -= 1 }
			if end <= bold + 2 { end = bold } else { suffix += "**" }
		}
		return String(characters[..<end]) + suffix
	}
}

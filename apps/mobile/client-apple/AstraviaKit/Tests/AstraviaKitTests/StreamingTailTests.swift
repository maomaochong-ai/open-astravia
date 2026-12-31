import Testing
@testable import AstraviaKit

@Suite("StreamingTail")
struct StreamingTailTests {
	@Test(arguments: ["-", "- ", "*", "**", "#", "## ", ">", "1", "12.", "3) ", "`", "``", "|", "---"])
	func holdsBackALineThatIsOnlyAMarker(marker: String) {
		#expect(StreamingTail.steady("前文\n\(marker)") == "前文\n")
	}

	@Test(arguments: ["正文", "前文\n", "- 第一步", "2026 年", "前文\n```", "```swift\nlet a = [1", "```\n- ", "| a | b |\n| -"])
	func leavesEverythingElseAlone(text: String) {
		#expect(StreamingTail.steady(text) == text)
	}

	@Test(arguments: [
		("看 **签名", "看 **签名**"),
		("看 **签名*", "看 **签名**"),
		("看 **签名 ", "看 **签名**"),
		("看 **", "看 "),
		("看 **签名** 后", "看 **签名** 后"),
		("运行 `bun", "运行 `bun`"),
		("运行 `", "运行 "),
		("**运行 `bun", "**运行 `bun`**"),
		("见 [说明](https://exam", "见 说明"),
		("见 [说明](https://example.com)", "见 [说明](https://example.com)"),
	])
	func showsOpenStylesAsTheyWillLook(text: String, shown: String) {
		#expect(StreamingTail.steady(text) == shown)
	}

	@Test func holdsBackAClosingFence() {
		#expect(StreamingTail.steady("```\nls\n``") == "```\nls\n")
	}

	/// The bug: the list turned into a list plus a paragraph and back with every new item.
	@Test func aListOnlyEverGrowsWhileItIsWritten() {
		let text = "步骤：\n\n- 第一步\n- 第二步\n- 第三步"
		var last = 0
		for end in text.indices {
			let blocks = MarkdownBlock.parse(StreamingTail.steady(String(text[...end])))
			#expect(blocks.count >= last)
			#expect(!blocks.contains(.paragraph("-")))
			last = blocks.count
		}
	}
}

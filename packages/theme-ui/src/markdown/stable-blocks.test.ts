import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { describe, expect, it } from "vitest";
import { richRemarkPlugins } from "./rich-syntax";
import { splitStableMarkdownBlocks } from "./stable-blocks";

describe("splitStableMarkdownBlocks", () => {
	it.each(["$$\n```\nformula\n```\n$$", "<html>\n```\npage\n```\n</html>"])(
		"rich blocks preserve parser context and previously frozen prefixes: %s",
		(rich) => {
			const prefix = "```ts\nconst x = 1;\n```\n";
			const text = `${prefix}\n${rich}\nAfter`;
			expect(splitStableMarkdownBlocks(text)).toEqual({ committed: [prefix], tail: `\n${rich}\nAfter` });
		},
	);
	it("空文本没有已提交块", () => {
		expect(splitStableMarkdownBlocks("")).toEqual({ committed: [], tail: "" });
	});

	it("只有一段未结束的段落全部留在 tail", () => {
		expect(splitStableMarkdownBlocks("Hello there")).toEqual({
			committed: [],
			tail: "Hello there",
		});
	});

	it("空行后确实开始了新的一段，前一段才冻结", () => {
		expect(splitStableMarkdownBlocks("First paragraph.\n\n")).toEqual({
			committed: [],
			tail: "First paragraph.\n\n",
		});
		expect(splitStableMarkdownBlocks("First paragraph.\n\nSecond")).toEqual({
			committed: ["First paragraph.\n\n"],
			tail: "Second",
		});
	});

	it("关闭段落冻结时只按闭合围栏切分", () => {
		const text = "First paragraph.\n\nSecond";
		expect(splitStableMarkdownBlocks(text, { paragraphs: false })).toEqual({ committed: [], tail: text });
	});

	it("松散有序列表整段留在 tail", () => {
		const text = "1. foo\n\n2. bar\n";
		expect(splitStableMarkdownBlocks(text)).toEqual({ committed: [], tail: text });
	});

	it("闭合围栏后面没有正文时整块留在 tail", () => {
		const fence = "```js\nconst a = 1;\n```";
		expect(splitStableMarkdownBlocks(fence)).toEqual({ committed: [], tail: fence });
	});

	it("闭合围栏后面还有正文时提交围栏", () => {
		const text = "```js\nconst a = 1;\n```\n\nmore";
		expect(splitStableMarkdownBlocks(text)).toEqual({
			committed: ["```js\nconst a = 1;\n```\n"],
			tail: "\nmore",
		});
	});

	it("未闭合围栏整段留在 tail，即使中间有空行", () => {
		const text = "```js\nconst a = 1;\n\nconst b = 2;\n";
		expect(splitStableMarkdownBlocks(text)).toEqual({ committed: [], tail: text });
	});

	it("围栏闭合行后若还有非空白字符则不算闭合", () => {
		const text = "```js\nconst a = 1;\n``` notclose\nstill in fence";
		expect(splitStableMarkdownBlocks(text)).toEqual({ committed: [], tail: text });
	});

	it("info string 含反引号的行不能当作开围栏", () => {
		const text = "```js`oops\nnot a fence";
		expect(splitStableMarkdownBlocks(text)).toEqual({ committed: [], tail: text });
	});

	it("波浪线围栏的 info string 允许含波浪线", () => {
		const text = "~~~ a~b\ncode\n~~~\n\nafter";
		expect(splitStableMarkdownBlocks(text)).toEqual({
			committed: ["~~~ a~b\ncode\n~~~\n"],
			tail: "\nafter",
		});
	});

	it("波浪线围栏与反引号围栏互不闭合", () => {
		const text = "~~~\ncode\n```\nstill\n~~~\n\nafter";
		expect(splitStableMarkdownBlocks(text)).toEqual({
			committed: ["~~~\ncode\n```\nstill\n~~~\n"],
			tail: "\nafter",
		});
	});

	it("列表项里的缩进围栏不提交，避免把有序列表拆成两份文档", () => {
		const text = "1. first\n   ```js\n   x\n   ```\n2. second\n";
		expect(splitStableMarkdownBlocks(text)).toEqual({ committed: [], tail: text });
	});

	it("CRLF 闭合行仍能提交顶层围栏", () => {
		const text = "```js\r\nconst a = 1;\r\n```\r\n\r\nmore";
		expect(splitStableMarkdownBlocks(text)).toEqual({
			committed: ["```js\r\nconst a = 1;\r\n```\r\n"],
			tail: "\r\nmore",
		});
	});
});

function html(markdown: string): string {
	return renderToStaticMarkup(
		createElement(ReactMarkdown, { remarkPlugins: [remarkGfm, ...richRemarkPlugins] }, markdown),
	)
		.replace(/<link rel="preload"[^>]*>/g, "")
		.replace(/>\n+/g, ">");
}

const DOCUMENTS: Record<string, string> = {
	"段落、标题与分隔线": "# Title\n\nFirst **bold** line\nwraps.\n\n---\n\nSetext\n===\n\nLast one.",
	松散列表接段落: "Intro:\n\n1. one\n\n2. two\n\n   still two\n\n3. three\n\nAfter the list.\n\nEnd.",
	列表后跟另一种列表: "- a\n- b\n\n1. one\n2. two\n\nDone.\n\nEnd.",
	数字开头的段落不是列表: "- a\n\n12 monkeys arrived.\n\nEnd.",
	列表里的缩进代码: "- item\n\n      code\n\n  more\n\ntext\n\nEnd.",
	任务列表与表格: "- [x] done\n- [ ] todo\n\n| a | b |\n| - | -: |\n| 1 | 2 |\n\nAfter.\n\nEnd.",
	引用块: "> quote\nlazy\n\n> second\n\nAfter.\n\nEnd.",
	引用式链接:
		"Plain start.\n\nSee [docs] and [this][ref].\n\nMiddle.\n\n[docs]: https://a.test\n[ref]: https://b.test\n\nEnd.",
	脚注: "Plain.\n\nFact.[^1]\n\nMore.\n\n[^1]: The note.\n\nEnd.",
	"行内链接、图片与代码里的方括号":
		"See [a](https://a.test/x_(y)) and `arr[0]`.\n\n[![alt](https://i.test/i.png)](https://b.test)\n\nEnd.",
	跨空行的公式: "Before.\n\n$$\na\n\nb\n$$\n\nInline $x$ and \\(y\\).\n\n\\[ z \\]\n\nEnd.",
	"跨空行的 HTML": "Before.\n\n<!-- hidden\n\nstill hidden -->\n\n<div>\n\ntext\n\n</div>\n\nEnd.",
	"行内 SVG": 'Before.\n\n<svg viewBox="0 0 1 1">\n\n<path d="M0 0"/>\n\n</svg>\n\nEnd.',
	围栏与段落混排: "Intro.\n\n```js\nconst a = [1];\n\nconst b = 2;\n```\n\nAfter.\n\n~~~\nraw\n~~~\n\nEnd.",
	"CRLF 换行": "First.\r\n\r\n- a\r\n\r\n- b\r\n\r\nAfter.\r\n\r\nEnd.",
};

describe("分块渲染与整篇渲染一致", () => {
	it.each(Object.entries(DOCUMENTS))("%s：流式的每个前缀都一致，已冻结的块不再变", (_name, document) => {
		let frozen: readonly string[] = [];
		for (let length = 1; length <= document.length; length++) {
			const text = document.slice(0, length);
			const { committed, tail } = splitStableMarkdownBlocks(text);
			expect(committed.join("") + tail).toBe(text);
			expect(committed.slice(0, frozen.length)).toEqual(frozen);
			frozen = committed;
			if (committed.length > 0) expect([...committed, tail].map(html).join("")).toBe(html(text));
		}
	});

	it("普通长回复里，尾块不随全文变长", () => {
		const text = "A paragraph with **emphasis** and [a link](https://a.test).\n\n".repeat(200);
		expect(splitStableMarkdownBlocks(`${text}Now`).tail).toBe("Now");
	});
});

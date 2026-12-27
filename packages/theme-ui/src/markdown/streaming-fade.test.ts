import { describe, expect, test } from "vitest";
import type { HastElement, HastRoot, HastText } from "./nodes";
import {
	pruneReveals,
	REVEAL_SPREAD_MS,
	rehypeStreamingFade,
	STREAMING_FADE_TAG,
	staggerReveal,
	streamingFadeMs,
} from "./streaming-fade";

function text(value: string, start: number, end = start + value.length): HastText {
	return { type: "text", value, position: { start: { offset: start }, end: { offset: end } } };
}

function element(tagName: string, ...children: Array<HastText | HastElement>): HastElement {
	return { type: "element", tagName, properties: {}, children };
}

/** 把树压成「普通文字 / [淡入时刻:文字]」的串，便于断言。 */
function flatten(node: HastRoot | HastElement): string {
	return node.children
		.map((child) => {
			if (child.type === "text") return child.value;
			if (child.tagName === STREAMING_FADE_TAG) return `[${child.properties?.dataRevealAt}:${flatten(child)}]`;
			return flatten(child);
		})
		.join("");
}

function run(tree: HastRoot, reveals: Parameters<typeof rehypeStreamingFade>[0], offset = 0): string {
	rehypeStreamingFade(reveals, offset)()(tree);
	return flatten(tree);
}

describe("rehypeStreamingFade", () => {
	test("wraps only the text revealed within the fade window, one span per reveal", () => {
		const tree: HastRoot = { type: "root", children: [element("p", text("Hello there, general Kenobi.", 0))] };
		const out = run(tree, [
			{ start: 6, end: 13, at: 100, fadeMs: 420 },
			{ start: 13, end: 28, at: 200, fadeMs: 420 },
		]);
		expect(out).toBe("Hello [100:there, ][200:general Kenobi.]");
	});

	test("maps reveals across inline formatting by source position", () => {
		// 源码 "Say **bold** now"：strong 内文字源码位置是 6..10。
		const tree: HastRoot = {
			type: "root",
			children: [element("p", text("Say ", 0), element("strong", text("bold", 6)), text(" now", 12))],
		};
		expect(run(tree, [{ start: 8, end: 16, at: 5, fadeMs: 420 }])).toBe("Say bo[5:ld][5: now]");
	});

	test("leaves code, tables and svg previews untouched", () => {
		const tree: HastRoot = {
			type: "root",
			children: [element("pre", element("code", text("let a = 1;", 4))), element("p", text("after", 16))],
		};
		expect(run(tree, [{ start: 0, end: 21, at: 7, fadeMs: 420 }])).toBe("let a = 1;[7:after]");
	});

	test("shifts reveal ranges by the document offset of the streaming tail", () => {
		const tree: HastRoot = { type: "root", children: [element("p", text("tail text", 0))] };
		expect(run(tree, [{ start: 105, end: 109, at: 9, fadeMs: 420 }], 100)).toBe("tail [9:text]");
	});

	test("assigns a node whose source length differs from its text as a whole by where it ends", () => {
		// "a &amp; b" 渲染成 "a & b"：源码 9 个字符，文字 5 个。
		const tree: HastRoot = { type: "root", children: [element("p", text("a & b", 0, 9))] };
		expect(run(tree, [{ start: 4, end: 9, at: 3, fadeMs: 420 }])).toBe("[3:a & b]");
		const older: HastRoot = { type: "root", children: [element("p", text("a & b", 0, 9))] };
		expect(run(older, [{ start: 9, end: 12, at: 3, fadeMs: 420 }])).toBe("a & b");
	});

	test("does nothing without reveals", () => {
		const tree: HastRoot = { type: "root", children: [element("p", text("steady", 0))] };
		expect(run(tree, [])).toBe("steady");
	});
});

describe("pruneReveals", () => {
	test("drops reveals whose fade has finished", () => {
		const reveals = [
			{ start: 0, end: 3, at: 0, fadeMs: 420 },
			{ start: 3, end: 6, at: 100, fadeMs: 420 },
		];
		expect(pruneReveals(reveals, 470)).toEqual([{ start: 3, end: 6, at: 100, fadeMs: 420 }]);
	});
});

describe("staggerReveal", () => {
	test("covers the batch without gaps and spreads the starts over one reveal interval", () => {
		const pieces = staggerReveal({ start: 10, end: 40, at: 1000, fadeMs: 420 });
		expect(pieces.length).toBeGreaterThan(3);
		expect(pieces[0]).toMatchObject({ start: 10, at: 1000, fadeMs: 420 });
		expect(pieces.at(-1)?.end).toBe(40);
		for (const [index, piece] of pieces.entries()) {
			if (index === 0) continue;
			expect(piece.start).toBe(pieces[index - 1]?.end);
			expect(piece.at).toBeGreaterThan(pieces[index - 1]?.at ?? 0);
			expect(piece.at).toBeLessThan(1000 + REVEAL_SPREAD_MS);
		}
	});

	test("cuts only where the caller allows", () => {
		const wordEnd = (index: number) => Math.ceil(index / 10) * 10;
		expect(staggerReveal({ start: 0, end: 20, at: 0, fadeMs: 420 }, wordEnd).map((piece) => piece.end)).toEqual([
			10, 20,
		]);
	});

	test("keeps a tiny batch whole", () => {
		expect(staggerReveal({ start: 5, end: 7, at: 9, fadeMs: 420 })).toEqual([
			{ start: 5, end: 7, at: 9, fadeMs: 420 },
		]);
	});
});

describe("streamingFadeMs", () => {
	test("shortens the fade as text arrives faster, so the brightening edge stays about a line long", () => {
		expect(streamingFadeMs(0.1)).toBe(420);
		expect(streamingFadeMs(0.3)).toBe(200);
		expect(streamingFadeMs(2)).toBe(180);
	});
});

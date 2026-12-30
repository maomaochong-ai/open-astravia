// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SwarmBoardView } from "./SwarmBoardView";
import { foldedSource } from "./SwarmMarkdown";
import { TEST_SWARM_LABELS as labels, prototypeSwarm } from "./swarm-fixtures.test-support";
import type { SwarmPostView, SwarmViewModel } from "./swarm-view-model";

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
	(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
	vi.stubGlobal(
		"ResizeObserver",
		class {
			observe() {}
			unobserve() {}
			disconnect() {}
		},
	);
	// jsdom has no layout; give the post feed a viewport so the virtual list mounts rows.
	vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(480);
	vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(400);
	host = document.createElement("div");
	document.body.append(host);
	root = createRoot(host);
});

afterEach(() => {
	act(() => root.unmount());
	host.remove();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

function render(model: SwarmViewModel, onOpenWorker: (id: string) => void = () => {}): void {
	act(() => root.render(<SwarmBoardView model={model} labels={labels} onOpenWorker={onOpenWorker} />));
}

describe("SwarmBoardView posts", () => {
	it("puts author, intent and mentions on the avatar's line, and system posts as notices without an avatar", () => {
		render(prototypeSwarm());
		const post = host.querySelector('[data-post="41"]')!;
		expect(post.querySelector("[data-post-author]")?.textContent).toBe("Queen");
		expect(post.querySelector("[data-post-header] [data-intent]")?.textContent).toBe("Asked");
		expect([...post.querySelectorAll("[data-mention]")].map((mention) => mention.textContent)).toEqual([
			"@frontend",
			"@api",
			"@parser",
			"@docs",
			"@migrate",
			"@scout",
		]);
		expect(host.querySelector('[data-post="42"] [data-mention]')?.textContent).toBe("@Queen");
		expect(host.querySelector('[data-post="42"] [data-intent]')?.textContent).toBe("Replied");
		expect(host.querySelector('[data-post="44"] [data-intent]')?.textContent).toBe("FYI");
		const system = host.querySelector('[data-post="43"]')!;
		expect(system.hasAttribute("data-system")).toBe(true);
		expect(system.querySelector(".pixel-bee")).toBeNull();
		expect(system.textContent).toBe("@scout retired");
		// The user's direct message to a worker shows as a fact on the board, never as the user's own post.
		const directive = host.querySelector('[data-post="45"]')!;
		expect(directive.hasAttribute("data-system")).toBe(true);
		expect(directive.textContent).toBe("You told @migrate: keep the old column");
	});

	it("heads every post, even consecutive ones, in the member's own bee colour, retired or not", () => {
		render(
			prototypeSwarm({
				posts: [
					{ kind: "message", seq: 1, from: "api", to: ["scout"], intent: "inform", text: "starting" },
					{ kind: "message", seq: 2, from: "api", to: ["coordinator"], intent: "reply", text: "done" },
					{ kind: "message", seq: 3, from: "scout", to: ["api"], intent: "question", text: "which field?" },
				],
			}),
		);
		const author = (seq: number) => host.querySelector<HTMLElement>(`[data-post="${seq}"] [data-post-author]`)!;
		const mention = (seq: number) => host.querySelector<HTMLElement>(`[data-post="${seq}"] [data-mention]`)!;
		expect([1, 2, 3].map((seq) => author(seq).textContent)).toEqual(["@api", "@api", "@scout"]);
		const colors = [author(1), author(3), mention(2)].map((element) => element.style.color);
		expect(colors.every(Boolean)).toBe(true);
		expect(new Set(colors).size).toBe(3);
		// scout has retired; its name keeps the colour it was mentioned in.
		expect(mention(1).style.color).toBe(author(3).style.color);
	});

	it("opens a worker's record from its name", () => {
		const opened: string[] = [];
		render(prototypeSwarm(), (id) => opened.push(id));
		act(() => host.querySelector<HTMLButtonElement>('[data-post="42"] button[data-post-author]')!.click());
		expect(opened).toHaveLength(1);
	});

	it("opens a worker's session from anywhere on its post, and from the queen's post the worker she wrote to", () => {
		const opened: string[] = [];
		const posts: SwarmPostView[] = [
			{ kind: "message", seq: 1, from: "coordinator", to: ["api", "docs"], intent: "question", text: "start" },
			{ kind: "message", seq: 2, from: "docs", to: ["coordinator"], intent: "reply", text: "done" },
		];
		render(prototypeSwarm({ posts }), (id) => opened.push(id));
		const click = (selector: string) =>
			act(() => host.querySelector<HTMLElement>(selector)!.dispatchEvent(new MouseEvent("click", { bubbles: true })));
		click('[data-post="1"] [data-post-body]');
		click('[data-post="1"] [data-mention="docs"]');
		click('[data-post="2"] [data-post-body]');
		expect(opened).toEqual(["api", "docs", "docs"]);
		// Selecting text to copy it is not a click on the post.
		vi.spyOn(window, "getSelection").mockReturnValue({ toString: () => "don" } as Selection);
		click('[data-post="2"] [data-post-body]');
		expect(opened).toHaveLength(3);
	});

	it("does not offer a worker's session before it has one", () => {
		const opened: string[] = [];
		const model = prototypeSwarm({
			posts: [{ kind: "message", seq: 1, from: "coordinator", to: ["api"], intent: "question", text: "start" }],
		});
		const workers = model.workers.map((entry) => ({ ...entry, hasSession: false }));
		render({ ...model, workers }, (id) => opened.push(id));
		act(() => host.querySelector<HTMLElement>("[data-post-body]")!.click());
		expect(opened).toEqual([]);
		expect(host.querySelector('[data-post="1"]')!.classList.contains("cursor-pointer")).toBe(false);
		expect(host.querySelector("button[data-mention]")).toBeNull();
	});

	it("marks a question as waiting until its target starts on it, on the latest such question only", () => {
		const posts: SwarmPostView[] = [
			{ kind: "message", seq: 1, from: "coordinator", to: ["api", "docs"], intent: "question", text: "first ask" },
			{ kind: "message", seq: 2, from: "coordinator", to: ["api"], intent: "question", text: "asked again" },
		];
		render(prototypeSwarm({ posts, callouts: [{ from: "coordinator", to: "api", intent: "question" }] }));
		expect(host.querySelector('[data-post="1"] [data-awaiting]')).toBeNull();
		expect(host.querySelector('[data-post="2"] [data-awaiting]')?.textContent).toBe("Waiting on @api");
		render(prototypeSwarm({ posts, callouts: [] }));
		expect(host.querySelector("[data-awaiting]")).toBeNull();
	});

	it("folds posts longer than six lines until clicked, always keeping the full text", () => {
		const text = Array.from({ length: 9 }, (_, i) => `line ${i + 1}`).join("\n");
		render(prototypeSwarm({ posts: [{ kind: "message", seq: 1, from: "api", to: ["coordinator"], intent: "reply", text }] }));
		const body = host.querySelector<HTMLElement>("[data-post-body]")!;
		expect(body.hasAttribute("data-folded")).toBe(true);
		expect(body.textContent).toBe(text);
		const more = [...host.querySelectorAll("button")].find((button) => button.textContent === "Show more")!;
		act(() => more.click());
		expect(body.hasAttribute("data-folded")).toBe(false);
	});

	it("offers a new-posts button instead of scrolling when the reader has scrolled up", () => {
		const model = prototypeSwarm();
		render(model);
		const feed = host.querySelector<HTMLElement>("[data-post-feed]")!;
		Object.defineProperty(feed, "scrollHeight", { configurable: true, value: 1000 });
		Object.defineProperty(feed, "clientHeight", { configurable: true, value: 300 });
		feed.scrollTop = 100;
		act(() => feed.dispatchEvent(new Event("scroll")));
		const more: SwarmPostView[] = [
			{ kind: "message", seq: 45, from: "api", to: ["frontend"], intent: "reply", text: "renamed to avatarUrl" },
			{ kind: "message", seq: 46, from: "docs", to: ["coordinator"], intent: "reply", text: "done" },
		];
		render({ ...model, posts: [...model.posts, ...more] });
		const button = host.querySelector<HTMLButtonElement>("[data-new-posts]")!;
		expect(button.textContent).toBe("2 new");
		act(() => button.click());
		expect(host.querySelector("[data-new-posts]")).toBeNull();
	});

	it("mounts only the visible part of a long board", () => {
		const posts: SwarmPostView[] = Array.from({ length: 500 }, (_, i) => ({
			kind: "message",
			seq: i + 1,
			from: "api",
			to: ["coordinator"],
			intent: "reply",
			text: `post ${i + 1}`,
		}));
		render(prototypeSwarm({ posts }));
		const mounted = host.querySelectorAll("[data-post]").length;
		expect(mounted).toBeGreaterThan(0);
		expect(mounted).toBeLessThan(100);
	});

	it("follows new posts without a button while the reader is at the bottom", () => {
		const model = prototypeSwarm();
		render(model);
		render({
			...model,
			posts: [...model.posts, { kind: "message", seq: 45, from: "api", to: [], intent: "inform", text: "ok" }],
		});
		expect(host.querySelector("[data-new-posts]")).toBeNull();
	});
});

describe("SwarmBoardView cost", () => {
	const posts = (count: number): SwarmPostView[] =>
		Array.from({ length: count }, (_, index) => ({
			kind: "message",
			seq: index + 1,
			from: "coordinator",
			to: [],
			intent: "inform",
			text: `post ${index + 1}`,
		}));

	it("opens at the newest posts without laying out the oldest", () => {
		const seen = new Set<string>();
		const observer = new MutationObserver(() => {});
		observer.observe(host, { childList: true, subtree: true });
		render({ ...prototypeSwarm(), posts: posts(200) });
		for (const record of observer.takeRecords())
			for (const node of record.addedNodes)
				if (node instanceof Element)
					for (const post of node.querySelectorAll("[data-post]")) seen.add(post.getAttribute("data-post") ?? "");
		observer.disconnect();
		expect(host.querySelector('[data-post="200"]')).not.toBeNull();
		expect(seen.has("1")).toBe(false);
	});
});

describe("foldedSource", () => {
	it("keeps short texts whole and gives a long one enough to fill the fold", () => {
		expect(foldedSource("one\ntwo")).toBe("one\ntwo");
		const lines = Array.from({ length: 100 }, (_, index) => `line ${index}\n`).join("\n");
		const source = foldedSource(lines);
		expect(lines.startsWith(source)).toBe(true);
		expect(source.split("\n").filter(Boolean)).toHaveLength(18);
		expect(foldedSource("x".repeat(9000))).toHaveLength(1800);
	});
});

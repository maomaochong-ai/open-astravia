import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	createHighlighter: vi.fn(),
}));

vi.mock("shiki", () => ({ createHighlighter: mocks.createHighlighter }));

import { BoundedShikiHighlighter } from "./shiki-highlighter";

interface FakeHighlighter {
	readonly loaded: string[];
	readonly htmlCalls: Array<{ code: string; lang: string; theme: string }>;
	disposed: boolean;
	loadLanguage(language: string): Promise<void>;
	codeToHtml(code: string, options: { readonly lang: string; readonly theme: string }): string;
	dispose(): void;
}

function fakeHighlighter(options: { readonly failLanguage?: string } = {}): FakeHighlighter {
	const loaded: string[] = [];
	const htmlCalls: Array<{ code: string; lang: string; theme: string }> = [];
	const highlighter: FakeHighlighter = {
		loaded,
		htmlCalls,
		disposed: false,
		async loadLanguage(language) {
			if (language === options.failLanguage) throw new Error("unknown language");
			loaded.push(language);
		},
		codeToHtml(code, { lang, theme }) {
			htmlCalls.push({ code, lang, theme });
			return `<pre>${lang}:${theme}:${code}</pre>`;
		},
		dispose() {
			highlighter.disposed = true;
		},
	};
	return highlighter;
}

function useHighlighterFactory(highlighter: FakeHighlighter): void {
	mocks.createHighlighter.mockImplementation(async () => highlighter);
}

afterEach(() => {
	vi.useRealTimers();
	mocks.createHighlighter.mockReset();
});

describe("BoundedShikiHighlighter", () => {
	it("reuses one highlighter and loads each requested language once", async () => {
		const first = fakeHighlighter();
		useHighlighterFactory(first);
		const pool = new BoundedShikiHighlighter({ idleDisposeMs: 0 });

		await expect(pool.highlight("a", "ts", "dark")).resolves.toBe("<pre>ts:github-dark-default:a</pre>");
		await expect(pool.highlight("b", "ts", "light")).resolves.toBe("<pre>ts:github-light-default:b</pre>");

		expect(first.loaded).toEqual(["ts"]);
		expect(first.htmlCalls).toHaveLength(2);
		expect(first.disposed).toBe(false);
	});

	it("disposes the highlighter when the language budget is exceeded", async () => {
		const first = fakeHighlighter();
		const second = fakeHighlighter();
		mocks.createHighlighter.mockImplementationOnce(async () => first).mockImplementationOnce(async () => second);
		const pool = new BoundedShikiHighlighter({ maxLanguages: 1, idleDisposeMs: 0 });

		await pool.highlight("one", "ts", "dark");
		await pool.highlight("two", "python", "light");

		expect(first.disposed).toBe(true);
		expect(second.loaded).toEqual(["python"]);
		expect(second.htmlCalls).toEqual([{ code: "two", lang: "python", theme: "github-light-default" }]);
	});

	it("releases the grammar cache after the idle window and recreates on next use", async () => {
		vi.useFakeTimers();
		const first = fakeHighlighter();
		const second = fakeHighlighter();
		mocks.createHighlighter.mockImplementationOnce(async () => first).mockImplementationOnce(async () => second);
		const pool = new BoundedShikiHighlighter({ idleDisposeMs: 1_000 });

		await pool.highlight("one", "ts", "dark");
		expect(first.disposed).toBe(false);
		await vi.advanceTimersByTimeAsync(1_000);
		expect(first.disposed).toBe(true);

		await pool.highlight("two", "ts", "dark");
		expect(second.loaded).toEqual(["ts"]);
		expect(second.htmlCalls).toEqual([{ code: "two", lang: "ts", theme: "github-dark-default" }]);
	});

	it("cancels the pending idle dispose while a new highlight is in flight", async () => {
		vi.useFakeTimers();
		let releaseLanguage = (): void => {};
		const languageGate = new Promise<void>((resolve) => {
			releaseLanguage = resolve;
		});
		let disposed = false;
		const highlighter = {
			async loadLanguage(language: string) {
				if (language === "rust") await languageGate;
			},
			codeToHtml(code: string, { lang, theme }: { readonly lang: string; readonly theme: string }) {
				if (disposed) throw new Error("highlighter disposed while in use");
				return `<pre>${lang}:${theme}:${code}</pre>`;
			},
			dispose() {
				disposed = true;
			},
		};
		mocks.createHighlighter.mockResolvedValue(highlighter);
		const pool = new BoundedShikiHighlighter({ idleDisposeMs: 1_000 });

		await pool.highlight("a", "ts", "dark");
		const pending = pool.highlight("b", "rust", "dark");
		// 上一轮的空闲定时器在第二轮等待语法加载期间到期，不应把高亮器释放掉。
		await vi.advanceTimersByTimeAsync(1_000);
		expect(disposed).toBe(false);
		releaseLanguage();
		await expect(pending).resolves.toBe("<pre>rust:github-dark-default:b</pre>");
		expect(disposed).toBe(false);

		await vi.advanceTimersByTimeAsync(1_000);
		expect(disposed).toBe(true);
	});

	it("keeps the previous highlighter usable when a language fails to load", async () => {
		const first = fakeHighlighter({ failLanguage: "not-a-language" });
		useHighlighterFactory(first);
		const pool = new BoundedShikiHighlighter({ idleDisposeMs: 0 });

		await expect(pool.highlight("x", "not-a-language", "dark")).rejects.toThrow("unknown language");
		await expect(pool.highlight("y", "ts", "dark")).resolves.toBe("<pre>ts:github-dark-default:y</pre>");
		expect(first.disposed).toBe(false);
	});
});

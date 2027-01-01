/**
 * Shiki 的语言语法在加载后会一直驻留高亮器实例，且没有单项卸载接口。
 * 这里用一个小型有界池约束同时保留的语言数量，并在空闲后整体 dispose：
 * 超过上限或长时间没有高亮时释放语法与引擎内存，下次高亮再按需重建。
 */
export interface BoundedShikiHighlighterOptions {
	readonly maxLanguages?: number;
	readonly idleDisposeMs?: number;
	readonly create?: (options: { readonly themes: string[]; readonly langs: string[] }) => Promise<HighlighterLike>;
}

interface HighlighterLike {
	loadLanguage(language: string): Promise<void>;
	codeToHtml(code: string, options: { readonly lang: string; readonly theme: string }): string;
	dispose(): void;
}

const THEMES = ["github-light-default", "github-dark-default"] as const;
const DEFAULT_MAX_LANGUAGES = 8;
const DEFAULT_IDLE_DISPOSE_MS = 60_000;

const createDefaultHighlighter: NonNullable<BoundedShikiHighlighterOptions["create"]> = async (options) => {
	// Shiki 体积大且多数页面首屏不渲染代码高亮，首次真正需要高亮时再加载。
	const { createHighlighter } = await import("shiki");
	return (await createHighlighter({
		themes: [...options.themes],
		langs: [...options.langs],
	} as Parameters<typeof createHighlighter>[0])) as unknown as HighlighterLike;
};

export class BoundedShikiHighlighter {
	private highlighter: HighlighterLike | null = null;
	private languages = new Set<string>();
	private idleTimer: ReturnType<typeof setTimeout> | null = null;
	private queue: Promise<void> = Promise.resolve();
	private readonly maxLanguages: number;
	private readonly idleDisposeMs: number;
	private readonly create: NonNullable<BoundedShikiHighlighterOptions["create"]>;

	constructor(options: BoundedShikiHighlighterOptions = {}) {
		this.maxLanguages = options.maxLanguages ?? DEFAULT_MAX_LANGUAGES;
		this.idleDisposeMs = options.idleDisposeMs ?? DEFAULT_IDLE_DISPOSE_MS;
		this.create = options.create ?? createDefaultHighlighter;
	}

	highlight(code: string, lang: string, theme: "light" | "dark"): Promise<string> {
		// 新的高亮一排队就取消空闲回收：否则定时器可能在等待队列/加载语法期间触发，
		// 把正在使用的高亮器 dispose 掉。
		this.clearIdleDispose();
		const run = async (): Promise<string> => {
			this.clearIdleDispose();
			const language = lang || "text";
			let highlighter = await this.ensureHighlighter();
			if (!this.languages.has(language)) {
				if (this.languages.size >= this.maxLanguages) {
					this.dispose();
					highlighter = await this.ensureHighlighter();
				}
				try {
					await highlighter.loadLanguage(language);
				} catch (error) {
					this.scheduleIdleDispose();
					throw error;
				}
				this.languages.add(language);
			}
			const html = highlighter.codeToHtml(code, {
				lang: language,
				theme: theme === "dark" ? "github-dark-default" : "github-light-default",
			});
			this.scheduleIdleDispose();
			return html;
		};
		const result = this.queue.then(run, run);
		this.queue = result.then(
			() => undefined,
			() => undefined,
		);
		return result;
	}

	dispose(): void {
		if (this.idleTimer !== null) {
			clearTimeout(this.idleTimer);
			this.idleTimer = null;
		}
		const highlighter = this.highlighter;
		this.highlighter = null;
		this.languages = new Set();
		try {
			highlighter?.dispose();
		} catch {
			// Disposal is best-effort; a fresh highlighter is created on next use.
		}
	}

	private async ensureHighlighter(): Promise<HighlighterLike> {
		if (this.highlighter) return this.highlighter;
		const created = await this.create({ themes: [...THEMES], langs: [] });
		if (this.highlighter) {
			created.dispose();
			return this.highlighter;
		}
		this.highlighter = created;
		this.languages = new Set();
		return created;
	}

	private clearIdleDispose(): void {
		if (this.idleTimer === null) return;
		clearTimeout(this.idleTimer);
		this.idleTimer = null;
	}

	private scheduleIdleDispose(): void {
		if (this.idleTimer !== null) clearTimeout(this.idleTimer);
		if (this.idleDisposeMs <= 0) {
			this.idleTimer = null;
			return;
		}
		this.idleTimer = setTimeout(() => {
			this.idleTimer = null;
			this.dispose();
		}, this.idleDisposeMs);
		// Node/Vitest 环境下不因为缓存清理定时器阻止进程退出。
		(this.idleTimer as unknown as { unref?: () => void }).unref?.();
	}
}

const sharedHighlighter = new BoundedShikiHighlighter();

export function highlightCodeToHtml(code: string, lang: string, theme: "light" | "dark"): Promise<string> {
	return sharedHighlighter.highlight(code, lang, theme);
}

export function disposeSharedShikiHighlighter(): void {
	sharedHighlighter.dispose();
}

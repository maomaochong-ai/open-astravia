import type {
	PluginBrowserAction,
	PluginBrowserActionResult,
	PluginBrowserApi,
	PluginBrowserPageState,
	PluginBrowserSnapshot,
	PluginBuiltinBrowserApi,
} from "@astravia-org/plugin-sdk";

export type FarsightBrowserKind = "managed" | "builtin";
export type FarsightSearchEngine = "google" | "bing" | "baidu" | "sogou" | "duckduckgo";

export interface FarsightBrowserContext {
	readonly kind: FarsightBrowserKind;
	readonly url: string;
	readonly title?: string;
	readonly snapshot: string;
}

export interface FarsightBrowserGoal {
	readonly kind: FarsightBrowserKind;
	readonly url?: string;
	readonly query?: string;
	readonly engine?: FarsightSearchEngine;
}

const URL_RE = /https?:\/\/[^\s"'<>]+/i;
const BUILTIN_BROWSER_RE = /(?:内置浏览器|内部浏览器|内置的浏览器|astravia\s*浏览器|builtin\s+browser|internal\s+browser)/i;
const EXTERNAL_BROWSER_RE =
	/(?:外部浏览器|系统浏览器|默认浏览器|谷歌浏览器|google\s+chrome|微软浏览器|microsoft\s+edge|火狐|external\s+browser|system\s+browser|managed\s+browser|chrome|edge|firefox|safari)/i;
const BROWSER_INTENT_RE =
	/(?:浏览器|网页|网站|登录页|搜索页|browser|webpage|web page|website|web site|chrome|edge|firefox|safari)/i;
const NON_BROWSER_SEARCH_RE = /(?:项目|代码|文件|会话|聊天|记录|日志)/;
const SEARCH_HOME_URL = "https://www.bing.com";
const ENGINE_TOKEN_SOURCE =
	"谷歌|google|谷哥|古歌|股歌|百度|baidu|摆渡|白度|必应|bing|币应|毕应|搜狗|sogou|duckduckgo|ddg";
const ENGINE_TOKEN_RE = new RegExp(`(?:${ENGINE_TOKEN_SOURCE})`, "i");
const ENGINE_SEARCH_RE = new RegExp(
	`^(?:(?:用|在|去|打开|使用)\\s*)?(?:(?:外部|默认|系统|内置)?浏览器|谷歌浏览器|google\\s+chrome|chrome|edge|firefox|safari)?\\s*[，,\\s]*(?:在|用|去)?\\s*(${ENGINE_TOKEN_SOURCE})(?:\\s*(?:浏览器|搜索|网页|上|里|中))*\\s*(?:帮我|请)?\\s*(?:搜索一下|搜索|搜一下|搜|查一下|查询|找一下|查|search(?:\\s+for)?)?\\s*(?:一下)?\\s*(.+)$`,
	"iu",
);
const ENGINE_QUICK_SEARCH_RE = new RegExp(`^(${ENGINE_TOKEN_SOURCE})\\s*一下\\s*(.+)$`, "iu");

export function buildBrowserSearchUrl(query: string): string {
	return `https://www.bing.com/search?q=${encodeURIComponent(query)}`;
}

function normalizeSearchEngine(token: string): FarsightSearchEngine {
	const value = token.trim().toLowerCase();
	if (value === "google" || /^(?:谷歌|谷哥|古歌|股歌)$/u.test(value)) return "google";
	if (value === "baidu" || /^(?:百度|摆渡|白度)$/u.test(value)) return "baidu";
	if (value === "sogou" || value === "搜狗") return "sogou";
	if (value === "duckduckgo" || value === "ddg") return "duckduckgo";
	return "bing";
}

export function buildSearchEngineUrl(engine: FarsightSearchEngine, query: string): string {
	const encoded = encodeURIComponent(query);
	switch (engine) {
		case "google":
			return `https://www.google.com/search?q=${encoded}`;
		case "baidu":
			return `https://www.baidu.com/s?wd=${encoded}`;
		case "sogou":
			return `https://www.sogou.com/web?query=${encoded}`;
		case "duckduckgo":
			return `https://duckduckgo.com/?q=${encoded}`;
		default:
			return buildBrowserSearchUrl(query);
	}
}

export function extractBrowserUrl(text: string): string | null {
	return URL_RE.exec(text)?.[0] ?? null;
}

export function isBuiltinBrowserIntent(text: string): boolean {
	return BUILTIN_BROWSER_RE.test(text);
}

export function isExternalBrowserIntent(text: string): boolean {
	return EXTERNAL_BROWSER_RE.test(text);
}

export function isBrowserIntent(text: string): boolean {
	if (extractBrowserUrl(text)) return true;
	if (BUILTIN_BROWSER_RE.test(text) || BROWSER_INTENT_RE.test(text)) return true;
	const search = text.trim().match(/^(?:搜索|搜一下|查一下|搜|search(?:\s+for)?)\s*(.+)$/i);
	return Boolean(search && !NON_BROWSER_SEARCH_RE.test(search[0]));
}

function stripVoicePrefix(raw: string): string {
	return raw
		.trim()
		.replace(/^(?:呃|嗯|额|啊|请|帮我|请帮我|麻烦|能不能|可以|please\s+|can you\s+|could you\s+)+/i, "")
		.replace(/[。！!?？\s]+$/g, "")
		.trim();
}

function cleanQuery(raw: string): string {
	return raw
		.replace(/[\u00a0\u3000]/g, " ")
		.trim()
		.replace(/^["“”'‘’「」『』]+|["“”'‘’「」『』]+$/gu, "")
		.replace(/^[：:，,\s]+/, "")
		.replace(/[，,。.!！?？；;]+$/g, "")
		.replace(/(?:并|然后|接着|顺便|再把).*$/u, "")
		.replace(/\s{2,}/g, " ")
		.trim();
}

/**
 * 识别浏览器相关口语指令并路由到内置浏览器或外部受管浏览器。
 * 明确 URL 时沿用外部受管浏览器（与已有桌面映射一致）；只有泛指的“浏览器/搜索”默认走内置浏览器。
 */
export function parseBrowserGoal(rawText: string): FarsightBrowserGoal | null {
	const text = stripVoicePrefix(rawText);
	if (!text) return null;
	const url = extractBrowserUrl(text);
	const builtin = isBuiltinBrowserIntent(text);
	const external = isExternalBrowserIntent(text);

	// “在谷歌搜索…” / “百度一下…” 等显式搜索引擎指令直接映射为编码后的搜索 URL，
	// 不再落到桌面打字或让模型猜查询词，避免地址栏乱码、错字和慢响应。
	const hasSearchIntent = /一下|搜索|搜一下|搜|查一下|查询|找一下|查|search/i.test(text);
	if (!url && hasSearchIntent && ENGINE_TOKEN_RE.test(text)) {
		const engineMatch = ENGINE_QUICK_SEARCH_RE.exec(text) ?? ENGINE_SEARCH_RE.exec(text);
		if (engineMatch?.[1] && engineMatch[2] !== undefined) {
			const engine = normalizeSearchEngine(engineMatch[1]);
			const query = cleanQuery(engineMatch[2]);
			const kind: FarsightBrowserKind = builtin ? "builtin" : external ? "managed" : "builtin";
			if (query) return { kind, query, engine };
			return { kind, url: buildSearchEngineUrl(engine, "") };
		}
	}

	if (builtin || external) {
		const kind: FarsightBrowserKind = builtin ? "builtin" : "managed";
		if (url) return { kind, url };
		const rest = text
			.replace(BUILTIN_BROWSER_RE, " ")
			.replace(EXTERNAL_BROWSER_RE, " ")
			.replace(/^(?:打开|用|去|在|访问|进入)\s*/u, "")
			.replace(/^[，,:：\s]+/u, "")
			.replace(/^(?:帮我|请)?\s*(?:搜索|搜一下|查一下|搜|打开|访问|进入)\s*/u, "")
			.trim();
		if (!rest) return { kind, url: SEARCH_HOME_URL };
		if (/^https?:\/\//i.test(rest)) return { kind, url: rest };
		const query = cleanQuery(rest);
		return query ? { kind, query } : { kind, url: SEARCH_HOME_URL };
	}

	if (url) return { kind: "managed", url };

	if (/^(?:打开|用|去|在)?\s*浏览器\s*$/u.test(text)) return { kind: "builtin", url: SEARCH_HOME_URL };
	const browserSearch = text.match(/^(?:(?:打开|用|去|在)\s*)?浏览器[，,:\s]*(?:帮我|请)?\s*(?:搜索|搜一下|查一下|搜)\s*(.+)$/iu);
	const genericSearch = text.match(/^(?:帮我|请)?\s*(?:搜索|搜一下|查一下|搜|search(?:\s+for)?)\s*(.+)$/iu);
	const match = browserSearch ?? genericSearch;
	if (match && !NON_BROWSER_SEARCH_RE.test(text)) {
		const query = cleanQuery(match[1] ?? "");
		if (query) return { kind: "builtin", query };
		return { kind: "builtin", url: SEARCH_HOME_URL };
	}
	return null;
}

export function browserGoalUrl(goal: FarsightBrowserGoal): string | undefined {
	if (goal.url) return goal.url;
	if (goal.query) {
		return goal.engine ? buildSearchEngineUrl(goal.engine, goal.query) : buildBrowserSearchUrl(goal.query);
	}
	return undefined;
}

/**
 * Maintains one headed managed browser session for Farsight. Browser automation is lazy:
 * no browser process starts until a goal actually asks for a page or the previous session
 * is being continued. Element refs in snapshots (`@eN`) are passed straight to the host.
 */
export class FarsightBrowserBridge {
	private sessionId: string | null = null;
	private revision: number | undefined;
	private url: string | null = null;

	constructor(
		private readonly browser: PluginBrowserApi | undefined,
		private readonly t: (key: string, params?: Record<string, string | number>) => string,
	) {}

	hasSession(): boolean {
		return this.sessionId !== null;
	}

	get currentUrl(): string | null {
		return this.url;
	}

	async ensure(): Promise<string> {
		if (!this.browser) throw new Error(this.t("companion.browser.unavailable"));
		if (this.sessionId) {
			try {
				const existing = await this.browser.sessions.get(this.sessionId);
				if (existing.status !== "closed") return this.sessionId;
			} catch {
				// Stale session id after a browser crash/reload: create a fresh one below.
			}
			this.sessionId = null;
			this.revision = undefined;
			this.url = null;
		}
		let runtime = await this.browser.runtime.status();
		if (runtime.phase !== "ready") {
			const step = runtime.phase === "browser-missing" ? "browser" : "runtime";
			runtime = await this.browser.runtime.install(step);
		}
		if (runtime.phase !== "ready") {
			throw new Error(
				this.t("companion.browser.runtimeNotReady", {
					status: runtime.message ? `${runtime.phase} · ${runtime.message}` : runtime.phase,
				}),
			);
		}
		const session = await this.browser.sessions.create({
			source: "managed",
			headed: true,
			profile: { type: "ephemeral" },
		});
		this.sessionId = session.id;
		this.revision = undefined;
		this.url = null;
		return session.id;
	}

	async navigate(url: string): Promise<PluginBrowserPageState> {
		if (!this.browser) throw new Error(this.t("companion.browser.unavailable"));
		let lastError: unknown;
		for (let attempt = 0; attempt < 2; attempt += 1) {
			try {
				const sessionId = await this.ensure();
				const page = await this.browser.navigate(sessionId, url);
				if (this.isUnexpectedBlankPage(page.url, url)) {
					const blankError = new Error(this.t("companion.browser.blankPage"));
					blankError.name = "FarsightBrowserBlankPageError";
					throw blankError;
				}
				this.rememberPage(page);
				return page;
			} catch (error) {
				lastError = error;
				// 用户手动关掉受管浏览器的标签页/窗口后，daemon 仍会保留旧 session；
				// strict pin 会返回 tab_gone 或停在 about:blank。丢弃旧会话重开一个再试一次。
				if (attempt === 0 && this.isRecoverableNavigationError(error)) {
					await this.close().catch(() => undefined);
					continue;
				}
				throw error;
			}
		}
		throw lastError instanceof Error ? lastError : new Error(String(lastError));
	}

	private isUnexpectedBlankPage(pageUrl: string | undefined, requestedUrl: string): boolean {
		const current = (pageUrl ?? "").trim().toLowerCase();
		const requested = requestedUrl.trim().toLowerCase();
		return (
			(current === "" || current === "about:blank") &&
			requested !== "" &&
			requested !== "about:blank"
		);
	}

	private isRecoverableNavigationError(error: unknown): boolean {
		if (error instanceof Error && error.name === "FarsightBrowserBlankPageError") return true;
		const message = (error instanceof Error ? error.message : String(error)).toLowerCase();
		return /tab_gone|tab.{0,12}(closed|gone|not found)|target.{0,12}closed|no (?:active )?tab|session.{0,12}(not found|closed)|about:blank/.test(
			message,
		);
	}

	async snapshot(): Promise<FarsightBrowserContext | null> {
		if (!this.browser) return null;
		const sessionId = await this.ensure();
		let snapshot: PluginBrowserSnapshot;
		try {
			snapshot = await this.browser.snapshot(sessionId, { interactiveOnly: true });
		} catch (error) {
			// 标签页被手动关闭后旧会话不可复用：丢弃以便下一次快照重建。
			if (this.isRecoverableNavigationError(error)) await this.close().catch(() => undefined);
			return null;
		}
		let pageText = "";
		if (typeof this.browser.readText === "function") {
			try {
				const readable = await this.browser.readText(sessionId, { maxChars: 6000 });
				pageText = readable.text.trim();
			} catch {
				// 部分页面禁止读取正文时仍保留交互元素快照。
			}
		}
		this.revision = snapshot.revision;
		this.url = snapshot.url;
		return {
			kind: "managed",
			url: snapshot.url,
			...(snapshot.title ? { title: snapshot.title } : {}),
			snapshot: pageText ? `${snapshot.content}\n\nPage text:\n${pageText}` : snapshot.content,
		};
	}

	async act(
		action: PluginBrowserAction,
		options?: { cursorLabel?: string },
	): Promise<{ state: PluginBrowserPageState; output?: string }> {
		const sessionId = await this.ensure();
		if (!this.browser) throw new Error(this.t("companion.browser.unavailable"));
		let result: PluginBrowserActionResult;
		try {
			result = await this.browser.act(sessionId, action, {
				...(this.revision === undefined ? {} : { snapshotRevision: this.revision }),
				...(options?.cursorLabel ? { cursorLabel: options.cursorLabel } : {}),
			});
		} catch (error) {
			// 动作未执行成功时若会话/标签页已失效，重置会话供下一轮重建；不自动重试写入类动作。
			if (this.isRecoverableNavigationError(error)) await this.close().catch(() => undefined);
			throw error;
		}
		this.rememberPage(result);
		return { state: result, ...(result.output ? { output: result.output } : {}) };
	}

	async close(): Promise<void> {
		const sessionId = this.sessionId;
		this.sessionId = null;
		this.revision = undefined;
		this.url = null;
		if (sessionId && this.browser) await this.browser.sessions.close(sessionId).catch(() => undefined);
	}

	private rememberPage(page: PluginBrowserPageState): void {
		this.revision = page.revision;
		this.url = page.url;
	}
}

/** Farsight bridge for the host's built-in browser webview (no external browser process needed). */
export class FarsightBuiltinBrowserBridge {
	private revision: number | undefined;
	private url: string | null = null;

	constructor(
		private readonly builtin: PluginBuiltinBrowserApi | undefined,
		private readonly t: (key: string, params?: Record<string, string | number>) => string,
	) {}

	available(): boolean {
		return Boolean(this.builtin);
	}

	hasSession(): boolean {
		return this.url !== null;
	}

	get currentUrl(): string | null {
		return this.url;
	}

	async open(url: string): Promise<PluginBrowserPageState> {
		if (!this.builtin) throw new Error(this.t("companion.browser.builtinUnavailable"));
		const page = await this.builtin.open(url);
		this.rememberPage(page);
		return page;
	}

	async snapshot(): Promise<FarsightBrowserContext | null> {
		if (!this.builtin) return null;
		try {
			const snapshot = await this.builtin.snapshot({ interactiveOnly: true });
			this.rememberPage(snapshot);
			return {
				kind: "builtin",
				url: snapshot.url,
				...(snapshot.title ? { title: snapshot.title } : {}),
				snapshot: snapshot.content,
			};
		} catch {
			return null;
		}
	}

	async act(
		action: PluginBrowserAction,
		options?: { cursorLabel?: string },
	): Promise<{ state: PluginBrowserPageState; output?: string }> {
		if (!this.builtin) throw new Error(this.t("companion.browser.builtinUnavailable"));
		const result = await this.builtin.act(action, {
			...(this.revision === undefined ? {} : { snapshotRevision: this.revision }),
			...(options?.cursorLabel ? { cursorLabel: options.cursorLabel } : {}),
		});
		this.rememberPage(result);
		return { state: result, ...(result.output ? { output: result.output } : {}) };
	}

	private rememberPage(page: PluginBrowserPageState): void {
		this.revision = page.revision;
		this.url = page.url;
	}
}

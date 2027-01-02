import type { PluginAiApi } from "@astravia-org/plugin-sdk";
import type { FarsightMode } from "./model";

/**
 * 悬浮抽屉里的建议卡片目录，按真实使用场景组织：编码协作、外部应用、内置/外部浏览器
 * 信息检索、屏幕引导与预演。默认首屏用稳定的精选入口，刷新时优先交给模型结合产品定位
 * 与当前上下文生成新指令，模型不可用时回退到扩展场景池。
 */
export interface FarsightSuggestion {
	id: string;
	labelKey: string;
	/** 模型动态生成的建议直接携带文本；为空时按 labelKey 走随包文案。 */
	label?: string;
	icon: string;
	/** 适用模式；省略表示三种模式都适用。 */
	modes?: readonly FarsightMode[];
}

export function suggestionLabel(
	suggestion: FarsightSuggestion,
	t: (key: string) => string,
): string {
	return suggestion.label?.trim() || (suggestion.labelKey ? t(suggestion.labelKey) : "");
}

export type FarsightSuggestionCategory = "agent" | "apps" | "browser" | "guide";

export function suggestionCategory(suggestion: FarsightSuggestion): FarsightSuggestionCategory {
	const id = suggestion.id;
	const text = suggestion.label ?? suggestion.labelKey;
	if (id.startsWith("guide-") || /指引|引导|预演|屏幕概览|guide/i.test(text)) return "guide";
	if (id.includes("browser") || /浏览器|搜索|网页|阅读|browser|web/i.test(text)) return "browser";
	if (
		id.includes("agent") ||
		id.includes("project") ||
		id.includes("follow-up") ||
		/agent|项目|代码|测试|修复|审查|文档|markdown|总结|整理|报告/i.test(text)
	)
		return "agent";
	return "apps";
}

const SUGGESTION_CACHE_KEY = "astravia.farsight.suggestion-deck.v1";
const SUGGESTION_CACHE_TTL_MS = 12 * 60 * 60_000;

export function suggestionContextKey(mode: string, controlTarget: string, locale: string): string {
	return `${mode}:${controlTarget}:${(locale || "zh").slice(0, 2).toLowerCase()}`;
}

export function readCachedSuggestionDeck(contextKey: string, now = Date.now()): FarsightSuggestion[] | null {
	try {
		if (typeof localStorage === "undefined") return null;
		const raw = localStorage.getItem(SUGGESTION_CACHE_KEY);
		if (!raw) return null;
		const parsed = JSON.parse(raw) as { key?: unknown; at?: unknown; items?: unknown };
		if (parsed.key !== contextKey) return null;
		if (typeof parsed.at !== "number" || now - parsed.at > SUGGESTION_CACHE_TTL_MS) return null;
		if (!Array.isArray(parsed.items)) return null;
		const items = parsed.items.filter((item): item is FarsightSuggestion => {
			if (!item || typeof item !== "object") return false;
			const record = item as Record<string, unknown>;
			return typeof record.id === "string" && typeof record.icon === "string" && typeof record.labelKey === "string";
		});
		return items.length > 0 ? items : null;
	} catch {
		return null;
	}
}

export function writeCachedSuggestionDeck(contextKey: string, items: readonly FarsightSuggestion[], now = Date.now()): void {
	try {
		if (typeof localStorage === "undefined") return;
		localStorage.setItem(
			SUGGESTION_CACHE_KEY,
			JSON.stringify({
				key: contextKey,
				at: now,
				items: items.map((item) => ({
					id: item.id,
					labelKey: item.labelKey,
					...(item.label ? { label: item.label } : {}),
					icon: item.icon,
					...(item.modes ? { modes: item.modes } : {}),
				})),
			}),
		);
	} catch {
		// 缓存失败不影响建议卡展示。
	}
}

export function groupSuggestionsByCategory(
	deck: readonly FarsightSuggestion[],
): Array<{ category: FarsightSuggestionCategory; items: FarsightSuggestion[] }> {
	const order: FarsightSuggestionCategory[] = ["agent", "apps", "browser", "guide"];
	const groups = new Map<FarsightSuggestionCategory, FarsightSuggestion[]>();
	for (const suggestion of deck) {
		const category = suggestionCategory(suggestion);
		const list = groups.get(category) ?? [];
		list.push(suggestion);
		groups.set(category, list);
	}
	return order
		.map((category) => ({ category, items: groups.get(category) ?? [] }))
		.filter((group) => group.items.length > 0);
}

export const FARSIGHT_SUGGESTIONS: readonly FarsightSuggestion[] = [
	{
		id: "agent-code-fix",
		labelKey: "capsule.suggestion.agentCodeFix",
		icon: "icon-[tabler--code]",
		modes: ["drive", "dry-run"],
	},
	{
		id: "open-calculator",
		labelKey: "capsule.suggestion.openCalculator",
		icon: "icon-[tabler--calculator]",
		modes: ["drive", "dry-run"],
	},
	{
		id: "builtin-browser-news",
		labelKey: "capsule.suggestion.builtinBrowserNews",
		icon: "icon-[tabler--world]",
		modes: ["drive", "dry-run"],
	},
	{
		id: "external-browser-research",
		labelKey: "capsule.suggestion.externalBrowserResearch",
		icon: "icon-[tabler--search]",
		modes: ["drive", "dry-run"],
	},
	{
		id: "close-notepad",
		labelKey: "capsule.suggestion.closeNotepad",
		icon: "icon-[tabler--x]",
		modes: ["drive", "dry-run"],
	},
	{
		id: "agent-delegate-md",
		labelKey: "capsule.suggestion.agentDelegateMd",
		icon: "icon-[tabler--file-text]",
		modes: ["drive", "dry-run"],
	},
];

/** 刷新后随机抽取的扩展场景池。 */
export const FARSIGHT_SUGGESTION_CATALOG: readonly FarsightSuggestion[] = [
	...FARSIGHT_SUGGESTIONS,
	{
		id: "agent-project-review",
		labelKey: "capsule.suggestion.agentProjectReview",
		icon: "icon-[tabler--git-compare]",
		modes: ["drive", "dry-run"],
	},
	{
		id: "open-notepad",
		labelKey: "capsule.suggestion.openNotepad",
		icon: "icon-[tabler--notebook]",
		modes: ["drive", "dry-run"],
	},
	{
		id: "guide-screen",
		labelKey: "capsule.suggestion.guideScreen",
		icon: "icon-[tabler--eye]",
		modes: ["guide"],
	},
	{
		id: "builtin-browser-compare",
		labelKey: "capsule.suggestion.builtinBrowserCompare",
		icon: "icon-[tabler--scale]",
		modes: ["drive", "dry-run"],
	},
	{
		id: "external-browser-tech",
		labelKey: "capsule.suggestion.externalBrowserTech",
		icon: "icon-[tabler--news]",
		modes: ["drive", "dry-run"],
	},
	{
		id: "guide-current-page",
		labelKey: "capsule.suggestion.guideCurrentPage",
		icon: "icon-[tabler--compass]",
		modes: ["guide"],
	},
	{
		id: "guide-screen-overview",
		labelKey: "capsule.suggestion.guideScreenOverview",
		icon: "icon-[tabler--list-search]",
		modes: ["guide"],
	},
	{
		id: "dry-run-preview",
		labelKey: "capsule.suggestion.dryRunPreview",
		icon: "icon-[tabler--player-play]",
		modes: ["dry-run"],
	},
	{
		id: "project-notes-md",
		labelKey: "capsule.suggestion.projectNotesMd",
		icon: "icon-[tabler--notes]",
		modes: ["drive", "dry-run"],
	},
	{
		id: "follow-up-digest",
		labelKey: "capsule.suggestion.followUpDigest",
		icon: "icon-[tabler--list-check]",
	},
	{
		id: "open-terminal",
		labelKey: "capsule.suggestion.openTerminal",
		icon: "icon-[tabler--terminal-2]",
		modes: ["drive", "dry-run"],
	},
];

export interface FarsightSuggestionContext {
	readonly locale: string;
	readonly mode?: string;
	readonly controlTarget?: string;
	readonly activeGoal?: string | null;
	readonly recentGoals?: readonly string[];
	readonly recentConversation?: readonly string[];
	readonly lastTranscript?: string;
	readonly workspaceName?: string | null;
}

export interface SuggestionGenerationOptions {
	readonly current?: readonly string[];
	readonly seen?: readonly string[];
	readonly count?: number;
	readonly timeoutMs?: number;
}

const SUGGESTION_ICONS = {
	browser: "icon-[tabler--world]",
	browserSearch: "icon-[tabler--search]",
	code: "icon-[tabler--code]",
	app: "icon-[tabler--apps]",
	guide: "icon-[tabler--eye]",
	doc: "icon-[tabler--file-text]",
	terminal: "icon-[tabler--terminal-2]",
	spark: "icon-[tabler--sparkles]",
} as const;

function suggestionIcon(text: string): string {
	if (/(?:内置浏览器|外部浏览器|浏览器|网页|网站|搜索|检索|browser|web)/i.test(text)) {
		return /(?:外部浏览器|external\s+browser|system\s+browser)/i.test(text)
			? SUGGESTION_ICONS.browserSearch
			: SUGGESTION_ICONS.browser;
	}
	if (/(?:终端|terminal|命令行)/i.test(text)) return SUGGESTION_ICONS.terminal;
	if (/(?:让\s*agent|agent|代码|项目|测试|修复|审查|review|code|test)/i.test(text)) {
		return SUGGESTION_ICONS.code;
	}
	if (/(?:屏幕|指引|预演|引导|页面|点击|下一步|screen|guide|dry-run)/i.test(text)) {
		return SUGGESTION_ICONS.guide;
	}
	if (/(?:整理|总结|文档|笔记|markdown|摘要|digest|notes?)/i.test(text)) {
		return SUGGESTION_ICONS.doc;
	}
	if (/(?:打开|open|启动|launch)/i.test(text)) return SUGGESTION_ICONS.app;
	return SUGGESTION_ICONS.spark;
}

function normalizeKey(text: string): string {
	return text
		.toLowerCase()
		.replace(/[\s，。！？、,.!?:：;；"'“”‘’()[\]{}（）【】<>《》-]+/g, "")
		.trim();
}

function hashSuggestion(text: string): string {
	let hash = 2166136261;
	for (let index = 0; index < text.length; index += 1) {
		hash ^= text.charCodeAt(index);
		hash = Math.imul(hash, 16777619);
	}
	return (hash >>> 0).toString(36);
}

function cleanSuggestionLine(raw: string): string {
	return raw
		.replace(/^```[a-z]*\s*/i, "")
		.replace(/```$/i, "")
		.trim()
		.replace(/^(?:[-*•·]\s+|\d{1,2}[.)、:：]\s*)/u, "")
		.replace(/^["'“”‘’]+|["'“”‘’]+$/gu, "")
		.replace(/[。；;]+$/u, "")
		.trim();
}

function looksLikeExplanation(line: string): boolean {
	return /^(?:以下|这里|建议|当然|好的|可以试试|希望|注意|说明|示例|输出|here\s+are|sure|these|note|example)/i.test(
		line,
	);
}

function collectRawCandidates(raw: string): string[] {
	const trimmed = raw.trim();
	if (!trimmed) return [];
	const fenced = trimmed.replace(/^```(?:json)?\s*/i, "").replace(/```$/i, "").trim();
	const arrayStart = fenced.indexOf("[");
	const arrayEnd = fenced.lastIndexOf("]");
	if (arrayStart >= 0 && arrayEnd > arrayStart) {
		try {
			const parsed: unknown = JSON.parse(fenced.slice(arrayStart, arrayEnd + 1));
			if (Array.isArray(parsed)) {
				return parsed.flatMap((item) => {
					if (typeof item === "string") return [item];
					if (item && typeof item === "object") {
						const record = item as Record<string, unknown>;
						const text = record.text ?? record.label ?? record.command ?? record.title;
						if (typeof text === "string") return [text];
					}
					return [];
				});
			}
		} catch {
			// 模型偶尔输出不合法 JSON：继续按行解析。
		}
	}
	return fenced
		.split(/\r?\n/)
		.map((line) => line.trim())
		.filter((line) => line.length > 0);
}

/** 解析模型输出的建议文本，过滤解释行、重复项与过短/过长内容。 */
export function parseGeneratedSuggestions(
	raw: string,
	avoid: readonly string[] = [],
	_count = 6,
): FarsightSuggestion[] {
	const avoidKeys = new Set(avoid.map(normalizeKey).filter(Boolean));
	const seen = new Set<string>();
	const suggestions: FarsightSuggestion[] = [];
	for (const candidate of collectRawCandidates(raw)) {
		const line = cleanSuggestionLine(candidate);
		if (!line || line.length < 2 || line.length > 120) continue;
		if (looksLikeExplanation(line)) continue;
		if (/[{}\[\]]/.test(line)) continue;
		const key = normalizeKey(line);
		if (!key || avoidKeys.has(key) || seen.has(key)) continue;
		seen.add(key);
		suggestions.push({
			id: `ai-${hashSuggestion(line)}-${suggestions.length}`,
			labelKey: "",
			label: line,
			icon: suggestionIcon(line),
		});
		if (suggestions.length >= 6) break;
	}
	return suggestions;
}

export function buildSuggestionPrompt(
	context: FarsightSuggestionContext,
	options: SuggestionGenerationOptions = {},
): { systemPrompt: string; prompt: string } {
	const count = Math.max(3, Math.min(8, options.count ?? 6));
	const language = /^zh/i.test(context.locale)
		? "简体中文"
		: /^en/i.test(context.locale)
			? "English"
			: context.locale || "English";
	const avoid = [...(options.current ?? []), ...(options.seen ?? [])]
		.map((item) => item.trim())
		.filter(Boolean);
	const items = (values: readonly string[] | undefined): string =>
		(values ?? []).map((value) => value.trim()).filter(Boolean).slice(0, 5).join("；") || "（无）";
	const mode = context.mode === "guide" ? "guide" : context.mode === "dry-run" ? "dry-run" : "drive";
	const modeRequirement =
		mode === "guide"
			? "2. 当前为仅指引模式：只能生成查看当前屏幕、解释下一步、只读指引或整理屏幕文字类指令；不要生成打开应用、浏览器搜索、点击/输入/执行动作或委派 Agent 的指令。"
			: mode === "dry-run"
				? "2. 当前为预演模式：每条都会先展示确认再执行；覆盖编码/项目、外部应用、浏览器、屏幕预演、文档整理等场景，不要生成「先不要执行」这类口头指令。"
				: "2. 覆盖不同能力场景：至少包含一条让 Agent 做编码/项目任务、一条打开外部应用、一条内置浏览器检索或总结、一条外部浏览器查资料、一条屏幕指引、一条整理屏幕或文档。";
	const systemPrompt = [
		"你是 Astravia 桌面助手「千里眼（Farsight）」的体验建议策划。",
		"千里眼是悬浮在桌面上的语音/文字屏幕操控伴侣，能：",
		"- 观察当前窗口元素与屏幕文字，按指令点击、输入、滚动或跨应用操作；",
		"- 在「自动执行 / 仅指引 / 预演」三种模式下工作；",
		"- 使用 Astravia 内置浏览器或外部受管浏览器打开网页、搜索并总结页面；",
		"- 把编码、文档整理、项目审查等复杂任务委派给宿主 Agent 会话；",
		"- 打开系统应用，整理屏幕内容为 Markdown 或摘要。",
		"请根据产品定位和给定上下文，生成全新的「试试这样说」案例卡片。",
	].join("\n");
	const prompt = [
		`输出语言：${language}`,
		`需要生成 ${count} 条，并且每条都能直接被千里眼当作语音/文字指令执行。`,
		"硬性要求：",
		"1. 每条 8-26 个汉字（英文不超过 70 个字符），口语化、具体、有画面感；不要编号、引号或解释。",
		modeRequirement,
		"3. 必须符合千里眼能力边界：不要生成闲聊问答、写诗、知识百科、需要虚构账号/私有数据的任务；不要建议它做它做不到的事。",
		"4. 不要与「当前展示」或「最近展示」中的指令重复，也不要用同义改写重复同一场景。",
		"5. 只输出一个 JSON 字符串数组，例如 [\"指令一\", \"指令二\"]，不要输出 Markdown 代码块或额外说明。",
		"",
		"当前上下文：",
		`- 当前模式：${context.mode ?? "drive"}`,
		`- 操控目标：${context.controlTarget ?? "own-window"}`,
		`- 工作区：${context.workspaceName?.trim() || "默认对话"}`,
		`- 正在执行：${context.activeGoal?.trim() || "（无）"}`,
		`- 最近任务：${items(context.recentGoals)}`,
		`- 最近对话：${items(context.recentConversation)}`,
		`- 最近转写：${context.lastTranscript?.trim() || "（无）"}`,
		`- 当前展示：${items(options.current)}`,
		`- 最近展示（避免重复）：${items(avoid)}`,
	].join("\n");
	return { systemPrompt, prompt };
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T | null> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	const timeout = new Promise<null>((resolve) => {
		timer = setTimeout(() => resolve(null), timeoutMs);
	});
	return Promise.race([promise, timeout]).finally(() => {
		if (timer !== undefined) clearTimeout(timer);
	});
}

/** 调用宿主/本地模型生成建议卡；失败、超时或结果不足时返回 null，由调用方回退到场景池。 */
export async function generateSuggestionsWithAi(
	ai: PluginAiApi | undefined,
	context: FarsightSuggestionContext,
	options: SuggestionGenerationOptions = {},
): Promise<FarsightSuggestion[] | null> {
	if (!ai?.complete) return null;
	const { systemPrompt, prompt } = buildSuggestionPrompt(context, options);
	const avoid = [...(options.current ?? []), ...(options.seen ?? [])];
	try {
		const result = await withTimeout(
			ai.complete({
				systemPrompt,
				prompt,
				temperature: 0.85,
				maxTokens: 800,
			}),
			options.timeoutMs ?? 8_000,
		);
		if (!result?.text?.trim()) return null;
		let parsed = parseGeneratedSuggestions(result.text, avoid, options.count ?? 6);
		if (context.mode === "guide") parsed = parsed.filter((item) => isGuideSafeSuggestion(suggestionLabel(item, (key) => key)));
		return parsed.length >= 2 ? parsed.slice(0, options.count ?? 6) : null;
	} catch {
		return null;
	}
}

function isGuideSafeSuggestion(text: string): boolean {
	if (/^(?:只指引|只看|只告诉|不要点|不要执行|别点)/u.test(text)) return true;
	return !/(?:打开|启动|关闭|退出|点击|点一下|输入|键入|填写|搜索|搜一下|查一下|用.{0,8}浏览器|让\s*agent|交给\s*agent|委派|运行|执行|删除|保存到|新建|切换|滚动|整理成.{0,8}文件)/iu.test(
		text,
	);
}

/** 一条建议是否适合当前模式：内置卡片按 modes 过滤，模型卡在仅指引模式按语义再兜底。 */
export function isSuggestionCompatible(
	suggestion: FarsightSuggestion,
	mode: FarsightMode,
	translate: (key: string) => string = (key) => key,
): boolean {
	if (suggestion.modes) return suggestion.modes.includes(mode);
	if (mode === "guide" && suggestion.label) return isGuideSafeSuggestion(suggestion.label);
	if (mode === "guide" && suggestion.labelKey) return isGuideSafeSuggestion(translate(suggestion.labelKey));
	return true;
}

export function filterSuggestionsForMode(
	suggestions: readonly FarsightSuggestion[],
	mode: FarsightMode,
	translate: (key: string) => string = (key) => key,
): FarsightSuggestion[] {
	return suggestions.filter((item) => isSuggestionCompatible(item, mode, translate));
}

/** 从场景池随机抽一组建议卡；优先避开当前这一批，保证刷新后有变化。 */
export function pickSuggestionDeck(
	catalog: readonly FarsightSuggestion[],
	random: () => number = Math.random,
	avoidIds: readonly string[] = [],
	count = 6,
	mode?: FarsightMode,
): FarsightSuggestion[] {
	const compatible = mode ? filterSuggestionsForMode(catalog, mode) : catalog;
	const pool = [...(compatible.length > 0 ? compatible : catalog)];
	for (let index = pool.length - 1; index > 0; index -= 1) {
		const sample = Math.max(0, Math.min(0.999999, random()));
		const swap = Math.floor(sample * (index + 1));
		[pool[index], pool[swap]] = [pool[swap]!, pool[index]!];
	}
	const avoid = new Set(avoidIds);
	const ordered = [...pool.filter((item) => !avoid.has(item.id)), ...pool.filter((item) => avoid.has(item.id))];
	return ordered.slice(0, Math.max(1, Math.min(count, ordered.length)));
}

/** 建议卡按数量均匀排布：少量卡片同一行，其余两列；奇数时最后一张占满整行，避免右侧空出无用空间。 */
export function suggestionGridLayout(count: number): { columns: number; fullRow: ReadonlySet<number> } {
	const safe = Math.max(1, count);
	if (safe <= 3) return { columns: safe, fullRow: new Set() };
	const fullRow = new Set<number>();
	if (safe % 2 === 1) fullRow.add(safe - 1);
	return { columns: 2, fullRow };
}

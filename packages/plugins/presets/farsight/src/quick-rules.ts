import type { PluginDesktopElement as DesktopElement } from "@astravia-org/plugin-sdk";
import { type FarsightCommand, GUIDE_SAFE_VERBS } from "./commands";
import { matchInstantCommand } from "./instant-commands";
import type { FarsightMode } from "./model";

export interface QuickRuleMatch {
	commands: FarsightCommand[];
	reply: string;
	/** 外部链接打开（不经过桌面动作）。 */
	openUrl?: string;
}

/** 子句连接词：中英文顺序连接词与分句标点。 */
const CLAUSE_SEPARATOR_RE =
	/[，,；;]?\s*(?:(?:然后|接着|随后|之后|并且|同时)\s*|\b(?:and\s+then|after\s+that|then|next)\b\s*)|[，,；;]\s*(?:再\s*)?/i;

function isZh(locale: string): boolean {
	return !locale || locale.toLowerCase().startsWith("zh");
}

function normalizeClause(raw: string): string {
	return raw
		.trim()
		.replace(/[。！!.,，；;？?\s]+$/g, "")
		.trim();
}

/** 按连接词把一句话拆成顺序子句；单句返回只含自身的一项。 */
export function splitQuickClauses(rawText: string): string[] {
	return rawText
		.split(CLAUSE_SEPARATOR_RE)
		.map((clause) => normalizeClause(clause))
		.filter((clause) => clause.length > 0);
}

function findElement(elements: readonly DesktopElement[], names: readonly string[]): DesktopElement | undefined {
	const lowercase = names.map((name) => name.toLowerCase());
	return elements.find((element) => {
		const label = (element.name ?? "").trim().toLowerCase();
		return label.length > 0 && lowercase.some((name) => label === name || label.includes(name));
	});
}

function clickElement(element: DesktopElement, zh: boolean, mode: FarsightMode): FarsightCommand {
	const label = zh ? `点击「${element.name ?? "元素"}」` : `Click "${element.name ?? "element"}"`;
	if (mode === "guide") {
		return { verb: "guide_point", elementId: element.n, raw: `point #${element.n}`, label };
	}
	return { verb: "el_click", elementId: element.n, raw: `press #${element.n}`, label };
}

const CLICK_RULES: Array<{ pattern: RegExp; names: readonly string[]; replyZh: string; replyEn: string }> = [
	{ pattern: /^(?:发送|发送消息|发送出去)$/i, names: ["发送", "Send"], replyZh: "已发送。", replyEn: "Sent." },
	{ pattern: /^(?:停止|中止|停止生成|stop)$/i, names: ["停止", "Stop"], replyZh: "已停止。", replyEn: "Stopped." },
	{ pattern: /^(?:打开设置|设置|settings)$/i, names: ["设置", "Settings"], replyZh: "已打开设置。", replyEn: "Opened settings." },
	{
		pattern: /^(?:新建会话|新建对话|新会话|新对话|新聊天|new\s+chat)$/i,
		names: ["新建会话", "新建对话", "新会话", "新对话", "New chat", "新建"],
		replyZh: "已新建会话。",
		replyEn: "Started a new chat.",
	},
	{ pattern: /^(?:重新生成|重新执行|再生成一次|regenerate)$/i, names: ["重新生成", "Regenerate"], replyZh: "已重新生成。", replyEn: "Regenerated." },
	{ pattern: /^(?:项目|项目列表|全部项目|projects)$/i, names: ["项目", "全部项目", "项目列表", "Projects"], replyZh: "已打开项目列表。", replyEn: "Opened projects." },
	{ pattern: /^(?:回到首页|主页|首页|home)$/i, names: ["首页", "Home"], replyZh: "已回到首页。", replyEn: "Opened Home." },
	{ pattern: /^(?:收起|收起胶囊|collapse)$/i, names: ["收起", "Collapse"], replyZh: "已收起。", replyEn: "Collapsed." },
	{ pattern: /^(?:展开|展开胶囊|expand)$/i, names: ["展开", "Expand"], replyZh: "已展开。", replyEn: "Expanded." },
	{ pattern: /^(?:返回|回去|back)$/i, names: ["返回", "Back"], replyZh: "已返回。", replyEn: "Went back." },
	{ pattern: /^(?:重试|再试一次|retry)$/i, names: ["重试", "Retry"], replyZh: "已重试。", replyEn: "Retried." },
	{ pattern: /^(?:关闭|关掉|close)$/i, names: ["关闭", "Close"], replyZh: "已关闭。", replyEn: "Closed." },
	{
		pattern: /^(?:本地模型库|模型库|models?)$/i,
		names: ["模型库", "本地模型库", "Models"],
		replyZh: "已打开本地模型库。",
		replyEn: "Opened the local model library.",
	},
];

function matchClause(
	text: string,
	elements: readonly DesktopElement[],
	locale: string,
	mode: FarsightMode,
): QuickRuleMatch | null {
	const zh = isZh(locale);

	const stopAndSend = text.match(
		/^(?:停止生成|取消生成|停止|停一下|停掉|停|先停|别生成了|中止|终止|打断)[，,\s]+(?!(?:然后|接着|随后|之后|并且|同时))(?:(?:改成|换成|重发|重新写|改为|帮我改成)\s*)?(.{2,})$/,
	);
	if (stopAndSend && mode !== "guide") {
		const prompt = stopAndSend[1].trim();
		if (prompt) {
			return {
				commands: [
					{
						verb: "agent_restart",
						text: prompt,
						raw: `restart agent "${prompt}"`,
						label: zh ? `打断并重发：${prompt.slice(0, 12)}` : `Restart agent with: ${prompt.slice(0, 12)}`,
					},
				],
				reply: zh ? "已中止旧任务并重发新要求。" : "Stopped the old task and resent the new request.",
			};
		}
	}

	const agentSend =
		text.match(/^(?:让|叫|给|向)?\s*(?:agent|助手|ai)\s*(?:帮我|去|发消息|发送|发一句|发)?[:：，,\s]*(.{2,})$/i) ??
		text.match(/^(?:tell|ask)\s+(?:the\s+)?(?:agent|assistant|ai)\s+(?:to\s+)?(.{2,})$/i);
	if (agentSend && mode !== "guide") {
		const prompt = agentSend[1].trim();
		if (prompt && !/^(?:停|停止|中止|关闭|收起|打开|展开)$/.test(prompt)) {
			return {
				commands: [
					{
						verb: "agent_send",
						text: prompt,
						raw: `agent "${prompt}"`,
						label: zh ? `发给 Agent：${prompt.slice(0, 12)}` : `Send to agent: ${prompt.slice(0, 12)}`,
					},
				],
				reply: zh ? "已发给 Agent 开始执行。" : "Sent to the agent.",
			};
		}
	}

	const search = text.match(/^(?:搜索|搜一下|百度一下|search(?:\s+for)?)\s+(.+)$/i);
	if (search) {
		if (mode === "guide") return null;
		const query = search[1].trim();
		if (!query) return null;
		const url = `https://www.bing.com/search?q=${encodeURIComponent(query)}`;
		return {
			commands: [{ verb: "open_os", target: url, raw: `open "${url}"`, label: zh ? `搜索 ${query}` : `Search ${query}` }],
			reply: zh ? `正在搜索「${query}」。` : `Searching for "${query}".`,
			openUrl: url,
		};
	}

	const openUrl = text.match(/^(?:打开|访问|open)\s+(https?:\/\/\S+)$/i);
	if (openUrl) {
		if (mode === "guide") return null;
		const url = openUrl[1];
		return {
			commands: [{ verb: "open_os", target: url, raw: `open "${url}"`, label: zh ? "打开链接" : "Open link" }],
			reply: zh ? "正在打开链接。" : "Opening the link.",
			openUrl: url,
		};
	}

	for (const rule of CLICK_RULES) {
		if (!rule.pattern.test(text)) continue;
		const element = findElement(elements, rule.names);
		if (!element) return null;
		return { commands: [clickElement(element, zh, mode)], reply: zh ? rule.replyZh : rule.replyEn };
	}

	const genericClick = text.match(/^(?:点击|点一下|点开|按一下|click)\s*(.{1,24})$/i);
	if (genericClick) {
		const targetName = genericClick[1].trim().replace(/^[「『"'“]|[」』"'”]$/g, "");
		const element = findElement(elements, [targetName]);
		if (element) {
			return {
				commands: [clickElement(element, zh, mode)],
				reply: zh ? `已点击「${element.name ?? targetName}」。` : `Clicked "${element.name ?? targetName}".`,
			};
		}
	}

	const typeIn = text.match(/^(?:在|往)(.+?)(?:里|中)?(?:输入|填写|写入)\s*(.+)$/);
	if (typeIn) {
		const target = findElement(elements, [typeIn[1].trim()]);
		if (target) {
			const label = zh ? `输入到「${target.name ?? target.role}」` : "Type";
			const command: FarsightCommand =
				mode === "guide"
					? { verb: "guide_point", elementId: target.n, raw: `point #${target.n}`, label }
					: { verb: "el_type", elementId: target.n, text: typeIn[2].trim(), raw: `type #${target.n}`, label };
			return { commands: [command], reply: zh ? "已输入。" : "Typed." };
		}
	}

	const focusedType = text.match(/^(?:输入|键入|type)\s+(.+)$/i);
	if (focusedType && mode !== "guide") {
		const content = focusedType[1].trim().replace(/^["“']|["”']$/g, "").trim();
		if (content) {
			return {
				commands: [{ verb: "type", text: content, raw: `type "${content}"`, label: zh ? "输入文本" : "Type text" }],
				reply: zh ? "已输入。" : "Typed.",
			};
		}
	}
	return null;
}

/**
 * 快速规则（0ms、正则）：把高频动作词汇映射到 Astravia 的自有元素。
 * 支持按连接词拆成顺序子句；Guide 模式只输出只读引导指令，不产生点击或滚动。
 * 单句找不到目标或任一子句无法匹配时返回 null 交给规划器。
 */
export function matchQuickRule(
	rawText: string,
	elements: readonly DesktopElement[],
	locale: string,
	mode: FarsightMode = "drive",
): QuickRuleMatch | null {
	const text = normalizeClause(rawText);
	if (!text) return null;

	const single = matchClause(text, elements, locale, mode);
	if (single) {
		if (mode !== "guide" || single.commands.every((command) => GUIDE_SAFE_VERBS.has(command.verb))) return single;
		return null;
	}

	const clauses = splitQuickClauses(text);
	if (clauses.length < 2) return null;

	const commands: FarsightCommand[] = [];
	const replies: string[] = [];
	for (const clause of clauses) {
		const instant = matchInstantCommand(clause, mode, locale);
		const match = instant ? { commands: instant.commands, reply: instant.reply } : matchClause(clause, elements, locale, mode);
		if (!match || match.commands.length === 0) return null;
		commands.push(...match.commands);
		replies.push(match.reply);
	}
	if (mode === "guide" && commands.some((command) => !GUIDE_SAFE_VERBS.has(command.verb))) return null;
	return { commands, reply: replies.join(" ") };
}

import type { PluginDesktopElement as DesktopElement } from "@astravia-org/plugin-sdk";
import { browserGoalUrl, parseBrowserGoal } from "./browser-session";
import { type FarsightCommand, GUIDE_SAFE_VERBS } from "./commands";
import { matchInstantCommand } from "./instant-commands";
import type { FarsightMode } from "./model";

export interface QuickRuleMatch {
	commands: FarsightCommand[];
	reply: string;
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
	const exact = elements.find((element) => {
		const label = (element.name ?? "").trim().toLowerCase();
		return label.length > 0 && lowercase.some((name) => label === name);
	});
	if (exact) return exact;
	return elements.find((element) => {
		const label = (element.name ?? "").trim().toLowerCase();
		return label.length > 0 && lowercase.some((name) => label.includes(name));
	});
}

function clickElement(element: DesktopElement, zh: boolean, mode: FarsightMode): FarsightCommand {
	const label = zh ? `点击「${element.name ?? "元素"}」` : `Click "${element.name ?? "element"}"`;
	if (mode === "guide") {
		return { verb: "guide_point", elementId: element.n, raw: `point #${element.n}`, label };
	}
	return { verb: "el_click", elementId: element.n, raw: `press #${element.n}`, label };
}

const APP_NAME_ALIASES: Readonly<Record<string, string>> = {
	微信: "微信",
	wechat: "微信",
	飞书: "飞书",
	lark: "Lark",
	dingtalk: "钉钉",
	钉钉: "钉钉",
	企业微信: "企业微信",
	telegram: "Telegram",
	slack: "Slack",
	discord: "Discord",
	spotify: "Spotify",
	网易云音乐: "网易云音乐",
	vscode: "Visual Studio Code",
	"vs code": "Visual Studio Code",
	"visual studio code": "Visual Studio Code",
	访达: "Finder",
	finder: "Finder",
	备忘录: "Notes",
	notes: "Notes",
	终端: "Terminal",
	terminal: "Terminal",
	剪映: "剪映",
	capcut: "CapCut",
	计算器: "Calculator",
	calculator: "Calculator",
	日历: "Calendar",
	calendar: "Calendar",
	邮件: "Mail",
	mail: "Mail",
	音乐: "Music",
	music: "Music",
	照片: "Photos",
	photos: "Photos",
	记事本: "Notepad",
	notepad: "Notepad",
	画图: "Paint",
	paint: "Paint",
	系统设置: "System Settings",
	"system settings": "System Settings",
	chrome: "Chrome",
	谷歌浏览器: "Chrome",
	edge: "Edge",
	firefox: "Firefox",
	火狐: "Firefox",
};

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

	if (/^(?:停一下|停一下手|停止|停掉|停|中止|终止|打断|取消生成)(?:[，,\s]*(?:中止|停止|取消)?\s*(?:当前)?(?:agent|助手|执行|任务|生成))*$/i.test(text)) {
		return {
			commands: [{ verb: "agent_stop", raw: "agent stop", label: zh ? "中止 Agent" : "Stop agent" }],
			reply: zh ? "已请求中止当前 Agent。" : "Asked the agent to stop.",
		};
	}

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

	// 宿主的内部应用动作：不依赖元素表，直接走宿主 API，避免“设置/活动面板”同名元素点错。
	if (/^(?:打开|进入|显示|展开|open|show)?\s*(?:千里眼设置|farsight\s*设置|farsight\s*settings?|千里眼设置页)$/i.test(text)) {
		return {
			commands: [{ verb: "ui_settings", raw: "ui_settings", label: zh ? "打开千里眼设置" : "Open Farsight settings" }],
			reply: zh ? "已打开千里眼设置。" : "Opened Farsight settings.",
		};
	}
	if (/^(?:打开|进入|显示|展开|open|show)?\s*(?:活动面板|千里眼面板|activity\s*panel)$/i.test(text)) {
		return {
			commands: [{ verb: "ui_activity", raw: "ui_activity", label: zh ? "打开活动面板" : "Open activity panel" }],
			reply: zh ? "已打开活动面板。" : "Opened the activity panel.",
		};
	}

	// 关闭/退出外部应用：直接调用宿主按名称关闭窗口，不靠猜坐标点关闭按钮或先打开应用。
	const closeApp = text.match(/^(?:关闭|关掉|退出|关|结束|quit|close|exit)\s*(.+)$/i);
	if (closeApp) {
		const rawName = closeApp[1]!.trim().replace(/^[「『"'“]|[」』"'”]$/g, "").trim();
		if (
			rawName &&
			rawName.length <= 32 &&
			!/^(?:设置|千里眼设置|活动面板|窗口|当前窗口|弹窗|对话框|页面|标签页|标签|浏览器|会话|对话|应用|程序|这个|它|所有|全部)$/u.test(
				rawName,
			)
		) {
			const key = rawName.toLowerCase().replace(/\s+/g, " ");
			const appName = APP_NAME_ALIASES[key] ?? rawName;
			return {
				commands: [
					{
						verb: "close_os",
						target: appName,
						raw: `close "${appName}"`,
						label: zh ? `关闭 ${appName}` : `Close ${appName}`,
					},
				],
				reply: zh ? `正在关闭「${appName}」。` : `Closing ${appName}.`,
			};
		}
	}

	// 浏览器搜索/打开：内置浏览器与外部受管浏览器都走确定性 URL，不等模型。
	const browserGoal = parseBrowserGoal(text);
	if (browserGoal && (browserGoal.kind === "builtin" || browserGoal.kind === "managed")) {
		const followUp =
			/(?:点击|点一下|点开|输入|填写|按键|选择|勾选|然后|接着|之后|并|总结|整理|分析|告诉|回答|说明|click|type|fill|press|select|then|summarize|summary|explain|analyze|report)/i.test(
				text,
			);
		const searchOnly = Boolean(browserGoal.query) && !followUp;
		if (!followUp || searchOnly) {
			const url = browserGoalUrl(browserGoal);
			if (url) {
				const builtin = browserGoal.kind === "builtin";
				const verb = builtin ? "builtin_open" : "browser_open";
				const label = builtin
					? zh ? `内置浏览器打开 ${url.slice(0, 40)}` : `Open in built-in browser ${url.slice(0, 40)}`
					: zh ? `外部浏览器打开 ${url.slice(0, 40)}` : `Open in external browser ${url.slice(0, 40)}`;
				return {
					commands: [{ verb, target: url, raw: `${verb} "${url}"`, label }],
					reply: browserGoal.query
						? zh
							? `正在${builtin ? "内置" : "外部"}浏览器搜索「${browserGoal.query.slice(0, 16)}」。`
							: `Searching the ${builtin ? "built-in" : "external"} browser for "${browserGoal.query.slice(0, 16)}".`
						: zh
							? `正在${builtin ? "内置" : "外部"}浏览器打开页面。`
							: `Opening the page in the ${builtin ? "built-in" : "external"} browser.`,
				};
			}
		}
	}

	// 常用外部应用：别名归一后直接交给系统启动器。
	const externalApp = text.match(
		/^(?:打开|启动|切到|open)\s*(微信|wechat|飞书|lark|dingtalk|钉钉|企业微信|telegram|slack|discord|spotify|网易云音乐|vscode|vs\s*code|visual\s*studio\s*code|访达|finder|备忘录|notes|终端|terminal|剪映|capcut|计算器|calculator|日历|calendar|邮件|mail|音乐|music|照片|photos|记事本|notepad|画图|paint|系统设置|system\s*settings)$/i,
	);
	if (externalApp) {
		const key = externalApp[1]!.trim().toLowerCase().replace(/\s+/g, " ");
		const appName = APP_NAME_ALIASES[key] ?? externalApp[1]!.trim();
		const isSystemSettings = key === "系统设置" || key === "system settings";
		return {
			commands: isSystemSettings && zh
				? [{ verb: "ui_settings", raw: "ui_settings", label: "打开设置" }]
				: [{ verb: "open_os", target: appName, raw: `open "${appName}"`, label: zh ? `打开 ${appName}` : `Open ${appName}` }],
			reply: zh ? `正在打开「${appName}」。` : `Opening ${appName}.`,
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

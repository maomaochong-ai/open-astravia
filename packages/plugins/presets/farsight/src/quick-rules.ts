import type { PluginDesktopElement as DesktopElement } from "@astravia-org/plugin-sdk";
import type { FarsightCommand } from "./commands";

export interface QuickRuleMatch {
	commands: FarsightCommand[];
	reply: string;
	/** 外部链接打开（不经过桌面动作）。 */
	openUrl?: string;
}

function findElement(elements: readonly DesktopElement[], names: readonly string[]): DesktopElement | undefined {
	const lowercase = names.map((name) => name.toLowerCase());
	return elements.find((element) => {
		const label = (element.name ?? "").trim().toLowerCase();
		return label.length > 0 && lowercase.some((name) => label === name || label.includes(name));
	});
}

function clickElement(element: DesktopElement, zh: boolean): FarsightCommand {
	return {
		verb: "el_click",
		elementId: element.n,
		raw: `press #${element.n}`,
		label: zh ? `点击「${element.name ?? "元素"}」` : `Click "${element.name ?? "element"}"`,
	};
}

/**
 * 快速规则（0ms、正则）：把高频动作词汇映射到 Astravia 的自有元素。
 * 只在自有窗口元素表里命中；找不到目标时返回 null 交给规划器。
 */
export function matchQuickRule(
	rawText: string,
	elements: readonly DesktopElement[],
	locale: string,
): QuickRuleMatch | null {
	const text = rawText.trim().replace(/[。！!.,，？?\s]+$/g, "");
	if (!text) return null;
	const zh = !locale || locale.toLowerCase().startsWith("zh");

	const search = text.match(/^(?:搜索|搜一下|百度一下|search(?:\s+for)?)\s+(.+)$/i);
	if (search) {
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
		const url = openUrl[1];
		return {
			commands: [{ verb: "open_os", target: url, raw: `open "${url}"`, label: zh ? "打开链接" : "Open link" }],
			reply: zh ? "正在打开链接。" : "Opening the link.",
			openUrl: url,
		};
	}

	const clickRules: Array<{ pattern: RegExp; names: readonly string[]; replyZh: string; replyEn: string }> = [
		{ pattern: /^(?:发送|发送消息|发送出去)$/i, names: ["发送", "Send"], replyZh: "已发送。", replyEn: "Sent." },
		{ pattern: /^(?:停止|中止|停止生成|stop)$/i, names: ["停止", "Stop"], replyZh: "已停止。", replyEn: "Stopped." },
		{ pattern: /^(?:打开设置|设置|settings)$/i, names: ["设置", "Settings"], replyZh: "已打开设置。", replyEn: "Opened settings." },
		{ pattern: /^(?:新建会话|新会话|新聊天|new\s+chat)$/i, names: ["新建会话", "新会话", "New chat", "新建"], replyZh: "已新建会话。", replyEn: "Started a new chat." },
		{ pattern: /^(?:回到首页|主页|首页|home)$/i, names: ["首页", "Home"], replyZh: "已回到首页。", replyEn: "Opened Home." },
	];
	for (const rule of clickRules) {
		if (!rule.pattern.test(text)) continue;
		const element = findElement(elements, rule.names);
		if (!element) return null;
		return { commands: [clickElement(element, zh)], reply: zh ? rule.replyZh : rule.replyEn };
	}

	const typeIn = text.match(/^(?:在|往)(.+?)(?:里|中)?(?:输入|填写|写入)\s*(.+)$/);
	if (typeIn) {
		const target = findElement(elements, [typeIn[1].trim()]);
		if (target) {
			return {
				commands: [{ verb: "el_type", elementId: target.n, text: typeIn[2].trim(), raw: `type #${target.n}`, label: zh ? `输入到「${target.name ?? target.role}」` : "Type" }],
				reply: zh ? "已输入。" : "Typed.",
			};
		}
	}
	return null;
}

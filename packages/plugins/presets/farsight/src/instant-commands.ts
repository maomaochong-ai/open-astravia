import type { FarsightCommand } from "./commands";
import type { FarsightMode } from "./model";

const REPEAT_WINDOW_MS = 15_000;
const TASKY_RE = /(?:然后|并且|接着|顺便|但是|不过|如果|把|让|给|[,，;；!?！？])/;

const APP_NAMES = [
	"飞书",
	"lark",
	"feishu",
	"chrome",
	"谷歌浏览器",
	"google chrome",
	"edge",
	"firefox",
	"safari",
	"finder",
	"访达",
	"备忘录",
	"notes",
	"终端",
	"terminal",
	"微信",
	"wechat",
	"企业微信",
	"钉钉",
	"dingtalk",
	"qq",
	"剪映",
	"capcut",
	"系统设置",
	"system settings",
	"settings",
	"计算器",
	"calculator",
	"日历",
	"calendar",
	"邮件",
	"mail",
	"提醒事项",
	"reminders",
	"音乐",
	"music",
	"照片",
	"photos",
	"预览",
	"preview",
	"活动监视器",
	"activity monitor",
	"vscode",
	"visual studio code",
	"obsidian",
	"notion",
	"figma",
	"postman",
	"spotify",
];

export interface InstantMatch {
	commands: FarsightCommand[];
	reply: string;
}

let lastInstant: { at: number; cmds: FarsightCommand[]; summary: string } | null = null;

export function resetInstantRepeat(): void {
	lastInstant = null;
}

function isZh(locale: string): boolean {
	return !locale || locale.toLowerCase().startsWith("zh");
}

function stripPolitePrefix(raw: string): string {
	return raw
		.trim()
		.replace(/^(?:呃|嗯|额|啊|请|帮我|请帮我|麻烦|能不能|可以|please\s+|can you\s+|could you\s+)+/i, "")
		.replace(/[。！!.,，？?\s]+$/g, "")
		.trim();
}

/** 即时指令（<1ms、零模型）：严格无歧义的视口/编辑原语，拒绝多子句。 */
export function matchInstantCommand(
	rawText: string,
	mode: FarsightMode,
	locale: string,
	now = Date.now(),
): InstantMatch | null {
	if (mode === "guide") return null;
	const text = stripPolitePrefix(rawText);
	if (!text || text.length > 24 || TASKY_RE.test(text)) return null;
	const zh = isZh(locale);
	const record = (commands: FarsightCommand[], reply: string): InstantMatch => {
		lastInstant = { at: now, cmds: commands, summary: reply };
		return { commands, reply };
	};

	if (/^(?:放大|放大一点|放大一下|放大画布|拉近|拉近一点|zoom\s+in)$/i.test(text)) {
		return record([{ verb: "key", combo: "cmd+=", raw: "press cmd+=", label: zh ? "放大" : "Zoom in" }], zh ? "已放大。" : "Zoomed in.");
	}
	if (/^(?:缩小|缩小一点|缩小一下|缩小画布|拉远|拉远一点|zoom\s+out)$/i.test(text)) {
		return record([{ verb: "key", combo: "cmd+-", raw: "press cmd+-", label: zh ? "缩小" : "Zoom out" }], zh ? "已缩小。" : "Zoomed out.");
	}
	if (/^(?:居中|居中对齐|适配画布|适应屏幕|全览|看全图|重置缩放|fit\s+view|reset\s+zoom)$/i.test(text)) {
		return record([{ verb: "key", combo: "cmd+0", raw: "press cmd+0", label: zh ? "适配全览" : "Fit view" }], zh ? "已居中适配。" : "Fitted view.");
	}
	if (/^(?:撤销|撤回|undo)$/i.test(text)) {
		return record([{ verb: "key", combo: "cmd+z", raw: "press cmd+z", label: zh ? "撤销" : "Undo" }], zh ? "已撤销上一步。" : "Undid last action.");
	}
	if (/^(?:重做|恢复|redo)$/i.test(text)) {
		return record([{ verb: "key", combo: "cmd+shift+z", raw: "press cmd+shift+z", label: zh ? "重做" : "Redo" }], zh ? "已重做。" : "Redid action.");
	}
	if (/^(?:往下滚|向下滚|往下翻|向下翻|滚动向下|向下滚动|下一页|翻页|scroll\s+down|page\s+down)$/i.test(text)) {
		return record([{ verb: "scroll", x: 500, y: 500, dx: 0, dy: 420, raw: "scroll 500 500 0 420", label: zh ? "向下滚动" : "Scroll down" }], zh ? "已向下滚动。" : "Scrolled down.");
	}
	if (/^(?:往上滚|向上滚|往上翻|向上翻|滚动向上|向上滚动|上一页|scroll\s+up|page\s+up)$/i.test(text)) {
		return record([{ verb: "scroll", x: 500, y: 500, dx: 0, dy: -420, raw: "scroll 500 500 0 -420", label: zh ? "向上滚动" : "Scroll up" }], zh ? "已向上滚动。" : "Scrolled up.");
	}
	if (/^(?:关闭弹窗|取消|esc|escape)$/i.test(text)) {
		return record([{ verb: "key", combo: "escape", raw: "press escape", label: zh ? "Esc 关闭" : "Esc" }], zh ? "已按 Esc。" : "Pressed Escape.");
	}
	if (/^(?:停|停一下|停止|停止生成|别生成了|中止|终止|取消生成|停掉|打断|stop|abort|cancel)$/i.test(text)) {
		return record(
			[{ verb: "agent_stop", raw: "agent stop", label: zh ? "中止 Agent" : "Stop agent" }],
			zh ? "已请求中止当前 Agent。" : "Asked the agent to stop.",
		);
	}
	const appPattern = new RegExp(`^(?:打开|启动|切到|open)\\s*(${APP_NAMES.join("|")})$`, "i");
	const openApp = text.match(appPattern);
	if (openApp) {
		const appName = openApp[1].trim();
		return record(
			[{ verb: "open_os", target: appName, raw: `open "${appName}"`, label: zh ? `打开 ${appName}` : `Open ${appName}` }],
			zh ? `正在打开「${appName}」。` : `Opening ${appName}.`,
		);
	}
	if (/^(?:再来一次|再来一下|再多一点|继续|again|once\s+more|more)$/i.test(text)) {
		if (lastInstant && now - lastInstant.at <= REPEAT_WINDOW_MS) {
			return {
				commands: lastInstant.cmds.map((cmd) => ({ ...cmd })),
				reply: zh ? `再次执行：${lastInstant.summary}` : `Repeated: ${lastInstant.summary}`,
			};
		}
	}
	return null;
}

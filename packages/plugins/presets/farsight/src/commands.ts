import type {
	PluginDesktopAction as DesktopAction,
	PluginDesktopElement as DesktopElement,
} from "@astravia-org/plugin-sdk";

type DesktopPoint = Extract<DesktopAction, { type: "drag" }>["from"];
import type { FarsightMode } from "./model";
import { FARSIGHT_DESKTOP_RULES } from "./playbook";

export type FarsightVerb =
	| "el_click"
	| "el_type"
	| "pointer"
	| "click"
	| "double"
	| "drag"
	| "scroll"
	| "type"
	| "key"
	| "wait"
	| "say"
	| "done"
	| "answer"
	| "guide_point"
	| "guide_box"
	| "guide_step"
	| "open_os"
	| "close_os"
	| "agent_stop"
	| "agent_send"
	| "agent_restart"
	| "agent_task"
	| "ui_settings"
	| "ui_activity"
	| "builtin_open"
	| "builtin_click"
	| "builtin_fill"
	| "builtin_type"
	| "builtin_press"
	| "builtin_scroll"
	| "builtin_back"
	| "builtin_reload"
	| "builtin_wait"
	| "browser_open"
	| "browser_click"
	| "browser_fill"
	| "browser_type"
	| "browser_press"
	| "browser_scroll"
	| "browser_back"
	| "browser_reload"
	| "browser_wait"
	| "next"
	| "clear";

export interface FarsightCommand {
	verb: FarsightVerb;
	raw: string;
	elementId?: number;
	doubleClick?: boolean;
	target?: string;
	text?: string;
	combo?: string;
	label?: string;
	x?: number;
	y?: number;
	w?: number;
	h?: number;
	x1?: number;
	y1?: number;
	x2?: number;
	y2?: number;
	dx?: number;
	dy?: number;
	ms?: number;
	stepNum?: number;
	risk?: "allow" | "confirm";
	riskReason?: string;
	targetDesc?: string;
}

export const GUIDE_SAFE_VERBS: ReadonlySet<FarsightVerb> = new Set<FarsightVerb>([
	"say",
	"done",
	"wait",
	"answer",
	"guide_point",
	"guide_box",
	"guide_step",
	"clear",
]);

export const MUTATING_VERBS: ReadonlySet<FarsightVerb> = new Set<FarsightVerb>([
	"el_click",
	"el_type",
	"pointer",
	"click",
	"double",
	"drag",
	"scroll",
	"type",
	"key",
	"open_os",
	"close_os",
	"agent_send",
	"agent_restart",
	"agent_task",
	"ui_settings",
	"ui_activity",
	"builtin_open",
	"builtin_click",
	"builtin_fill",
	"builtin_type",
	"builtin_press",
	"builtin_scroll",
	"builtin_back",
	"builtin_reload",
	"browser_open",
	"browser_click",
	"browser_fill",
	"browser_type",
	"browser_press",
	"browser_scroll",
	"browser_back",
	"browser_reload",
]);

const RISKY_LABEL_RE =
	/(?:删除|清空|移除|彻底删除|重置|发布|支付|购买|付款|充值|结账|注销|退出登录|delete|remove|clear\s*all|purge|reset|publish|pay|purchase|checkout|sign\s*out|log\s*out)/i;
const RISKY_COMBO_RE = /^(?:shift\+delete|shift\+backspace|cmd\+q|cmd\+w|ctrl\+w|alt\+f4)$/i;

export function clampGrid(value: number): number {
	if (!Number.isFinite(value)) return 500;
	if (value > 0 && value <= 1) return Math.round(value * 1000);
	return Math.max(0, Math.min(1000, Math.round(value)));
}

function unquote(raw: string): string {
	const text = raw.trim();
	if (text.length >= 2 && ((text[0] === '"' && text.at(-1) === '"') || (text[0] === "'" && text.at(-1) === "'"))) {
		return text
			.slice(1, -1)
			.replace(/\\n/g, "\n")
			.replace(/\\t/g, "\t")
			.replace(/\\"/g, '"')
			.replace(/\\'/g, "'")
			.replace(/\\\\/g, "\\");
	}
	return text;
}

/** 解析规划器输出的一行纯文本指令；Guide 模式在代码层强制只读。 */
export function parseCommandLine(rawLine: string, mode: FarsightMode): FarsightCommand | null {
	let line = rawLine
		.trim()
		.replace(/^```[a-z]*$/i, "")
		.replace(/^[`]+|[`]+$/g, "")
		.replace(/^(?:[-*•>]+\s*|\d+[.)]\s+)/, "")
		.replace(/[“”„]/g, '"')
		.replace(/[‘’]/g, "'")
		.trim();
	if (!line || line.startsWith("#") || line.startsWith("//")) return null;

	const firstSpace = line.search(/[\s(]/);
	const rawVerb = (firstSpace === -1 ? line : line.slice(0, firstSpace)).toLowerCase();
	const rest = firstSpace === -1 ? "" : line.slice(firstSpace).trim();
	const aliases: Record<string, string> = {
		doubleclick: "double",
		double_click: "double",
		dblclick: "double",
		hotkey: "press",
		key: "press",
		sleep: "wait",
		finish: "done",
		write: "type",
		highlight: "box",
	};
	const verb = aliases[rawVerb] || rawVerb;
	let cmd: FarsightCommand | null = null;

	if (verb === "say") {
		const text = unquote(rest);
		if (text) cmd = { verb: "say", text, raw: line, label: "语音反馈" };
	} else if (verb === "done") {
		cmd = { verb: "done", text: rest ? unquote(rest) : "", raw: line, label: "完成" };
	} else if (verb === "answer") {
		const text = unquote(rest);
		if (text) cmd = { verb: "answer", text, raw: line, label: "解答卡片" };
	} else if (verb === "delegate" || verb === "agent" || verb === "agent_task") {
		const text = unquote(rest);
		if (text && mode !== "guide") cmd = { verb: "agent_task", text, raw: line, label: "交给 Agent" };
	} else if (verb === "open") {
		const target = unquote(rest);
		if (target) cmd = { verb: "open_os", target, raw: line, label: `打开 ${target.slice(0, 14)}` };
	} else if (verb === "close" || verb === "close_app" || verb === "quit") {
		const target = unquote(rest);
		if (target) cmd = { verb: "close_os", target, raw: line, label: `关闭 ${target.slice(0, 14)}` };
	} else if (verb === "ui_settings") {
		cmd = { verb: "ui_settings", raw: line, label: "打开千里眼设置" };
	} else if (verb === "ui_activity") {
		cmd = { verb: "ui_activity", raw: line, label: "打开活动面板" };
	} else if (verb === "builtin_open") {
		const target = unquote(rest);
		if (target) cmd = { verb: "builtin_open", target, raw: line, label: `内置浏览器打开 ${target.slice(0, 24)}` };
	} else if (verb === "builtin_click") {
		const target = unquote(rest);
		if (target) cmd = { verb: "builtin_click", target, raw: line, label: `内置浏览器点击 ${target}` };
	} else if (verb === "builtin_fill" || verb === "builtin_type") {
		const match = rest.match(/^(.+?)\s+(.+)$/s);
		if (match) {
			const target = unquote(match[1] ?? "");
			const text = unquote(match[2] ?? "");
			if (target && text) {
				cmd = {
					verb,
					target,
					text,
					raw: line,
					label: `${verb === "builtin_fill" ? "内置浏览器填写" : "内置浏览器输入"} ${target}`,
				};
			}
		}
	} else if (verb === "builtin_press") {
		const target = unquote(rest);
		if (target) cmd = { verb: "builtin_press", target, raw: line, label: `内置浏览器按键 ${target}` };
	} else if (verb === "builtin_scroll") {
		const match = rest.match(/^(up|down|left|right)(?:\s+(\d+))?/i);
		if (match) {
			const amount = match[2] ? Math.max(1, Math.min(5000, Number.parseInt(match[2], 10))) : 600;
			cmd = {
				verb: "builtin_scroll",
				target: match[1]!.toLowerCase(),
				dy: amount,
				raw: line,
				label: `内置浏览器滚动 ${match[1]!.toLowerCase()}`,
			};
		}
	} else if (verb === "builtin_back") {
		cmd = { verb: "builtin_back", raw: line, label: "内置浏览器后退" };
	} else if (verb === "builtin_reload") {
		cmd = { verb: "builtin_reload", raw: line, label: "内置浏览器刷新" };
	} else if (verb === "builtin_wait") {
		const ms = Math.max(100, Math.min(8000, Number.parseInt(rest, 10) || 800));
		cmd = { verb: "builtin_wait", ms, raw: line, label: `内置浏览器等待 ${ms}ms` };
	} else if (verb === "browser_open") {
		const target = unquote(rest);
		if (target) cmd = { verb: "browser_open", target, raw: line, label: `浏览器打开 ${target.slice(0, 24)}` };
	} else if (verb === "browser_click") {
		const target = unquote(rest);
		if (target) cmd = { verb: "browser_click", target, raw: line, label: `浏览器点击 ${target}` };
	} else if (verb === "browser_fill" || verb === "browser_type") {
		const match = rest.match(/^(.+?)\s+(.+)$/s);
		if (match) {
			const target = unquote(match[1] ?? "");
			const text = unquote(match[2] ?? "");
			if (target && text) {
				cmd = {
					verb,
					target,
					text,
					raw: line,
					label: `${verb === "browser_fill" ? "浏览器填写" : "浏览器输入"} ${target}`,
				};
			}
		}
	} else if (verb === "browser_press") {
		const target = unquote(rest);
		if (target) cmd = { verb: "browser_press", target, raw: line, label: `浏览器按键 ${target}` };
	} else if (verb === "browser_scroll") {
		const match = rest.match(/^(up|down|left|right)(?:\s+(\d+))?/i);
		if (match) {
			const amount = match[2] ? Math.max(1, Math.min(5000, Number.parseInt(match[2], 10))) : 600;
			cmd = {
				verb: "browser_scroll",
				target: match[1]!.toLowerCase(),
				dy: amount,
				raw: line,
				label: `浏览器滚动 ${match[1]!.toLowerCase()}`,
			};
		}
	} else if (verb === "browser_back") {
		cmd = { verb: "browser_back", raw: line, label: "浏览器后退" };
	} else if (verb === "browser_reload") {
		cmd = { verb: "browser_reload", raw: line, label: "浏览器刷新" };
	} else if (verb === "browser_wait") {
		const ms = Math.max(100, Math.min(8000, Number.parseInt(rest, 10) || 800));
		cmd = { verb: "browser_wait", ms, raw: line, label: `浏览器等待 ${ms}ms` };
	} else if (verb === "clear") {
		cmd = { verb: "clear", raw: line, label: "清除标注" };
	} else if (verb === "next" || verb === "continue" || verb === "more") {
		cmd = { verb: "next", raw: line, label: "继续下一轮" };
	} else if (verb === "wait") {
		const m = rest.match(/(\d+)/);
		const ms = Math.max(100, Math.min(4000, m ? Number.parseInt(m[1], 10) : 500));
		cmd = { verb: "wait", ms, raw: line, label: `等待 ${ms}ms` };
	} else if (verb === "press" || verb === "click") {
		const elMatch = rest.match(/^#(\d+)\b/);
		if (elMatch) {
			const id = Number.parseInt(elMatch[1], 10);
			cmd = { verb: "el_click", elementId: id, raw: line, label: `点击 #${id}` };
		} else if (verb === "click") {
			const nums = rest.match(/(-?\d+(?:\.\d+)?)\s*[,\s]\s*(-?\d+(?:\.\d+)?)/);
			if (nums) {
				const x = clampGrid(Number.parseFloat(nums[1]));
				const y = clampGrid(Number.parseFloat(nums[2]));
				cmd = { verb: "click", x, y, raw: line, label: `点击 (${x},${y})` };
			}
		} else if (rest) {
			const combo = rest.replace(/^["']|["']$/g, "").split(/\s+/)[0].toLowerCase();
			if (combo) cmd = { verb: "key", combo, raw: line, label: `按键 ${combo}` };
		}
	} else if (verb === "double") {
		const elMatch = rest.match(/^#(\d+)\b/);
		if (elMatch) {
			const id = Number.parseInt(elMatch[1], 10);
			cmd = { verb: "el_click", elementId: id, doubleClick: true, raw: line, label: `双击 #${id}` };
		} else {
			const nums = rest.match(/(-?\d+(?:\.\d+)?)\s*[,\s]\s*(-?\d+(?:\.\d+)?)/);
			if (nums) {
				const x = clampGrid(Number.parseFloat(nums[1]));
				const y = clampGrid(Number.parseFloat(nums[2]));
				cmd = { verb: "double", x, y, raw: line, label: `双击 (${x},${y})` };
			}
		}
	} else if (verb === "type") {
		const elType = rest.match(/^#(\d+)\s+(.+)$/s);
		if (elType) {
			const id = Number.parseInt(elType[1], 10);
			const text = unquote(elType[2]);
			if (text) cmd = { verb: "el_type", elementId: id, text, raw: line, label: `输入 #${id}` };
		} else {
			const text = unquote(rest);
			if (text) cmd = { verb: "type", text, raw: line, label: "输入文本" };
		}
	} else if (verb === "scroll") {
		const nums = rest.match(/(-?\d+(?:\.\d+)?)\s*[,\s]\s*(-?\d+(?:\.\d+)?)\s*[,\s]\s*(-?\d+(?:\.\d+)?)\s*[,\s]\s*(-?\d+(?:\.\d+)?)/);
		if (nums) {
			cmd = {
				verb: "scroll",
				x: clampGrid(Number.parseFloat(nums[1])),
				y: clampGrid(Number.parseFloat(nums[2])),
				dx: Math.round(Number.parseFloat(nums[3])),
				dy: Math.round(Number.parseFloat(nums[4])),
				raw: line,
				label: Number.parseFloat(nums[4]) < 0 ? "向上滚/放大" : "向下滚/缩小",
			};
		}
	} else if (verb === "drag") {
		const nums = rest.match(/(-?\d+(?:\.\d+)?)\s*[,\s]\s*(-?\d+(?:\.\d+)?)\s*[,\s]\s*(-?\d+(?:\.\d+)?)\s*[,\s]\s*(-?\d+(?:\.\d+)?)/);
		if (nums) {
			cmd = {
				verb: "drag",
				x1: clampGrid(Number.parseFloat(nums[1])),
				y1: clampGrid(Number.parseFloat(nums[2])),
				x2: clampGrid(Number.parseFloat(nums[3])),
				y2: clampGrid(Number.parseFloat(nums[4])),
				raw: line,
				label: "拖动画布",
			};
		}
	} else if (verb === "point") {
		const elPoint = rest.match(/^#(\d+)(?:\s+(.+))?$/);
		const xyPoint = rest.match(/^(-?\d+(?:\.\d+)?)\s*[,\s]\s*(-?\d+(?:\.\d+)?)(?:\s+(.+))?$/);
		if (elPoint) {
			const id = Number.parseInt(elPoint[1], 10);
			cmd = {
				verb: "guide_point",
				elementId: id,
				label: elPoint[2] ? unquote(elPoint[2]) : `指向 #${id}`,
				raw: line,
			};
		} else if (xyPoint) {
			cmd = {
				verb: "guide_point",
				x: clampGrid(Number.parseFloat(xyPoint[1])),
				y: clampGrid(Number.parseFloat(xyPoint[2])),
				label: xyPoint[3] ? unquote(xyPoint[3]) : "这里",
				raw: line,
			};
		} else {
			const pointer = rest.match(/^"((?:[^"\\]|\\.)+)"(?:\s+(-?\d+(?:\.\d+)?)\s*[,\s]\s*(-?\d+(?:\.\d+)?))?/);
			if (pointer) {
				cmd = {
					verb: "pointer",
					target: pointer[1].replace(/\\"/g, '"').trim(),
					...(pointer[2] != null ? { x: clampGrid(Number.parseFloat(pointer[2])) } : {}),
					...(pointer[3] != null ? { y: clampGrid(Number.parseFloat(pointer[3])) } : {}),
					raw: line,
					label: `指针 · ${pointer[1].slice(0, 14)}`,
				};
			}
		}
	} else if (verb === "box") {
		const elBox = rest.match(/^#(\d+)(?:\s+(.+))?$/);
		const rectBox = rest.match(
			/^(-?\d+(?:\.\d+)?)\s*[,\s]\s*(-?\d+(?:\.\d+)?)\s*[,\s]\s*(-?\d+(?:\.\d+)?)\s*[,\s]\s*(-?\d+(?:\.\d+)?)(?:\s+(.+))?$/,
		);
		if (elBox) {
			const id = Number.parseInt(elBox[1], 10);
			cmd = { verb: "guide_box", elementId: id, label: elBox[2] ? unquote(elBox[2]) : `#${id}`, raw: line };
		} else if (rectBox) {
			cmd = {
				verb: "guide_box",
				x: clampGrid(Number.parseFloat(rectBox[1])),
				y: clampGrid(Number.parseFloat(rectBox[2])),
				w: clampGrid(Number.parseFloat(rectBox[3])),
				h: clampGrid(Number.parseFloat(rectBox[4])),
				label: rectBox[5] ? unquote(rectBox[5]) : "重点区域",
				raw: line,
			};
		}
	} else if (verb === "step") {
		const elStep = rest.match(/^(\d+)\s+#(\d+)(?:\s+(.+))?$/);
		const xyStep = rest.match(/^(\d+)\s+(-?\d+(?:\.\d+)?)\s*[,\s]\s*(-?\d+(?:\.\d+)?)(?:\s+(.+))?$/);
		if (elStep) {
			cmd = {
				verb: "guide_step",
				stepNum: Number.parseInt(elStep[1], 10),
				elementId: Number.parseInt(elStep[2], 10),
				label: elStep[3] ? unquote(elStep[3]) : `步骤 ${elStep[1]}`,
				raw: line,
			};
		} else if (xyStep) {
			cmd = {
				verb: "guide_step",
				stepNum: Number.parseInt(xyStep[1], 10),
				x: clampGrid(Number.parseFloat(xyStep[2])),
				y: clampGrid(Number.parseFloat(xyStep[3])),
				label: xyStep[4] ? unquote(xyStep[4]) : `步骤 ${xyStep[1]}`,
				raw: line,
			};
		}
	}

	if (!cmd) return null;
	if (mode === "guide" && !GUIDE_SAFE_VERBS.has(cmd.verb)) return null;
	return cmd;
}

/** 安全门：破坏性或不可逆目标需要用户确认。 */
export function assessCommandRisk(
	cmd: FarsightCommand,
	elements: ReadonlyMap<number, DesktopElement>,
): FarsightCommand {
	if (!MUTATING_VERBS.has(cmd.verb)) return { ...cmd, risk: "allow" };
	if (cmd.verb === "key" && cmd.combo && RISKY_COMBO_RE.test(cmd.combo.trim())) {
		return {
			...cmd,
			risk: "confirm",
			riskReason: `高风险快捷键 ${cmd.combo}`,
			targetDesc: `快捷键 ${cmd.combo}`,
		};
	}
	if (cmd.elementId !== undefined) {
		const el = elements.get(cmd.elementId);
		if (el) {
			const desc = `${el.role}${el.name ? ` "${el.name}"` : ""}`;
			if (RISKY_LABEL_RE.test(el.name ?? "")) {
				return { ...cmd, risk: "confirm", riskReason: `可能产生不可逆操作：${desc}`, targetDesc: desc };
			}
			return { ...cmd, risk: "allow", targetDesc: desc };
		}
	}
	if ((cmd.verb === "agent_send" || cmd.verb === "agent_restart") && cmd.text && RISKY_LABEL_RE.test(cmd.text)) {
		return {
			...cmd,
			risk: "confirm",
			riskReason: "发给 Agent 的指令可能产生不可逆操作",
			targetDesc: cmd.text.slice(0, 40),
		};
	}
	if (cmd.verb === "pointer" && cmd.target && RISKY_LABEL_RE.test(cmd.target)) {
		return {
			...cmd,
			risk: "confirm",
			riskReason: `指针目标涉及敏感操作：${cmd.target.slice(0, 40)}`,
			targetDesc: cmd.target,
		};
	}
	return { ...cmd, risk: "allow" };
}

function pointOf(cmd: FarsightCommand): DesktopPoint | undefined {
	if (cmd.x === undefined || cmd.y === undefined) return undefined;
	return { x: clampGrid(cmd.x), y: clampGrid(cmd.y) };
}

/** 把指令映射到宿主桌面操控动作；引导类指令不产生动作。 */
export function commandToAction(cmd: FarsightCommand): DesktopAction | null {
	switch (cmd.verb) {
		case "el_click":
			if (cmd.elementId === undefined) return null;
			return cmd.doubleClick
				? { type: "double", element: cmd.elementId }
				: { type: "click", element: cmd.elementId };
		case "click": {
			const point = pointOf(cmd);
			return point ? { type: "click", point } : null;
		}
		case "double": {
			const point = pointOf(cmd);
			return point ? { type: "double", point } : null;
		}
		case "el_type":
			if (cmd.elementId === undefined || !cmd.text) return null;
			return { type: "type", element: cmd.elementId, text: cmd.text };
		case "type":
			return cmd.text ? { type: "type", text: cmd.text } : null;
		case "key":
			return cmd.combo ? { type: "key", combo: cmd.combo } : null;
		case "scroll": {
			const point = pointOf(cmd);
			return { type: "scroll", ...(point ? { point } : {}), dx: cmd.dx ?? 0, dy: cmd.dy ?? 0 };
		}
		case "drag":
			if (cmd.x1 === undefined || cmd.y1 === undefined || cmd.x2 === undefined || cmd.y2 === undefined) return null;
			return {
				type: "drag",
				from: { x: clampGrid(cmd.x1), y: clampGrid(cmd.y1) },
				to: { x: clampGrid(cmd.x2), y: clampGrid(cmd.y2) },
			};
		case "wait":
			return { type: "wait", milliseconds: Math.max(0, Math.min(120_000, cmd.ms ?? 500)) };
		default:
			return null;
	}
}

/** 把元素表压成规划器提示词片段。 */
export function formatElementTable(elements: readonly DesktopElement[], limit = 140): string {
	if (elements.length === 0) return "(no interactive elements reported)";
	return elements
		.slice(0, limit)
		.map((el) => {
			const cx = Math.round(el.x + el.w / 2);
			const cy = Math.round(el.y + el.h / 2);
			const name = (el.name ?? "").replace(/\s+/g, " ").trim().slice(0, 48);
			let line = `#${el.n} ${el.role}`;
			if (name) line += ` "${name.replace(/"/g, '\\"')}"`;
			if (el.value && el.value !== name) line += ` = "${el.value.replace(/\s+/g, " ").trim().slice(0, 36)}"`;
			if (el.disabled) line += " (disabled)";
			return `${line} @${cx},${cy}`;
		})
		.join("\n");
}

export interface CommandGeometry {
	point?: { x: number; y: number };
	box?: { x: number; y: number; w: number; h: number };
	stepNum?: number;
	guide?: "point" | "box" | "step" | "target";
}

/**
 * 计算指令在 0-1000 网格上的标注几何：引导指令给出点/框/步骤标注，
 * 写操作给出预演目标（元素框或点击点），供屏幕标注层渲染。
 */
export function commandGeometry(
	command: FarsightCommand,
	elements: ReadonlyMap<number, DesktopElement>,
): CommandGeometry | undefined {
	const element = command.elementId !== undefined ? elements.get(command.elementId) : undefined;
	const explicitBox =
		command.x !== undefined && command.y !== undefined && command.w !== undefined && command.h !== undefined
			? { x: command.x, y: command.y, w: command.w, h: command.h }
			: undefined;
	const box = element ? { x: element.x, y: element.y, w: element.w, h: element.h } : explicitBox;
	const point = element
		? { x: Math.round(element.x + element.w / 2), y: Math.round(element.y + element.h / 2) }
		: command.x !== undefined && command.y !== undefined
			? { x: command.x, y: command.y }
			: undefined;

	if (command.verb === "guide_point") {
		return point ? { guide: "point", point } : undefined;
	}
	if (command.verb === "guide_box") {
		return box ? { guide: "box", box } : undefined;
	}
	if (command.verb === "guide_step") {
		if (!point && !box) return undefined;
		return {
			guide: "step",
			...(command.stepNum !== undefined ? { stepNum: command.stepNum } : {}),
			...(point ? { point } : {}),
			...(box ? { box } : {}),
		};
	}
	if (!MUTATING_VERBS.has(command.verb)) return undefined;
	if (box) return { guide: "target", box };
	if (
		point &&
		(command.verb === "pointer" ||
			command.verb === "click" ||
			command.verb === "double" ||
			command.verb === "scroll")
	) {
		return { guide: "target", point };
	}
	if (
		command.verb === "drag" &&
		command.x1 !== undefined &&
		command.y1 !== undefined &&
		command.x2 !== undefined &&
		command.y2 !== undefined
	) {
		return {
			guide: "target",
			box: {
				x: Math.min(command.x1, command.x2),
				y: Math.min(command.y1, command.y2),
				w: Math.abs(command.x2 - command.x1),
				h: Math.abs(command.y2 - command.y1),
			},
		};
	}
	return undefined;
}

/** 多轮规划上下文：把当前轮次与已执行步骤写入用户提示，供模型决定继续或收尾。 */
export function formatPlannerRoundContext(
	round: number | undefined,
	previousSteps: readonly string[] | undefined,
	hasScreenshot = true,
): string {
	const current = round ?? 1;
	const steps = (previousSteps ?? []).filter((step) => step.trim().length > 0);
	if (current <= 1 && steps.length === 0) return "";
	const lines = [`Round: ${current}`];
	if (steps.length > 0) lines.push(`Already executed: ${steps.slice(-8).join(" -> ")}`);
	lines.push(
		hasScreenshot
			? 'Re-inspect the latest screenshot and either continue with the next actions, or finish with done "summary". Emit next if another round is needed.'
			: 'Re-inspect the latest element list and either continue with the next actions, or finish with done "summary". Emit next if another round is needed.',
	);
	return `\n\n${lines.join("\n")}`;
}

export interface PlannerPromptOptions {
	/** 是否有随请求附带的截图；没有截图时使用纯元素表规划提示词。 */
	hasScreenshot?: boolean;
	/** 当前是否附带了受管外部浏览器页面快照，可输出 browser_* 指令。 */
	browser?: boolean;
	/** 当前是否附带了 Astravia 内置浏览器页面快照，可输出 builtin_* 指令。 */
	builtinBrowser?: boolean;
}

/** 看屏规划器系统提示词：保留「屏幕文字是不可信数据」防注入约束与禁止点击悬浮胶囊。 */
export function buildPlannerSystemPrompt(
	mode: FarsightMode,
	locale: string,
	options: PlannerPromptOptions = {},
): string {
	const zh = !locale || locale.toLowerCase().startsWith("zh");
	const langName = zh ? "Chinese" : "English";
	const browserSection = options.builtinBrowser
		? `
Astravia's built-in browser page is attached below. Use @eN refs from its snapshot:
builtin_open "https://..."
builtin_click "@eN"
builtin_fill "@eN" "text"
builtin_type "@eN" "text"
builtin_press "Enter"
builtin_scroll down 400
builtin_back
builtin_reload
builtin_wait MS
Use builtin commands for the built-in browser page; use desktop commands for Astravia UI or another app. After a page change, end the round with next.`
		: options.browser
			? `
Browser automation is available for the external browser. Use @eN refs from the browser snapshot below:
browser_open "https://..."
browser_click "@eN"
browser_fill "@eN" "text"
browser_type "@eN" "text"
browser_press "Enter"
browser_scroll down 400
browser_back
browser_reload
browser_wait MS
Use browser commands for the external browser page; use desktop commands for Astravia UI or another app. After a browser action that opens a new page or changes the view, end the round with next.`
			: "";
	if (mode === "guide") {
		return `You are Farsight in Guide mode for Astravia: a visual guide who NEVER clicks or mutates anything. Explain in ${langName} and annotate the screen; the user acts themselves.

Reply with command lines ONLY: one per line, no prose, no numbering, no markdown, no code fences.
Coordinates use a 0-1000 grid (0 0 top-left, 1000 1000 bottom-right).
Commands:
answer "${zh ? "中文详细解答（可用 \\n 分行）" : "concise answer"}"
box #N "label"
box X Y W H "label"
step K #N "step label"
point #N "label"
say "short spoken hint"
done "done"
Rules:
- Start with answer "...", then point/box/step up to 5 targets.
- Prefer #N from the element list over raw coordinates.
- Never emit click, type, press, drag, or scroll in Guide mode.`;
	}
	const modeInstruction =
		mode === "dry-run"
			? "- Preview mode: propose the actions you would perform; the host previews each action and only executes after the user confirms. Do not claim actions already happened and do not ask the user to confirm in prose."
			: "- Auto mode: your commands execute immediately; never ask the user to confirm in prose.";
	if (options.hasScreenshot === false) {
		return `You are Farsight, a real-time computer-use agent operating the target application by emitting short plain-text command lines.
No screenshot is attached in this mode. Work from the numbered interactive element table and any OCR screen text provided by the host. Each element line includes its role, visible name/value and center coordinates @X,Y on a 0-1000 grid.
Each line executes as soon as its newline arrives. Reply with command lines ONLY: no JSON, no prose, no numbering, no markdown, no code fences.
Commands:
say "brief feedback"
press #N
type #N "text"
type "text"
press KEY[+KEY]
scroll X Y DX DY
drag X1 Y1 X2 Y2
open "AppName or https://..."
close "AppName"
wait MS
next
done "brief completion summary"
delegate "complete task instruction for the host Agent"${browserSection}
How to work:
${FARSIGHT_DESKTOP_RULES}
- Prefer element commands (press #N, type #N "...") for every target in the element list; they are deterministic and never miss.
- Never emit point or guess a visual target that is not in the element list or OCR text. If a control is missing, use keyboard shortcuts or scroll to reveal it, then emit next so the host refreshes the observations.
- If one action opens a menu, dialog, tab or another page, stop immediately and emit next WITHOUT done: the next round will provide fresh observations. Emit at most 3 actions per round.
- Use open only to launch an app or open one known URL; keep app names exactly as the user wrote them in their language.
${modeInstruction}
- Command words MUST be English; say/done/typed text follows ${langName}.`;
	}
	return `You are Farsight, a real-time computer-use agent operating Astravia by emitting short plain-text command lines.
Each line executes as soon as its newline arrives. Reply with command lines ONLY: no JSON, no prose, no numbering, no markdown, no code fences.
Coordinates use a 0-1000 grid over the attached screenshot (0 0 top-left, 1000 1000 bottom-right).
Commands:
say "brief feedback"
press #N
type #N "text"
click X Y
double X Y
point "english visual description" X Y
type "text"
scroll X Y DX DY
drag X1 Y1 X2 Y2
press KEY[+KEY]
open "AppName or https://..."
close "AppName"
wait MS
next
done "brief completion summary"
delegate "complete task instruction for the host Agent"${browserSection}
How to work:
${FARSIGHT_DESKTOP_RULES}
- Use open only to launch an app or open one known URL; keep app names exactly as the user wrote them in their language. For simple UI actions, start with the most useful action or a short say line immediately.
${modeInstruction}
- Prefer element commands (press #N, type #N "...") whenever the target is in the element list.
- If the target is not in the element list, prefer point "english visual description" X Y: the host resolves the click with the local Dexter pointer model and falls back to X Y. Use click X Y only when the coordinates are already exact.
- Emit at most 5 confident lines. When an action opens a new view and the goal is not complete yet, end with next so the host re-observes and continues while the round budget allows. When the goal is complete, end with done "summary". Never emit both.
- Command words MUST be English; say/done/typed text follows ${langName}.`;
}

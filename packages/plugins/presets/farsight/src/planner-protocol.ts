import { clampGrid, type FarsightCommand, GUIDE_SAFE_VERBS } from "./commands";
import type { FarsightMode } from "./model";

/**
 * 规划器结构化协议：模型只输出 JSON 动作对象，不再使用 say/done/answer/next/clear
 * 这类行文本 DSL。宿主 Agent 侧对应动作由 Agent 工具（farsight_*）承担。
 */

function asRecord(value: unknown): Record<string, unknown> | null {
	return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function str(record: Record<string, unknown>, ...keys: string[]): string | undefined {
	for (const key of keys) {
		const value = record[key];
		if (typeof value === "string" && value.trim()) return value.trim();
	}
	return undefined;
}

function num(record: Record<string, unknown>, ...keys: string[]): number | undefined {
	for (const key of keys) {
		const value = record[key];
		if (typeof value === "number" && Number.isFinite(value)) return value;
		if (typeof value === "string" && value.trim() && Number.isFinite(Number(value))) return Number(value);
	}
	return undefined;
}

function elementIdOf(record: Record<string, unknown>): number | undefined {
	const raw = record.element ?? record.elementId ?? record.target;
	if (typeof raw === "number" && Number.isFinite(raw)) return Math.max(0, Math.round(raw));
	if (typeof raw === "string") {
		const match = /^#?(\d+)$/.exec(raw.trim());
		if (match) return Number.parseInt(match[1] ?? "", 10);
	}
	return undefined;
}

function pointOf(record: Record<string, unknown>): { x: number; y: number } | undefined {
	const point = asRecord(record.point);
	const x = num(point ?? record, "x");
	const y = num(point ?? record, "y");
	if (x === undefined || y === undefined) return undefined;
	return { x: clampGrid(x), y: clampGrid(y) };
}

function normalizeVerb(raw: string): string {
	const value = raw.trim().toLowerCase();
	const aliases: Record<string, string> = {
		press: "key",
		hotkey: "key",
		double_click: "double",
		doubleclick: "double",
		dblclick: "double",
		launch_app: "open",
		close_app: "close",
		wait: "wait",
		sleep: "wait",
		write: "type",
		fill: "type",
		finish: "done",
		delegate: "agent_task",
		agent: "agent_task",
		agent_send: "agent_send",
		continue: "next",
		more: "next",
		highlight: "box",
		pointer: "point",
	};
	return aliases[value] ?? value;
}

function commandFor(verb: string, record: Record<string, unknown>, raw: string): FarsightCommand | null {
	const elementId = elementIdOf(record);
	const point = pointOf(record);
	const text = str(record, "text", "value", "content", "message", "summary");
	const target = str(record, "target", "name", "url", "ref");
	const label = str(record, "label");

	if (verb === "say" || verb === "answer") {
		if (!text) return null;
		return { verb, text, raw, label: label ?? (verb === "say" ? "语音反馈" : "解答卡片") };
	}
	if (verb === "done") return { verb: "done", text: text ?? "", raw, label: label ?? "完成" };
	if (verb === "next") return { verb: "next", raw, label: label ?? "继续下一轮" };
	if (verb === "clear") return { verb: "clear", raw, label: label ?? "清除标注" };
	if (verb === "wait") {
		const rawMs = num(record, "ms", "milliseconds", "duration") ?? 500;
		const ms = Math.max(100, Math.min(4000, Math.round(rawMs)));
		return { verb: "wait", ms, raw, label: label ?? `等待 ${ms}ms` };
	}
	if (verb === "open") {
		if (!target) return null;
		return { verb: "open_os", target, raw, label: label ?? `打开 ${target.slice(0, 14)}` };
	}
	if (verb === "close") {
		if (!target) return null;
		return { verb: "close_os", target, raw, label: label ?? `关闭 ${target.slice(0, 14)}` };
	}
	if (verb === "ui_settings") return { verb: "ui_settings", raw, label: label ?? "打开千里眼设置" };
	if (verb === "ui_activity") return { verb: "ui_activity", raw, label: label ?? "打开活动面板" };
	if (verb === "agent_task") {
		if (!text) return null;
		return { verb: "agent_task", text, raw, label: label ?? "交给 Agent" };
	}
	if (verb === "agent_send") {
		if (!text) return null;
		return { verb: "agent_send", text, raw, label: label ?? "发给 Agent" };
	}
	if (verb === "click" || verb === "double") {
		if (elementId !== undefined) {
			return {
				verb: "el_click",
				elementId,
				...(verb === "double" ? { doubleClick: true } : {}),
				raw,
				label: label ?? `${verb === "double" ? "双击" : "点击"} #${elementId}`,
			};
		}
		if (point) {
			return {
				verb: verb === "double" ? "double" : "click",
				x: point.x,
				y: point.y,
				raw,
				label: label ?? `${verb === "double" ? "双击" : "点击"} (${point.x},${point.y})`,
			};
		}
		return null;
	}
	if (verb === "type") {
		if (!text) return null;
		if (elementId !== undefined) {
			return {
				verb: "el_type",
				elementId,
				text,
				raw,
				label: label ?? `输入 #${elementId}`,
			};
		}
		return { verb: "type", text, raw, label: label ?? "输入文本" };
	}
	if (verb === "key") {
		const combo = str(record, "combo", "key", "keys")?.split(/\s+/)[0]?.toLowerCase();
		if (!combo) return null;
		return { verb: "key", combo, raw, label: label ?? `按键 ${combo}` };
	}
	if (verb === "scroll") {
		const dx = Math.round(num(record, "dx") ?? 0);
		const dy = Math.round(num(record, "dy") ?? 0);
		const scrollTarget = str(record, "target");
		if (point || dx !== 0 || dy !== 0 || scrollTarget) {
			return {
				verb: "scroll",
				...(point ? { x: point.x, y: point.y } : {}),
				dx,
				dy,
				raw,
				label: label ?? (dy < 0 ? "向上滚" : "向下滚"),
			};
		}
		return null;
	}
	if (verb === "drag") {
		const from = asRecord(record.from);
		const to = asRecord(record.to);
		const x1 = num(from ?? record, "x1", "x");
		const y1 = num(from ?? record, "y1", "y");
		const x2 = num(to ?? record, "x2", "x");
		const y2 = num(to ?? record, "y2", "y");
		if (x1 === undefined || y1 === undefined || x2 === undefined || y2 === undefined) return null;
		return {
			verb: "drag",
			x1: clampGrid(x1),
			y1: clampGrid(y1),
			x2: clampGrid(x2),
			y2: clampGrid(y2),
			raw,
			label: label ?? "拖拽",
		};
	}
	if (verb === "point" || verb === "guide_point") {
		const guide = verb === "guide_point";
		if (elementId !== undefined) {
			return {
				verb: "guide_point",
				elementId,
				raw,
				label: label ?? `指向 #${elementId}`,
			};
		}
		if (point) {
			const description = str(record, "description", "target", "label");
			if (!guide && description) {
				return {
					verb: "pointer",
					target: description,
					x: point.x,
					y: point.y,
					raw,
					label: label ?? `指针 · ${description.slice(0, 14)}`,
				};
			}
			return { verb: "guide_point", x: point.x, y: point.y, raw, label: label ?? "这里" };
		}
		return null;
	}
	if (verb === "box" || verb === "guide_box") {
		const box = asRecord(record.box);
		const x = num(box ?? record, "x");
		const y = num(box ?? record, "y");
		const w = num(box ?? record, "w");
		const h = num(box ?? record, "h");
		if (elementId !== undefined) {
			return { verb: "guide_box", elementId, raw, label: label ?? `#${elementId}` };
		}
		if (x !== undefined && y !== undefined && w !== undefined && h !== undefined) {
			return {
				verb: "guide_box",
				x: clampGrid(x),
				y: clampGrid(y),
				w: clampGrid(w),
				h: clampGrid(h),
				raw,
				label: label ?? "重点区域",
			};
		}
		return null;
	}
	if (verb === "step" || verb === "guide_step") {
		const stepNum = Math.max(1, Math.round(num(record, "step", "stepNum") ?? 1));
		if (elementId !== undefined) {
			return { verb: "guide_step", stepNum, elementId, raw, label: label ?? `步骤 ${stepNum}` };
		}
		if (point) {
			return { verb: "guide_step", stepNum, x: point.x, y: point.y, raw, label: label ?? `步骤 ${stepNum}` };
		}
		return null;
	}
	if (verb.startsWith("browser_") || verb.startsWith("builtin_")) {
		const base = verb.startsWith("builtin_") ? verb.slice("builtin_".length) : verb.slice("browser_".length);
		if (base === "scroll") {
			const direction = str(record, "target", "direction");
			if (!direction || !/^(up|down|left|right)$/i.test(direction)) return null;
			const amount = Math.max(1, Math.min(5000, Math.round(num(record, "dy", "amount") ?? 600)));
			return {
				verb: verb as FarsightCommand["verb"],
				target: direction.toLowerCase(),
				dy: amount,
				raw,
				label: label ?? `浏览器滚动 ${direction.toLowerCase()}`,
			};
		}
		if (base === "wait") {
			const ms = Math.max(100, Math.min(8000, Math.round(num(record, "ms", "milliseconds") ?? 800)));
			return { verb: verb as FarsightCommand["verb"], ms, raw, label: label ?? `浏览器等待 ${ms}ms` };
		}
		if (base === "back" || base === "reload") {
			return { verb: verb as FarsightCommand["verb"], raw, label: label ?? `浏览器${base === "back" ? "后退" : "刷新"}` };
		}
		if (base === "open" || base === "click" || base === "press") {
			const value = base === "open" ? (target ?? text) : target;
			if (!value) return null;
			return { verb: verb as FarsightCommand["verb"], target: value, raw, label: label ?? value };
		}
		if (base === "fill" || base === "type") {
			if (!target || !text) return null;
			return { verb: verb as FarsightCommand["verb"], target, text, raw, label: label ?? target };
		}
	}
	return null;
}

/** 把单个 JSON 动作对象规范化为内部指令；Guide 模式在代码层强制只读。 */
export function parsePlannerCommandObject(value: unknown, mode: FarsightMode): FarsightCommand | null {
	const record = asRecord(value);
	if (!record) return null;
	const rawVerb = typeof record.verb === "string" ? record.verb : typeof record.action === "string" ? record.action : typeof record.type === "string" ? record.type : "";
	if (!rawVerb.trim()) return null;
	const raw = JSON.stringify(record);
	const command = commandFor(normalizeVerb(rawVerb), record, raw);
	if (!command) return null;
	if (mode === "guide" && !GUIDE_SAFE_VERBS.has(command.verb)) return null;
	return command;
}

/** 解析完整 JSON 输出（数组、{actions:[...]} / {commands:[...]} 或逐行 JSON 对象）。 */
export function parsePlannerCommandsText(text: string, mode: FarsightMode): FarsightCommand[] {
	const cleaned = text
		.trim()
		.replace(/^```(?:json)?\s*/i, "")
		.replace(/```$/i, "")
		.trim();
	if (!cleaned) return [];
	const commands: FarsightCommand[] = [];
	const push = (value: unknown): void => {
		const command = parsePlannerCommandObject(value, mode);
		if (command) commands.push(command);
	};
	const tryJson = (candidate: string): boolean => {
		try {
			const parsed: unknown = JSON.parse(candidate);
			if (Array.isArray(parsed)) {
				for (const item of parsed) push(item);
				return true;
			}
			const record = asRecord(parsed);
			if (!record) return false;
			const list = Array.isArray(record.commands) ? record.commands : Array.isArray(record.actions) ? record.actions : null;
			if (list) {
				for (const item of list) push(item);
				return true;
			}
			if (typeof record.verb === "string" || typeof record.action === "string" || typeof record.type === "string") {
				push(record);
				return true;
			}
			return false;
		} catch {
			return false;
		}
	};
	if (tryJson(cleaned)) return commands;
	for (const line of cleaned.split(/\r?\n/)) {
		const trimmed = line.trim().replace(/,$/, "");
		if (!trimmed) continue;
		const start = trimmed.indexOf("{");
		const end = trimmed.lastIndexOf("}");
		if (start < 0 || end <= start) continue;
		tryJson(trimmed.slice(start, end + 1));
	}
	return commands;
}

/**
 * 从流式文本缓冲中提取已经闭合的顶层 JSON 对象（忽略字符串里的括号），
 * 返回对象和剩余未完成片段，供本地看屏模型边输出边执行。
 */
export function takeCompleteJsonObjects(buffer: string): { objects: unknown[]; rest: string } {
	const objects: unknown[] = [];
	let cursor = 0;
	let start = -1;
	let depth = 0;
	let inString = false;
	let escaped = false;
	for (let index = 0; index < buffer.length; index += 1) {
		const ch = buffer[index] ?? "";
		if (start < 0) {
			if (ch === "{") {
				start = index;
				depth = 0;
			} else {
				cursor = index + 1;
			}
		}
		if (start < 0) continue;
		if (inString) {
			if (escaped) escaped = false;
			else if (ch === "\\") escaped = true;
			else if (ch === '"') inString = false;
			continue;
		}
		if (ch === '"') {
			inString = true;
			continue;
		}
		if (ch === "{") depth += 1;
		else if (ch === "}") {
			depth -= 1;
			if (depth === 0) {
				const slice = buffer.slice(start, index + 1);
				try {
					objects.push(JSON.parse(slice));
				} catch {
					// 忽略无法解析的片段，继续扫描后续对象。
				}
				start = -1;
				cursor = index + 1;
			}
		}
	}
	const rest = start >= 0 ? buffer.slice(start) : buffer.slice(cursor);
	return { objects, rest };
}

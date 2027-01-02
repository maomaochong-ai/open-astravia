import type {
	PluginAgentToolHandler,
	PluginAgentToolRegistration,
	PluginContext,
	PluginDesktopAction,
	PluginDesktopElement,
	PluginDesktopOverlayAnnotation,
	PluginDesktopTarget,
} from "@astravia-org/plugin-sdk";
import { assessCommandRisk, type FarsightCommand } from "./commands";
import { readFarsightPrefs } from "./preferences";
import { readScreenTextFromImage } from "./screen-text";

const SCOPE_USE = ["conversation", "project", "im-claw", "cli"] as const;

function asRecord(value: unknown): Record<string, unknown> {
	return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function asTarget(value: unknown): PluginDesktopTarget {
	return value === "frontmost" ? "frontmost" : "own-window";
}

function asNumber(value: unknown): number | undefined {
	return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function asPoint(value: unknown): { x: number; y: number } | undefined {
	const record = asRecord(value);
	const x = asNumber(record.x);
	const y = asNumber(record.y);
	if (x === undefined || y === undefined) return undefined;
	return { x: Math.max(0, Math.min(1000, Math.round(x))), y: Math.max(0, Math.min(1000, Math.round(y))) };
}

function clampGrid(value: number): number {
	return Math.max(0, Math.min(1000, Math.round(value)));
}

/** Scroll deltas are signed (negative scrolls up/left), unlike 0-1000 grid coordinates. */
function clampScrollDelta(value: number): number {
	return Math.max(-5000, Math.min(5000, Math.round(value)));
}

function compactAuditText(value: string, max = 120): string {
	const clean = value.replace(/\s+/g, " ").trim();
	return clean.length > max ? `${clean.slice(0, max)}…` : clean;
}

const MAX_OBSERVE_OCR_LINES = 60;
const MAX_OBSERVE_OCR_TEXT = 160;

function compactOcrLines(
	lines: readonly { text: string; x?: number; y?: number }[],
): Array<{ text: string; x?: number; y?: number }> {
	const compact: Array<{ text: string; x?: number; y?: number }> = [];
	for (const line of lines.slice(0, MAX_OBSERVE_OCR_LINES)) {
		const text = line.text.replace(/\s+/g, " ").trim().slice(0, MAX_OBSERVE_OCR_TEXT);
		if (!text) continue;
		compact.push({
			text,
			...(line.x !== undefined ? { x: line.x } : {}),
			...(line.y !== undefined ? { y: line.y } : {}),
		});
	}
	return compact;
}

function summarizeToolResult(result: unknown, args: Record<string, unknown>): string {
	const record = asRecord(result);
	if (record.needsConfirmation === true) return "confirmation required";
	if (record.ok === false) {
		const reason =
			typeof record.error === "string"
				? record.error
				: typeof record.reason === "string"
					? record.reason
					: "failed";
		return `error: ${compactAuditText(reason, 80)}`;
	}
	const details: string[] = [];
	if (typeof args.action === "string" && args.action) details.push(args.action);
	else if (typeof record.action === "string" && record.action) details.push(record.action);
	if (typeof record.elementTotal === "number") details.push(`elements=${record.elementTotal}`);
	if (Array.isArray(record.ocr)) details.push(`ocr=${record.ocr.length}`);
	if (record.cleared === true) details.push("cleared");
	if (record.completed === true) details.push("completed");
	if (record.next === true) details.push("next");
	if (record.launched === true) details.push("launched");
	if (record.closed === true) details.push("closed");
	if (record.annotation && typeof record.annotation === "object") details.push("annotated");
	if (typeof record.text === "string" && record.text.trim()) details.push(`"${compactAuditText(record.text, 60)}"`);
	if (typeof record.revision === "number") details.push(`rev=${record.revision}`);
	return details.length > 0 ? `ok ${details.join(" ")}` : "ok";
}

function withToolAudit(
	registration: PluginAgentToolRegistration<Record<string, unknown>>,
	deps: FarsightAgentToolDeps,
	targetLabel: (args: Record<string, unknown>) => string,
): PluginAgentToolRegistration<Record<string, unknown>> {
	const handler = registration.handler;
	const name = registration.name ?? registration.id;
	const emit = (args: Record<string, unknown>, summary: string): void => {
		deps.pushEvent?.(compactAuditText(`${name} target=${targetLabel(args)} ${summary}`, 200));
	};
	const audited: PluginAgentToolHandler<Record<string, unknown>> = async (context) => {
		const args = asRecord(context.trigger.input);
		try {
			const result = await handler(context);
			emit(args, summarizeToolResult(result, args));
			return result;
		} catch (error) {
			emit(args, `error: ${compactAuditText(error instanceof Error ? error.message : String(error), 80)}`);
			throw error;
		}
	};
	return { ...registration, handler: audited };
}

function compactElement(element: PluginDesktopElement): Record<string, unknown> {
	return {
		n: element.n,
		role: element.role,
		...(element.name ? { name: element.name } : {}),
		...(element.value && element.value !== element.name ? { value: element.value.slice(0, 80) } : {}),
		...(element.disabled ? { disabled: true } : {}),
		x: element.x,
		y: element.y,
		w: element.w,
		h: element.h,
	};
}

export interface FarsightAgentToolDeps {
	readScreenText: (dataUrl: string) => Promise<readonly { text: string; x?: number; y?: number }[]>;
	/** 语音反馈（受 ttsOn 偏好控制）。 */
	speak?: (text: string) => void;
	/** 把解答卡片文本写入活动面板/标注层。 */
	setAnswer?: (text: string) => void;
	/** 清除千里眼引导标注。 */
	clearAnnotations?: () => void;
	/** 向活动流推送一条服务/进展事件。 */
	pushEvent?: (text: string) => void;
}

function preferredTarget(value: unknown): PluginDesktopTarget {
	const pref = readFarsightPrefs().controlTarget;
	if (value === "frontmost" || value === "own-window") {
		if (pref === "own-window" && value === "frontmost" && readFarsightPrefs().mode === "guide") return "own-window";
		return value;
	}
	return pref === "frontmost" ? "frontmost" : "own-window";
}

async function observeResult(
	ctx: PluginContext,
	deps: FarsightAgentToolDeps,
	target: PluginDesktopTarget,
	args: Record<string, unknown>,
) {
	try {
		const snapshot = await ctx.desktopControl.elementSnapshot({
			target,
			...(args.fresh === true ? { fresh: true } : {}),
		});
		let ocr: Array<{ text: string; x?: number; y?: number }> = [];
		let screenshotError: string | undefined;
		if (args.includeOcr !== false) {
			try {
				const shot = await ctx.desktopControl.screenSnapshot({ target });
				ocr = compactOcrLines(await deps.readScreenText(shot.dataUrl));
			} catch (error) {
				screenshotError = error instanceof Error ? error.message : String(error);
			}
		}
		return {
			ok: true,
			target,
			revision: snapshot.revision,
			elementTotal: snapshot.elements.length,
			elements: snapshot.elements.slice(0, 80).map(compactElement),
			...(ocr.length > 0 ? { ocr } : {}),
			...(screenshotError ? { ocrError: screenshotError } : {}),
		};
	} catch (error) {
		return { ok: false, target, error: error instanceof Error ? error.message : String(error) };
	}
}

function observeTool(
	ctx: PluginContext,
	deps: FarsightAgentToolDeps,
): PluginAgentToolRegistration<Record<string, unknown>> {
	return {
		id: "farsight-observe",
		name: "farsight_observe",
		label: "Farsight Observe",
		description:
			"Observe the desktop before acting: returns the numbered element table of the target window plus OCR lines from the current screenshot. Call this before farsight_act to get fresh element numbers and confirm what is on screen. target defaults to own-window (Astravia's own window, no OS permissions); use frontmost for other apps.",
		parameters: {
			type: "object",
			properties: {
				target: { type: "string", enum: ["own-window", "frontmost"], description: "Window to observe." },
				includeOcr: { type: "boolean", description: "Also OCR the screenshot for visible text. Default true." },
				fresh: { type: "boolean", description: "Rebind the foreground window as a fresh task. Default false." },
			},
			additionalProperties: false,
		},
		scope_use: SCOPE_USE,
		timeoutMs: 30_000,
		handler: async ({ trigger: { input } }) => {
			const args = asRecord(input);
			const target = preferredTarget(args.target);
			return observeResult(ctx, deps, target, args);
		},
	};
}

function actTool(
	ctx: PluginContext,
): PluginAgentToolRegistration<Record<string, unknown>> {
	return {
		id: "farsight-act",
		name: "farsight_act",
		label: "Farsight Act",
		description:
			"Perform one grounded desktop action on the target window after farsight_observe. Supports click, double_click, type, key, scroll, drag, launch_app and close_app. Prefer an element number from the latest observation over raw point coordinates. Destructive or irreversible targets (delete, publish, pay, sign out, risky shortcuts) are blocked and return needsConfirmation=true with a reason; ask the user, then retry the same call with confirmed=true only after they agree. Call farsight_observe again after actions that change the view.",
		parameters: {
			type: "object",
			properties: {
				target: { type: "string", enum: ["own-window", "frontmost"] },
				action: {
					type: "string",
					enum: ["click", "double_click", "type", "key", "scroll", "drag", "launch_app", "close_app"],
				},
				element: { type: "integer", description: "Element number from farsight_observe." },
				point: {
					type: "object",
					properties: { x: { type: "number" }, y: { type: "number" } },
					required: ["x", "y"],
					additionalProperties: false,
				},
				text: { type: "string", description: "Text for action=type, or app name for launch_app/close_app." },
				combo: { type: "string", description: "Key combo for action=key, e.g. ctrl+c." },
				dx: { type: "number" },
				dy: { type: "number" },
				from: {
					type: "object",
					properties: { x: { type: "number" }, y: { type: "number" } },
					required: ["x", "y"],
					additionalProperties: false,
				},
				to: {
					type: "object",
					properties: { x: { type: "number" }, y: { type: "number" } },
					required: ["x", "y"],
					additionalProperties: false,
				},
				confirmed: { type: "boolean", description: "Set true only after the user approved a needsConfirmation action." },
			},
			required: ["action"],
			additionalProperties: false,
		},
		scope_use: SCOPE_USE,
		timeoutMs: 45_000,
		handler: async ({ trigger: { input } }) => {
			const args = asRecord(input);
			const prefs = readFarsightPrefs();
			const target = preferredTarget(args.target);
			const action = typeof args.action === "string" ? args.action : "";
			const confirmed = args.confirmed === true;
			if (!prefs.screenControl) {
				return { ok: false, target, error: "Screen control is turned off in Farsight preferences; enable it before acting." };
			}
			if (prefs.mode === "guide") {
				return { ok: false, target, error: "Farsight is in guide (read-only) mode; use farsight_guide instead of farsight_act." };
			}
			if (prefs.mode === "dry-run" && !confirmed) {
				return {
					ok: false,
					needsConfirmation: true,
					reason: "Farsight is in dry-run (preview) mode. Ask the user to approve this action, then retry with confirmed=true.",
				};
			}
			try {
				if (action === "launch_app" || action === "close_app") {
					const name = typeof args.text === "string" ? args.text.trim() : "";
					if (!name) return { ok: false, error: "text (app name) is required" };
					if (action === "launch_app") {
						const result = await ctx.desktopControl.launchApp({ name });
						return { ok: result.launched, ...result };
					}
					const result = await ctx.desktopControl.closeApp({ name });
					return { ok: result.closed, ...result };
				}

				const snapshot = await ctx.desktopControl.elementSnapshot({ target, fresh: true });
				const elements = new Map(snapshot.elements.map((element) => [element.n, element]));
				const element = typeof args.element === "number" && Number.isFinite(args.element) ? Math.round(args.element) : undefined;
				if (element !== undefined && !elements.has(element))
					return { ok: false, error: `Element #${element} is not in the current observation; call farsight_observe first` };
				const point = asPoint(args.point);
				let desktopAction: PluginDesktopAction;
				let riskCommand: FarsightCommand;

				switch (action) {
					case "click":
					case "double_click": {
						const double = action === "double_click";
						if (element !== undefined) {
							desktopAction = double ? { type: "double", element } : { type: "click", element };
							riskCommand = { verb: "el_click", elementId: element, doubleClick: double, raw: action };
						} else if (point) {
							desktopAction = double ? { type: "double", point } : { type: "click", point };
							riskCommand = { verb: shortVerb(double ? "double" : "click"), x: point.x, y: point.y, raw: action };
						} else {
							return { ok: false, error: "element or point is required for click" };
						}
						break;
					}
					case "type": {
						const text = typeof args.text === "string" ? args.text : "";
						if (!text) return { ok: false, error: "text is required for action=type" };
						desktopAction = element !== undefined ? { type: "type", text, element } : { type: "type", text };
						riskCommand = {
							verb: element !== undefined ? "el_type" : "type",
							...(element !== undefined ? { elementId: element } : {}),
							text,
							raw: "type",
						};
						break;
					}
					case "key": {
						const combo = typeof args.combo === "string" ? args.combo.trim() : "";
						if (!combo) return { ok: false, error: "combo is required for action=key" };
						desktopAction = { type: "key", combo };
						riskCommand = { verb: "key", combo, raw: "key" };
						break;
					}
					case "scroll": {
						const dx = clampScrollDelta(asNumber(args.dx) ?? 0);
						const dy = clampScrollDelta(asNumber(args.dy) ?? 0);
						desktopAction = { type: "scroll", dx, dy, ...(point ? { point } : {}) };
						riskCommand = { verb: "scroll", dx, dy, raw: "scroll" };
						break;
					}
					case "drag": {
						const from = asPoint(args.from);
						const to = asPoint(args.to);
						if (!from || !to) return { ok: false, error: "from and to points are required for drag" };
						desktopAction = { type: "drag", from, to };
						riskCommand = { verb: "drag", x1: from.x, y1: from.y, x2: to.x, y2: to.y, raw: "drag" };
						break;
					}
					default:
						return { ok: false, error: `Unsupported action: ${action || "(missing)"}` };
				}

				const assessed = assessCommandRisk(riskCommand, elements);
				if (assessed.risk === "confirm" && !confirmed) {
					return {
						ok: false,
						needsConfirmation: true,
						reason: assessed.riskReason ?? "This action may be irreversible. Ask the user before retrying with confirmed=true.",
					};
				}
				const result = await ctx.desktopControl.act({
					target,
					action: desktopAction,
					snapshotRevision: snapshot.revision,
				});
				return { ok: true, target, revision: result.revision, ...(result.output ? { output: result.output } : {}) };
			} catch (error) {
				return { ok: false, target, action, error: error instanceof Error ? error.message : String(error) };
			}
		},
	};
}

function shortVerb(verb: "click" | "double"): FarsightCommand["verb"] {
	return verb;
}

function guideTool(
	ctx: PluginContext,
	deps: FarsightAgentToolDeps,
): PluginAgentToolRegistration<Record<string, unknown>> {
	return {
		id: "farsight-guide",
		name: "farsight_guide",
		label: "Farsight Guide",
		description:
			"Show read-only guidance annotations (point, box or numbered step) over the target window without clicking or typing. Use when the user asks how to do something or when guide-only help is requested. Pass clear=true to remove existing annotations.",
		parameters: {
			type: "object",
			properties: {
				target: { type: "string", enum: ["own-window", "frontmost"] },
				clear: { type: "boolean" },
				kind: { type: "string", enum: ["point", "box", "step", "target"] },
				element: { type: "integer", description: "Element number from farsight_observe to anchor the annotation." },
				point: {
					type: "object",
					properties: { x: { type: "number" }, y: { type: "number" } },
					required: ["x", "y"],
					additionalProperties: false,
				},
				box: {
					type: "object",
					properties: {
						x: { type: "number" },
						y: { type: "number" },
						w: { type: "number" },
						h: { type: "number" },
					},
					required: ["x", "y", "w", "h"],
					additionalProperties: false,
				},
				step: { type: "integer", description: "Step number for kind=step." },
				label: { type: "string" },
				answer: { type: "string", description: "Optional answer text shown beside the annotations." },
			},
			additionalProperties: false,
		},
		scope_use: SCOPE_USE,
		timeoutMs: 20_000,
		handler: async ({ trigger: { input } }) => {
			const args = asRecord(input);
			const target = preferredTarget(args.target);
			try {
				if (args.clear === true) {
					deps.clearAnnotations?.();
					await ctx.desktopControl.overlay({ target, annotations: [] });
					return { ok: true, cleared: true };
				}
				const snapshot = await ctx.desktopControl.elementSnapshot({ target, fresh: true });
				const element =
					typeof args.element === "number"
						? snapshot.elements.find((candidate) => candidate.n === Math.round(args.element as number))
						: undefined;
				const point = asPoint(args.point) ??
					(element ? { x: clampGrid(element.x + element.w / 2), y: clampGrid(element.y + element.h / 2) } : undefined);
				const box = element
					? { x: element.x, y: element.y, w: element.w, h: element.h }
					: (() => {
							const record = asRecord(args.box);
							const x = asNumber(record.x);
							const y = asNumber(record.y);
							const w = asNumber(record.w);
							const h = asNumber(record.h);
							return x !== undefined && y !== undefined && w !== undefined && h !== undefined
								? { x: clampGrid(x), y: clampGrid(y), w: clampGrid(w), h: clampGrid(h) }
								: undefined;
						})();
				const kind =
					args.kind === "box" || args.kind === "step" || args.kind === "target"
						? args.kind
						: point
							? "point"
							: box
								? "box"
								: "point";
				if (!point && !box) return { ok: false, error: "element, point or box is required" };
				const annotation: PluginDesktopOverlayAnnotation = {
					kind,
					...(point ? { point } : {}),
					...(box ? { box } : {}),
					...(typeof args.label === "string" && args.label.trim() ? { label: args.label.trim().slice(0, 80) } : {}),
					...(args.kind === "step" && typeof args.step === "number" ? { step: Math.max(1, Math.round(args.step)) } : {}),
				};
				await ctx.desktopControl.overlay({
					target,
					annotations: [annotation],
					...(typeof args.answer === "string" && args.answer.trim() ? { answer: args.answer.trim().slice(0, 400) } : {}),
				});
				return { ok: true, target, annotation };
			} catch (error) {
				return { ok: false, target, error: error instanceof Error ? error.message : String(error) };
			}
		},
	};
}

function sayTool(deps: FarsightAgentToolDeps): PluginAgentToolRegistration<Record<string, unknown>> {
	return {
		id: "farsight-say",
		name: "farsight_say",
		label: "Farsight Say",
		description:
			"Speak one short status or hint to the user through Farsight's speech output. Use sparingly for progress or a blocker that the user must act on. Respects the user's spoken-reply preference (ttsOn); when muted it records the message without audio. Do NOT use it for the final answer — write the final answer as your normal assistant reply instead.",
		parameters: {
			type: "object",
			properties: { text: { type: "string", description: "Short sentence to speak." } },
			required: ["text"],
			additionalProperties: false,
		},
		scope_use: SCOPE_USE,
		timeoutMs: 10_000,
		handler: async ({ trigger: { input } }) => {
			const args = asRecord(input);
			const text = typeof args.text === "string" ? args.text.trim().slice(0, 360) : "";
			if (!text) return { ok: false, error: "text is required" };
			const ttsOn = readFarsightPrefs().ttsOn;
			if (ttsOn) deps.speak?.(text);
			return { ok: true, spoken: Boolean(ttsOn && deps.speak), text };
		},
	};
}

function answerTool(deps: FarsightAgentToolDeps): PluginAgentToolRegistration<Record<string, unknown>> {
	return {
		id: "farsight-answer",
		name: "farsight_answer",
		label: "Farsight Answer",
		description:
			"Attach a read-only answer card to the screen (typically in guide mode, beside the guidance annotations). The normal assistant reply still carries the full answer; this only mirrors a concise answer in the on-screen overlay.",
		parameters: {
			type: "object",
			properties: { text: { type: "string", description: "Concise answer shown on the overlay." } },
			required: ["text"],
			additionalProperties: false,
		},
		scope_use: SCOPE_USE,
		timeoutMs: 10_000,
		handler: async ({ trigger: { input } }) => {
			const args = asRecord(input);
			const text = typeof args.text === "string" ? args.text.trim().slice(0, 600) : "";
			if (!text) return { ok: false, error: "text is required" };
			deps.setAnswer?.(text);
			return { ok: true, text };
		},
	};
}

function doneTool(deps: FarsightAgentToolDeps): PluginAgentToolRegistration<Record<string, unknown>> {
	return {
		id: "farsight-done",
		name: "farsight_done",
		label: "Farsight Done",
		description:
			"Record that a Farsight desktop task is complete with an optional short summary. Call once when the goal has been verified; use farsight_clear to remove lingering annotations, and your normal assistant reply still delivers the answer to the user.",
		parameters: {
			type: "object",
			properties: { text: { type: "string", description: "Optional brief completion summary." } },
			additionalProperties: false,
		},
		scope_use: SCOPE_USE,
		timeoutMs: 10_000,
		handler: async ({ trigger: { input } }) => {
			const args = asRecord(input);
			const text = typeof args.text === "string" ? args.text.trim().slice(0, 360) : "";
			return { ok: true, completed: true, ...(text ? { text } : {}) };
		},
	};
}

function nextTool(ctx: PluginContext, deps: FarsightAgentToolDeps): PluginAgentToolRegistration<Record<string, unknown>> {
	return {
		id: "farsight-next",
		name: "farsight_next",
		label: "Farsight Next",
		description:
			"Wait briefly for the UI to settle, then re-observe the target window for the next round (fresh element table and OCR). Use after an action that changed the view, dialog, tab or page before deciding the next action.",
		parameters: {
			type: "object",
			properties: {
				target: { type: "string", enum: ["own-window", "frontmost"] },
				waitMs: { type: "number", description: "Settling delay before observing (default 600ms)." },
			},
			additionalProperties: false,
		},
		scope_use: SCOPE_USE,
		timeoutMs: 30_000,
		handler: async ({ trigger: { input } }) => {
			const args = asRecord(input);
			const target = preferredTarget(args.target);
			const waitMs = Math.max(0, Math.min(5000, Math.round(asNumber(args.waitMs) ?? 600)));
			if (waitMs > 0) await new Promise((resolve) => setTimeout(resolve, waitMs));
			return { next: true, ...(await observeResult(ctx, deps, target, { fresh: true, includeOcr: true })) };
		},
	};
}

function clearTool(ctx: PluginContext, deps: FarsightAgentToolDeps): PluginAgentToolRegistration<Record<string, unknown>> {
	return {
		id: "farsight-clear",
		name: "farsight_clear",
		label: "Farsight Clear",
		description: "Clear all Farsight guidance annotations and the on-screen answer card from the target window.",
		parameters: {
			type: "object",
			properties: { target: { type: "string", enum: ["own-window", "frontmost"] } },
			additionalProperties: false,
		},
		scope_use: SCOPE_USE,
		timeoutMs: 10_000,
		handler: async ({ trigger: { input } }) => {
			const args = asRecord(input);
			const target = preferredTarget(args.target);
			try {
				deps.clearAnnotations?.();
				await ctx.desktopControl.overlay({ target, annotations: [] });
				return { ok: true, cleared: true, target };
			} catch (error) {
				return { ok: false, target, error: error instanceof Error ? error.message : String(error) };
			}
		},
	};
}

export function registerFarsightAgentTools(ctx: PluginContext, deps: FarsightAgentToolDeps) {
	if (typeof ctx.agent?.registerTool !== "function") return [];
	const target = (args: Record<string, unknown>): string => preferredTarget(args.target);
	return [
		ctx.agent.registerTool(withToolAudit(observeTool(ctx, deps), deps, target)),
		ctx.agent.registerTool(withToolAudit(actTool(ctx), deps, target)),
		ctx.agent.registerTool(withToolAudit(guideTool(ctx, deps), deps, target)),
		ctx.agent.registerTool(withToolAudit(sayTool(deps), deps, () => "speech")),
		ctx.agent.registerTool(withToolAudit(answerTool(deps), deps, () => "overlay")),
		ctx.agent.registerTool(withToolAudit(doneTool(deps), deps, () => "task")),
		ctx.agent.registerTool(withToolAudit(nextTool(ctx, deps), deps, target)),
		ctx.agent.registerTool(withToolAudit(clearTool(ctx, deps), deps, target)),
	];
}

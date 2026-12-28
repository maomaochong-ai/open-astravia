import type {
	PluginAiApi,
	PluginDesktopAction as DesktopAction,
	PluginDesktopControlApi,
	PluginDesktopElement as DesktopElement,
} from "@astravia-org/plugin-sdk";
import type { FarsightActivityStore } from "./activity-store";
import {
	assessCommandRisk,
	commandToAction,
	MUTATING_VERBS,
	type FarsightCommand,
} from "./commands";
import { type DexterPointerInput, type DexterPointerResult, resolvePointerWithDexter } from "./dexter-client";
import { matchInstantCommand } from "./instant-commands";
import type { FarsightExecutionRecord, FarsightMode, OperationStep } from "./model";
import { planWithAgent } from "./planner";
import { readFarsightPrefs } from "./preferences";
import { matchQuickRule } from "./quick-rules";
import type { FarsightRepository } from "./repository";
import { planWithLocalVision, type VisionPlanInput } from "./vision-planner";

export interface FarsightCompanionDeps {
	desktopControl: PluginDesktopControlApi;
	ai: PluginAiApi;
	repository: FarsightRepository;
	store: FarsightActivityStore;
	locale: () => string;
	openExternal: (url: string) => void;
	speak?: (text: string) => void;
	/** 当前会话是否允许操作（例如屏幕操控关闭时不允许跨应用）。 */
	now?: () => number;
	/** 本地视觉看屏实现，测试可注入。 */
	visionPlanner?: (input: VisionPlanInput) => Promise<FarsightCommand[] | null>;
	/** 本地 Dexter 像素指针实现，测试可注入。 */
	pointerResolver?: (input: DexterPointerInput) => Promise<DexterPointerResult | null>;
}

interface PendingConfirm {
	step: OperationStep;
	command: FarsightCommand;
	action: DesktopAction | null;
}

interface ActiveRun {
	goal: string;
	mode: FarsightMode;
	round: number;
	startedAt: number;
	steps: OperationStep[];
	agentReply?: string;
	commands: FarsightCommand[];
	/** 待确认步骤与后续排队指令。 */
	pending: Map<string, PendingConfirm>;
	queue: FarsightCommand[];
	snapshotRevision?: number;
	elements: Map<number, DesktopElement>;
	failedActions: Map<string, { command: FarsightCommand; action: DesktopAction | null }>;
	/** 已确认/已跳过后是否还有在途流程。 */
	active: boolean;
}

const MAX_COMMANDS = 12;

function errorMessage(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

function stopReasonText(mode: FarsightMode, locale: string): string {
	const zh = !locale || locale.toLowerCase().startsWith("zh");
	if (mode === "guide") return zh ? "已给出引导标注。" : "Guide annotations ready.";
	return zh ? "已执行。" : "Done.";
}

/**
 * 千里眼执行编排：即时指令 → 快速规则 → 本地规划器，动作经 ctx.desktopControl 执行，
 * 每一步做安全门评估与执行后复核，结果落执行记录并推到活动流。
 */
export class FarsightCompanion {
	private run: ActiveRun | null = null;
	private stepCounter = 0;

	constructor(private readonly deps: FarsightCompanionDeps) {}

	private get locale(): string {
		return this.deps.locale();
	}

	private get zh(): boolean {
		return !this.locale || this.locale.toLowerCase().startsWith("zh");
	}

	isBusy(): boolean {
		return this.run?.active === true;
	}

	/** 读取当前系统权限快照（麦克风 / 辅助功能 / 屏幕录制），供概览状态卡展示。 */
	async getPermissionStatus(): Promise<{
		microphone: boolean;
		accessibility: boolean;
		screenRecording: boolean;
		supported: boolean;
	} | null> {
		try {
			return await this.deps.desktopControl.permissionStatus();
		} catch {
			return null;
		}
	}

	/** 接收一条转写文本（来自流式 ASR / 本地精修 / 全双工任一档）。 */
	async handleTranscript(
		text: string,
		source: "stream" | "local" | "duplex" = "stream",
	): Promise<FarsightExecutionRecord | null> {
		const goal = text.trim();
		if (!goal) return null;
		this.deps.store.pushEvent({ type: "transcript", source, text: goal });

		const prefs = readFarsightPrefs();
		const run: ActiveRun = {
			goal,
			mode: prefs.mode,
			round: 1,
			startedAt: this.deps.now?.() ?? Date.now(),
			steps: [],
			commands: [],
			pending: new Map(),
			queue: [],
			elements: new Map(),
			failedActions: new Map(),
			active: true,
		};
		this.run = run;
		this.deps.store.beginExecution({ goal, mode: run.mode, target: "own-window", steps: [] });

		// 1. 即时指令（零模型）
		const instant = matchInstantCommand(goal, run.mode, this.locale);
		if (instant) {
			this.deps.store.pushEvent({ type: "command", via: "instant", text: instant.reply });
			run.agentReply = instant.reply;
			await this.runCommands(instant.commands, "instant");
			return this.finalize();
		}

		// 2. 读取自有窗口元素表（免权限，快速规则与规划器都需要）
		let elements: DesktopElement[] = [];
		try {
			const snapshot = await this.deps.desktopControl.elementSnapshot({ target: "own-window" });
			elements = [...snapshot.elements];
			run.snapshotRevision = snapshot.revision;
			for (const element of elements) run.elements.set(element.n, element);
		} catch {
			// 元素表读取失败时继续走规划器；动作执行会各自报告失败。
		}

		// 3. 快速规则（正则）
		const quick = matchQuickRule(goal, elements, this.locale);
		if (quick) {
			this.deps.store.pushEvent({ type: "command", via: "quick", text: quick.reply });
			run.agentReply = quick.reply;
			if (quick.openUrl) this.deps.openExternal(quick.openUrl);
			await this.runCommands(quick.commands, "quick");
			return this.finalize();
		}

		// 4. 本地规划器（Agent 模型）；屏幕操控关闭时降级为快捷直控
		if (!prefs.screenControl) {
			this.deps.store.pushEvent({ type: "service", text: this.zh ? "屏幕操控已关闭，未调用看屏规划器" : "Screen control is off; planner skipped" });
			run.agentReply = this.zh ? "屏幕操控已关闭，请打开「操控屏幕」后再试。" : "Screen control is off.";
			return this.finalize();
		}
		const visionPlanner = this.deps.visionPlanner ?? planWithLocalVision;
		let planned: FarsightCommand[] | null = null;
		if (prefs.visionModel) {
			try {
				const shot = await this.deps.desktopControl.screenSnapshot({ target: "own-window" });
				run.snapshotRevision = shot.revision;
				planned = await visionPlanner({
					screenshotDataUrl: shot.dataUrl,
					elements,
					goal,
					mode: run.mode,
					locale: this.locale,
					visionModel: prefs.visionModel,
				});
			} catch {
				planned = null;
			}
			if (!planned) {
				this.deps.store.pushEvent({
					type: "service",
					text: this.zh ? "本地看屏模型不可用，回退 Agent 规划" : "Local vision model unavailable; falling back to the agent planner",
				});
			}
		}
		if (!planned) {
			planned = await planWithAgent(this.deps.ai, {
				goal,
				mode: run.mode,
				elements,
				locale: this.locale,
			});
		}
		if (!planned) {
			this.deps.store.pushEvent({ type: "service", text: this.zh ? "本地规划模型不可用" : "Local planner model unavailable" });
			run.steps.push({
				text: this.zh ? "调用本地规划模型" : "Call local planner model",
				target: "-",
				status: "failed",
				kind: "plan",
				note: this.zh ? "服务失败" : "service failed",
				round: 1,
			});
			run.agentReply = this.zh ? "看屏规划失败：本地模型不可用或未配置。" : "Planner failed: local model unavailable.";
			return this.finalize();
		}
		this.deps.store.pushEvent({ type: "command", via: "planner", text: planned.map((cmd) => cmd.raw).join(" · ") || "(无指令)" });
		await this.runCommands(planned, "planner");
		return this.finalize();
	}

	private async runCommands(commands: FarsightCommand[], _via: string): Promise<void> {
		const run = this.run;
		if (!run) return;
		run.commands.push(...commands);
		run.queue.push(...commands.slice(0, MAX_COMMANDS));
		await this.drainQueue();
	}

	private async drainQueue(): Promise<void> {
		const run = this.run;
		if (!run) return;
		while (run.queue.length > 0 && run.pending.size === 0) {
			const command = run.queue.shift();
			if (!command) break;
			await this.processCommand(command);
		}
	}

	private nextStepId(): string {
		this.stepCounter += 1;
		return `step-${this.stepCounter}`;
	}

	private async processCommand(command: FarsightCommand): Promise<void> {
		const run = this.run;
		if (!run) return;
		const zh = this.zh;

		if (command.verb === "say") {
			run.agentReply = command.text;
			if (command.text) this.deps.speak?.(command.text);
			return;
		}
		if (command.verb === "done" || command.verb === "answer") {
			if (command.text) run.agentReply = command.text;
			return;
		}
		if (command.verb === "clear") return;

		const stepId = this.nextStepId();
		const action = commandToAction(command);
		const step: OperationStep = {
			id: stepId,
			text: command.label ?? command.raw,
			target: command.elementId !== undefined ? `#${command.elementId}` : command.x !== undefined ? `(${command.x},${command.y})` : command.target ?? "-",
			status: "pending",
			kind: command.verb === "open_os" ? "launchApp" : command.verb === "el_click" ? (command.doubleClick ? "double" : "click") : command.verb === "el_type" ? "type" : command.verb,
			round: run.round,
		};
		run.steps.push(step);
		this.deps.store.updateExecution({ steps: [...run.steps] });

		if (command.verb.startsWith("guide_")) {
			step.status = "done";
			step.note = zh ? "引导标注" : "guide overlay";
			this.deps.store.updateExecution({ steps: [...run.steps] });
			return;
		}

		const assessed = assessCommandRisk(command, run.elements);
		const needsConfirm = assessed.risk === "confirm" || (run.mode === "dry-run" && MUTATING_VERBS.has(command.verb));
		if (needsConfirm) {
			step.status = "confirm";
			step.note = assessed.riskReason ?? (zh ? "预演模式需确认" : "dry-run confirmation required");
			run.pending.set(stepId, { step, command: assessed, action });
			this.deps.store.updateExecution({ steps: [...run.steps] });
			return;
		}
		await this.executeStep(step, assessed, action);
	}

	private async executeStep(step: OperationStep, command: FarsightCommand, action: DesktopAction | null): Promise<void> {
		const run = this.run;
		if (!run) return;
		const zh = this.zh;
		const stepId = step.id ?? this.nextStepId();
		step.id = stepId;
		step.status = "running";
		this.deps.store.updateExecution({ steps: [...run.steps] });

		let effectiveAction = action;
		try {
			if (command.verb === "pointer" && command.target) {
				const pointerResolver = this.deps.pointerResolver ?? resolvePointerWithDexter;
				const hint =
					command.x !== undefined && command.y !== undefined ? { x: command.x, y: command.y } : undefined;
				let resolved: DexterPointerResult | null = null;
				try {
					const shot = await this.deps.desktopControl.screenSnapshot({ target: "own-window" });
					run.snapshotRevision = shot.revision;
					resolved = await pointerResolver({
						screenshotDataUrl: shot.dataUrl,
						task: command.target,
						hint,
					});
				} catch {
					resolved = hint ? { x: hint.x, y: hint.y } : null;
				}
				if (resolved) {
					const point = {
						x: Math.max(0, Math.min(1000, Math.round(resolved.x))),
						y: Math.max(0, Math.min(1000, Math.round(resolved.y))),
					};
					effectiveAction = { type: "click", point };
					step.target = `(${point.x},${point.y})`;
					if (resolved.ms !== undefined) step.note = `Dexter ${Math.round(resolved.ms)}ms`;
				}
			}
			if (command.verb === "open_os" && command.target) {
				if (/^https?:\/\//i.test(command.target)) {
					this.deps.openExternal(command.target);
				} else {
					await this.deps.desktopControl.launchApp({ name: command.target });
				}
				run.failedActions.delete(stepId);
				step.status = "done";
				step.note = zh ? "完成" : "done";
				this.deps.store.updateExecution({ steps: [...run.steps] });
				return;
			}
			const resolvedAction = effectiveAction;
			if (!resolvedAction) {
				step.status = "failed";
				step.note = zh ? "无目标" : "no target";
				run.failedActions.set(stepId, { command, action });
				this.deps.store.updateExecution({ steps: [...run.steps] });
				return;
			}
			if (command.verb === "el_click" || command.verb === "el_type") {
				if (command.elementId !== undefined && !run.elements.has(command.elementId)) {
					step.status = "failed";
					step.note = zh ? "无目标" : "no target";
					run.failedActions.set(stepId, { command, action });
					this.deps.store.updateExecution({ steps: [...run.steps] });
					return;
				}
			}
			if (resolvedAction.type === "wait") {
				await new Promise((resolve) => setTimeout(resolve, Math.min(resolvedAction.milliseconds ?? 0, 4000)));
			} else {
				await this.deps.desktopControl.act({
					target: "own-window",
					action: resolvedAction,
					...(run.snapshotRevision !== undefined ? { snapshotRevision: run.snapshotRevision } : {}),
				});
				// 动作后重新快照复核，刷新 revision 供下一步引用。
				try {
					const verification = await this.deps.desktopControl.elementSnapshot({ target: "own-window" });
					run.snapshotRevision = verification.revision;
					run.elements = new Map(verification.elements.map((element) => [element.n, element]));
					step.note = zh ? "已复核" : "verified";
				} catch {
					step.note = zh ? "待复核" : "unverified";
				}
			}
			run.failedActions.delete(stepId);
			step.status = "done";
		} catch (error) {
			step.status = "failed";
			step.note = errorMessage(error);
			run.failedActions.set(stepId, { command, action });
		}
		this.deps.store.updateExecution({ steps: [...run.steps] });
	}

	/** 安全门 / 预演模式的确认入口：只重放这一条动作，不影响已完成步骤。 */
	async resolveConfirm(stepId: string, accept: boolean): Promise<FarsightExecutionRecord | null> {
		const run = this.run;
		if (!run) return null;
		const pending = run.pending.get(stepId);
		if (!pending) return null;
		run.pending.delete(stepId);
		this.deps.store.pushEvent({
			type: "safety",
			text: `${pending.step.text}${pending.step.note ? ` · ${pending.step.note}` : ""}`,
			decision: accept ? "confirmed" : "skipped",
		});
		if (accept) {
			await this.executeStep(pending.step, pending.command, pending.action);
		} else {
			pending.step.status = "done";
			pending.step.note = this.zh ? "已跳过" : "skipped";
			this.deps.store.updateExecution({ steps: [...run.steps] });
		}
		await this.drainQueue();
		if (run.queue.length === 0 && run.pending.size === 0) return this.finalize();
		return null;
	}

	/** 失败分类后的单步重试：只重放该动作，不回滚已完成步骤。 */
	async retryStep(stepId: string): Promise<void> {
		const run = this.run;
		if (!run) return;
		const failed = run.failedActions.get(stepId);
		if (!failed) return;
		const step = run.steps.find((candidate) => candidate.id === stepId);
		if (!step) return;
		await this.executeStep(step, failed.command, failed.action);
	}

	private async finalize(): Promise<FarsightExecutionRecord | null> {
		const run = this.run;
		if (!run) return null;
		if (run.pending.size > 0 || run.queue.length > 0) return null;
		run.active = false;
		const now = this.deps.now?.() ?? Date.now();
		const failed = run.steps.filter((step) => step.status === "failed").length;
		const status: FarsightExecutionRecord["status"] =
			failed === 0 ? "done" : failed === run.steps.length ? "failed" : "partial";
		const record: FarsightExecutionRecord = {
			id: `exec-${now.toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`,
			goal: run.goal,
			startedAt: new Date(run.startedAt).toISOString(),
			durationMs: Math.max(0, now - run.startedAt),
			rounds: run.round,
			status,
			steps: run.steps.map((step) => ({ ...step })),
			agentReply: run.agentReply ?? (run.steps.length === 0 ? stopReasonText(run.mode, this.locale) : undefined),
		};
		await this.deps.repository.save(record).catch(() => undefined);
		this.deps.store.clearActive();
		if (failed > 0) {
			const text = this.zh ? `有 ${failed} 步执行失败` : `${failed} step(s) failed`;
			this.deps.store.pushEvent({ type: "service", text });
		}
		if (record.agentReply && readFarsightPrefs().ttsOn) this.deps.speak?.(record.agentReply);
		this.run = null;
		return record;
	}

	/** 取消当前执行（关闭弹窗/用户显式取消）。 */
	cancel(): void {
		this.run = null;
		this.deps.store.clearActive();
	}
}

import type {
	PluginAiApi,
	PluginDesktopAction as DesktopAction,
	PluginDesktopControlApi,
	PluginDesktopElement as DesktopElement,
	PluginDesktopOverlayAnnotation,
	PluginDesktopTarget as DesktopTarget,
	PluginTranslate,
} from "@astravia-org/plugin-sdk";
import type { FarsightActivityStore } from "./activity-store";
import {
	assessCommandRisk,
	commandGeometry,
	commandToAction,
	MUTATING_VERBS,
	type FarsightCommand,
} from "./commands";
import { type DexterPointerInput, type DexterPointerResult, resolvePointerWithDexter } from "./dexter-client";
import { translateFarsight } from "./i18n";
import { matchInstantCommand } from "./instant-commands";
import type {
	FarsightExecutionRecord,
	FarsightMode,
	FarsightPrefs,
	FarsightTraceEntry,
	OperationStep,
} from "./model";
import { planWithAgent } from "./planner";
import { readFarsightPrefs, writeFarsightPrefs } from "./preferences";
import { matchQuickRule } from "./quick-rules";
import { buildRecoveryPrompt, canAutoRecover, classifyStepFailure } from "./recovery";
import type { FarsightRepository } from "./repository";
import {
	planWithLocalVision,
	type PlannerHistoryMessage,
	type VisionPlanInput,
	usesLocalVisionEndpoint,
} from "./vision-planner";

export interface FarsightCompanionDeps {
	desktopControl: PluginDesktopControlApi;
	ai: PluginAiApi;
	repository: FarsightRepository;
	store: FarsightActivityStore;
	locale: () => string;
	/** 插件 i18n 翻译器；缺省按 locale 读取随包 locales（测试/独立调用）。 */
	t?: PluginTranslate;
	openExternal: (url: string) => Promise<void> | void;
	speak?: (text: string) => void;
	/** 当前会话是否允许操作（例如屏幕操控关闭时不允许跨应用）。 */
	now?: () => number;
	/** 语音转写模型校对（只修正错别字/同音字，不改写指令）。 */
	refineTranscript?: (text: string) => Promise<string | null>;
	/** 本地视觉看屏实现，测试可注入。 */
	visionPlanner?: (input: VisionPlanInput) => Promise<FarsightCommand[] | null>;
	/** 本地 Dexter 像素指针实现，测试可注入。 */
	pointerResolver?: (input: DexterPointerInput) => Promise<DexterPointerResult | null>;
	/** 宿主活动会话控制：紧急停止与把失败步骤交给 Agent。 */
	conversation?: {
		abort(): Promise<void>;
		sendPrompt(text: string): Promise<{ status: string; error?: { message?: string } }>;
		/** 为复杂任务创建独立宿主 Agent 会话并发送任务指令。 */
		createTaskSession?(
			prompt: string,
		): Promise<{ status: string; sessionPath?: string | null; error?: { message?: string } }>;
	};
}

interface PendingConfirm {
	step: OperationStep;
	command: FarsightCommand;
	action: DesktopAction | null;
}

interface ActiveRun {
	goal: string;
	mode: FarsightMode;
	target: DesktopTarget;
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
	/** 本轮规划器要求重新截图继续下一轮（跨页多步任务）。 */
	needsNextRound: boolean;
	/** 看屏链路被系统权限拒绝时的明确原因，避免误报成「模型不可用」。 */
	planError?: string;
	/** 模型流式思考/规划与最终回复轨迹。 */
	trace: FarsightTraceEntry[];
	/** 复杂任务交给宿主 Agent 后创建的独立会话路径。 */
	agentSessionPath?: string;
}

const MAX_COMMANDS = 12;
const MAX_PLAN_ROUNDS = 4;

function errorMessage(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

function stopReasonText(mode: FarsightMode, locale: string): string {
	return translateFarsight(mode === "guide" ? "companion.stop.guide" : "companion.stop.done", locale);
}

/**
 * 千里眼执行编排：即时指令 → 快速规则 → 本地规划器，动作经 ctx.desktopControl 执行，
 * 每一步做安全门评估与执行后复核，结果落执行记录并推到活动流。
 */
export class FarsightCompanion {
	private run: ActiveRun | null = null;
	private stepCounter = 0;
	private history: PlannerHistoryMessage[] = [];
	private frontmostOverlayVisible = false;

	constructor(private readonly deps: FarsightCompanionDeps) {}

	private rememberHistory(message: PlannerHistoryMessage): void {
		this.history = [...this.history, message].slice(-6);
	}

	private buildFrontmostAnnotations(run: ActiveRun): PluginDesktopOverlayAnnotation[] {
		const annotations: PluginDesktopOverlayAnnotation[] = [];
		for (const step of run.steps) {
			if (step.guide === "target") {
				if (step.status !== "confirm") continue;
			} else if (!step.guide || step.status !== "done") {
				continue;
			}
			if (!step.point && !step.box) continue;
			annotations.push({
				kind: step.guide,
				...(step.point ? { point: { x: step.point.x, y: step.point.y } } : {}),
				...(step.box ? { box: { x: step.box.x, y: step.box.y, w: step.box.w, h: step.box.h } } : {}),
				...(step.text ? { label: step.text } : {}),
				...(step.stepNum !== undefined ? { step: step.stepNum } : {}),
			});
			if (annotations.length >= 32) break;
		}
		return annotations;
	}

	private clearFrontmostOverlay(): void {
		const overlay = this.deps.desktopControl.overlay;
		if (!overlay || !this.frontmostOverlayVisible) return;
		this.frontmostOverlayVisible = false;
		void Promise.resolve(
			overlay.call(this.deps.desktopControl, { target: "frontmost", annotations: [] }),
		).catch(() => undefined);
	}

	private syncFrontmostOverlay(run: ActiveRun | null): void {
		const overlay = this.deps.desktopControl.overlay;
		if (!overlay) return;
		if (!run || run.target !== "frontmost") {
			this.clearFrontmostOverlay();
			return;
		}
		const annotations = this.buildFrontmostAnnotations(run);
		const answer = run.mode === "guide" && run.agentReply ? run.agentReply : undefined;
		if (annotations.length === 0 && !answer) {
			this.clearFrontmostOverlay();
			return;
		}
		this.frontmostOverlayVisible = true;
		void Promise.resolve(
			overlay.call(this.deps.desktopControl, {
				target: "frontmost",
				annotations,
				...(answer ? { answer } : {}),
			}),
		).catch(() => undefined);
	}

	private get locale(): string {
		return this.deps.locale();
	}

	private t(key: string, params?: Record<string, string | number>): string {
		return this.deps.t ? this.deps.t(key, params) : translateFarsight(key, this.locale, params);
	}

	/** 该 run 是否仍是当前活跃运行；被新指令/取消替换后旧异步链路不得再写状态。 */
	private isCurrent(run: ActiveRun): boolean {
		return this.run === run;
	}

	isBusy(): boolean {
		return this.run?.active === true;
	}

	hasPendingConfirmation(): boolean {
		return (this.run?.pending.size ?? 0) > 0;
	}

	/** 用户手动接管（Esc / 点击页面 / 停止按钮）：立即中止当前执行并释放标注。 */
	pauseForHuman(): boolean {
		if (!this.run?.active) return false;
		this.cancel();
		this.deps.store.pushEvent({ type: "service", text: this.t("companion.service.pausedByHuman") });
		return true;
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

	/** 向系统请求某项跨应用权限（macOS 触发辅助功能/屏幕录制授权请求）。 */
	async requestPermission(kind: "microphone" | "accessibility" | "screenRecording"): Promise<boolean> {
		try {
			const result = await this.deps.desktopControl.permissionRequest({ permission: kind });
			return result.granted;
		} catch {
			return false;
		}
	}

	/** 接收一条转写文本（来自流式 ASR / 本地精修 / 全双工任一档）。 */
	async handleTranscript(
		text: string,
		source: "stream" | "local" | "duplex" = "stream",
	): Promise<FarsightExecutionRecord | null> {
		let goal = text.trim();
		if (!goal) return null;
		if ((source === "stream" || source === "duplex") && this.deps.refineTranscript) {
			try {
				const refined = (await this.deps.refineTranscript(goal))?.trim();
				if (refined && refined.length <= Math.max(goal.length * 2, 60)) goal = refined;
			} catch {
				// 校对失败时保留原始转写继续执行。
			}
		}
		this.deps.store.pushEvent({ type: "transcript", source, text: goal });
		this.rememberHistory({ role: "user", text: goal });

		const prefs = readFarsightPrefs();
		const run: ActiveRun = {
			goal,
			mode: prefs.mode,
			target: prefs.controlTarget,
			round: 1,
			startedAt: this.deps.now?.() ?? Date.now(),
			steps: [],
			trace: [],
			commands: [],
			pending: new Map(),
			queue: [],
			elements: new Map(),
			failedActions: new Map(),
			active: true,
			needsNextRound: false,
		};
		// 新指令取代旧运行：旧异步链路通过 run 身份校验自行停止，不再影响新运行的状态。
		if (this.run) this.run.active = false;
		this.run = run;
		this.clearFrontmostOverlay();
		this.deps.store.beginExecution({ goal, mode: run.mode, target: run.target, steps: [], trace: [] });

		// 1. 即时指令（零模型）
		const instant = matchInstantCommand(goal, run.mode, this.locale);
		if (instant) {
			this.deps.store.pushEvent({ type: "command", via: "instant", text: instant.reply });
			run.agentReply = instant.reply;
			await this.runCommands(run, instant.commands, "instant");
			return this.finalize(run);
		}

		// 2. 读取目标元素表（自有窗口免权限；前台应用需要辅助功能）
		let elements: DesktopElement[] = [];
		try {
			const snapshot = await this.deps.desktopControl.elementSnapshot({ target: run.target });
			if (!this.isCurrent(run)) return null;
			elements = [...snapshot.elements];
			run.snapshotRevision = snapshot.revision;
			for (const element of elements) run.elements.set(element.n, element);
		} catch (error) {
			if (!this.isCurrent(run)) return null;
			const message = errorMessage(error);
			if (run.target === "frontmost" && classifyStepFailure(message) === "permission") {
				this.deps.store.pushEvent({
					type: "service",
					text: this.t("companion.permission.readFrontmost"),
				});
				run.steps.push({
					id: this.nextStepId(),
					text: this.t("companion.step.readFrontmost"),
					target: "frontmost",
					status: "failed",
					kind: "observe",
					note: message,
					round: 1,
				});
				run.agentReply = this.t("companion.reply.cannotReadFrontmost");
				return this.finalize(run);
			}
			// 其他读取失败继续走规划器；动作执行会各自报告失败。
		}
		if (!this.isCurrent(run)) return null;

		// 3. 快速规则（正则）
		const quick = matchQuickRule(goal, elements, this.locale, run.mode);
		if (quick) {
			this.deps.store.pushEvent({ type: "command", via: "quick", text: quick.reply });
			run.agentReply = quick.reply;
			// open_os 步骤本身会调用 openExternal；这里不重复打开链接。
			await this.runCommands(run, quick.commands, "quick");
			return this.finalize(run);
		}

		// 4. 本地规划器（Agent 模型）；屏幕操控关闭时降级为快捷直控
		if (!prefs.screenControl) {
			this.deps.store.pushEvent({ type: "service", text: this.t("companion.screenControl.skipped") });
			run.agentReply = this.t("companion.reply.screenControlOff");
			return this.finalize(run);
		}
		const outcome = await this.runPlannerRounds(run, prefs);
		if (!this.isCurrent(run)) return null;
		if (outcome === "unavailable" && run.steps.length === 0) {
			if (run.planError) {
				run.steps.push({
					id: this.nextStepId(),
					text: this.t("companion.step.screenPermission"),
					target: run.target,
					status: "failed",
					kind: "observe",
					note: run.planError,
					round: run.round,
				});
				run.agentReply = run.planError;
				this.deps.store.updateExecution({ steps: [...run.steps] });
				return this.finalize(run);
			}
			// 未识别的指令不再自动发到宿主对话，避免和用户当前会话串台；明确的 Agent 指令由快速规则处理。
			if (!this.isCurrent(run)) return null;
			this.deps.store.pushEvent({ type: "service", text: this.t("companion.service.localPlannerUnavailable") });
			run.steps.push({
				text: this.t("companion.step.callLocalPlanner"),
				target: "-",
				status: "failed",
				kind: "plan",
				note: this.t("companion.note.serviceFailed"),
				round: 1,
			});
			run.agentReply = this.t("companion.reply.plannerFailed");
			return this.finalize(run);
		}
		if (outcome === "pending") return null;
		return this.finalize(run);
	}

	private setModelTrace(
		run: ActiveRun,
		text: string,
		status: FarsightTraceEntry["status"],
		round = run.round,
	): void {
		const existing = run.trace.find((entry) => entry.kind === "model" && entry.round === round);
		if (existing) {
			existing.text = text;
			existing.status = status;
		} else {
			run.trace.push({
				id: `trace-${run.trace.length + 1}-${round}`,
				kind: "model",
				text,
				status,
				round,
			});
		}
		this.deps.store.updateExecution({ trace: run.trace.map((entry) => ({ ...entry })) });
	}

	private setRoundTraceStatus(run: ActiveRun, round: number, status: FarsightTraceEntry["status"]): void {
		let changed = false;
		for (const entry of run.trace) {
			if (entry.kind === "model" && entry.round === round && entry.status === "streaming") {
				entry.status = status;
				changed = true;
			}
		}
		if (changed) this.deps.store.updateExecution({ trace: run.trace.map((entry) => ({ ...entry })) });
	}

	private finishTrace(run: ActiveRun, reply: string | undefined): void {
		for (const entry of run.trace) {
			if (entry.status === "streaming") entry.status = "done";
		}
		if (reply && !run.trace.some((entry) => entry.kind === "reply")) {
			run.trace.push({ id: `trace-${run.trace.length + 1}-reply`, kind: "reply", text: reply, status: "done" });
		}
	}

	/** 单轮规划：重新读取元素表与截图，依次尝试本地看屏模型和 Agent 规划。 */
	private async planRound(
		run: ActiveRun,
		prefs: FarsightPrefs,
		onStreamed?: (command: FarsightCommand) => void,
	): Promise<{ commands: FarsightCommand[]; streamed: number } | null> {
		let elements: DesktopElement[] = [];
		try {
			const snapshot = await this.deps.desktopControl.elementSnapshot({ target: run.target });
			if (!this.isCurrent(run)) return null;
			elements = [...snapshot.elements];
			run.snapshotRevision = snapshot.revision;
			run.elements = new Map(elements.map((element) => [element.n, element]));
		} catch {
			// 元素表读取失败时继续走规划器；动作执行会各自报告失败。
		}
		const history = this.history.slice(-2);
		const previousSteps = run.steps.map((step) => step.text);
		const visionPlanner = this.deps.visionPlanner ?? planWithLocalVision;
		const onModelText = (text: string): void => {
			if (!this.isCurrent(run)) return;
			this.setModelTrace(run, text, "streaming", run.round);
		};
		let planned: FarsightCommand[] | null = null;
		let streamed = 0;
		// 截图同时供本地 VLM 和宿主多模态 Agent 模型使用；宿主模型不支持图片时会自动退回元素表。
		let screenshot: { revision: number; dataUrl: string } | null = null;
		try {
			screenshot = await this.deps.desktopControl.screenSnapshot({ target: run.target });
		} catch (error) {
			if (!this.isCurrent(run)) return null;
			const message = errorMessage(error);
			if (run.target === "frontmost" && classifyStepFailure(message) === "permission") {
				const needsScreen = /screen|屏幕|录制/i.test(message);
				run.planError = this.t(
					needsScreen
						? "companion.permission.screenRecording"
						: "companion.permission.accessibility",
				);
				this.deps.store.pushEvent({ type: "service", text: run.planError });
				return null;
			}
		}
		if (!this.isCurrent(run)) return null;
		if (screenshot) run.snapshotRevision = screenshot.revision;
		if (prefs.visionModel && usesLocalVisionEndpoint(prefs.visionModel)) {
			if (screenshot) {
				const streamHook = onStreamed
					? (command: FarsightCommand): void => {
							streamed += 1;
							onStreamed(command);
						}
					: undefined;
				try {
					planned = await visionPlanner({
						screenshotDataUrl: screenshot.dataUrl,
						elements,
						goal: run.goal,
						mode: run.mode,
						locale: this.locale,
						visionModel: prefs.visionModel,
						history,
						round: run.round,
						previousSteps,
						onText: onModelText,
						...(streamHook ? { onCommand: streamHook } : {}),
					});
				} catch {
					planned = null;
				}
			}
			if (!this.isCurrent(run)) return null;
			if (!planned && streamed > 0) return { commands: [], streamed };
			if (!planned) {
				this.deps.store.pushEvent({
					type: "service",
					text: this.t("companion.service.visionFallback"),
				});
			}
		}
		if (!planned) {
			planned = await planWithAgent(this.deps.ai, {
				goal: run.goal,
				mode: run.mode,
				elements,
				locale: this.locale,
				history,
				round: run.round,
				previousSteps,
				onModelText,
				...(screenshot ? { screenshotDataUrl: screenshot.dataUrl } : {}),
			});
		}
		if (!this.isCurrent(run)) return null;
		this.setRoundTraceStatus(run, run.round, planned ? "done" : "failed");
		if (!planned) return null;
		return { commands: planned, streamed };
	}

	/**
	 * 多轮规划闭环：规划器在跨页动作后输出 `next` 时重新截图并进入下一轮（最多 4 轮），
	 * 输出 `done` 或不带 `next` 时收尾；遇到待确认步骤暂停，确认后继续。
	 */
	private async runPlannerRounds(
		run: ActiveRun,
		prefs: FarsightPrefs,
	): Promise<"ok" | "unavailable" | "pending"> {
		let plannedAny = false;
		while (run.round <= MAX_PLAN_ROUNDS) {
			if (!this.isCurrent(run)) return "ok";
			this.deps.store.updateExecution({ round: run.round });
			run.needsNextRound = false;
			// 流式规划：每解析出一行指令就入队并串行执行，不必等整轮输出结束。
			let queuedInRound = 0;
			let streamChain: Promise<void> = Promise.resolve();
			const handleStreamed = (command: FarsightCommand): void => {
				if (queuedInRound >= MAX_COMMANDS || !this.isCurrent(run)) return;
				queuedInRound += 1;
				run.commands.push(command);
				run.queue.push(command);
				streamChain = streamChain.then(() => this.drainQueue(run)).catch(() => undefined);
			};
			const plan = await this.planRound(run, prefs, handleStreamed);
			await streamChain;
			if (!this.isCurrent(run)) return "ok";
			if (!plan) return plannedAny ? "ok" : "unavailable";
			plannedAny = true;
			this.deps.store.pushEvent({
				type: "command",
				via: "planner",
				text: plan.commands.map((cmd) => cmd.raw).join(" · ") || this.t("companion.command.none"),
			});
			const remaining = plan.commands.slice(plan.streamed);
			if (remaining.length > 0) await this.runCommands(run, remaining, "planner");
			if (!this.isCurrent(run)) return "ok";
			if (run.pending.size > 0) return "pending";
			const wantsNext = run.needsNextRound && run.mode !== "guide" && run.round < MAX_PLAN_ROUNDS;
			if (!wantsNext) break;
			run.round += 1;
		}
		return "ok";
	}

	private async runCommands(run: ActiveRun, commands: FarsightCommand[], _via: string): Promise<void> {
		if (!this.isCurrent(run)) return;
		run.commands.push(...commands);
		run.queue.push(...commands.slice(0, MAX_COMMANDS));
		await this.drainQueue(run);
	}

	private async drainQueue(run: ActiveRun): Promise<void> {
		while (this.isCurrent(run) && run.queue.length > 0 && run.pending.size === 0) {
			const command = run.queue.shift();
			if (!command) break;
			await this.processCommand(run, command);
		}
	}

	private nextStepId(): string {
		this.stepCounter += 1;
		return `step-${this.stepCounter}`;
	}

	private async processCommand(run: ActiveRun, command: FarsightCommand): Promise<void> {
		if (!this.isCurrent(run)) return;

		if (command.verb === "next") {
			run.needsNextRound = true;
			return;
		}
		if (command.verb === "say") {
			run.agentReply = command.text;
			if (command.text && run.mode === "guide" && run.target === "own-window") {
				this.deps.store.setAnswer(command.text);
			}
			if (command.text) this.deps.speak?.(command.text);
			if (run.target === "frontmost") this.syncFrontmostOverlay(run);
			return;
		}
		if (command.verb === "done" || command.verb === "answer") {
			if (command.text) run.agentReply = command.text;
			if (command.text && command.verb === "answer" && run.target === "own-window") {
				this.deps.store.setAnswer(command.text);
			}
			if (run.target === "frontmost") this.syncFrontmostOverlay(run);
			return;
		}
		if (command.verb === "clear") {
			this.deps.store.clearAnnotations();
			this.clearFrontmostOverlay();
			return;
		}

		const stepId = this.nextStepId();
		const action = commandToAction(command);
		const geometry = commandGeometry(command, run.elements);
		const step: OperationStep = {
			id: stepId,
			text: command.label ?? command.raw,
			target: command.elementId !== undefined ? `#${command.elementId}` : command.x !== undefined ? `(${command.x},${command.y})` : command.target ?? "-",
			status: "pending",
			kind: command.verb === "open_os" ? "launchApp" : command.verb === "el_click" ? (command.doubleClick ? "double" : "click") : command.verb === "el_type" ? "type" : command.verb,
			round: run.round,
			...(geometry ? geometry : {}),
		};
		run.steps.push(step);
		this.deps.store.updateExecution({ steps: [...run.steps] });

		if (command.verb.startsWith("guide_")) {
			step.status = "done";
			step.note = this.t("companion.note.guideOverlay");
			this.deps.store.updateExecution({ steps: [...run.steps] });
			// 自有窗口在 DOM 标注层显示；跨应用模式写入原生浮层，不往 Astravia 窗口内错位绘制。
			if (run.target === "own-window") this.deps.store.upsertAnnotation(step);
			else this.syncFrontmostOverlay(run);
			return;
		}

		const assessed = assessCommandRisk(command, run.elements);
		// 自动执行模式下指令直接执行，不再二次弹确认；仅预演模式需要逐步确认。
		const needsConfirm = run.mode === "dry-run" && MUTATING_VERBS.has(command.verb);
		if (needsConfirm) {
			step.status = "confirm";
			step.note = assessed.riskReason ?? this.t("companion.note.dryRunConfirm");
			run.pending.set(stepId, { step, command: assessed, action });
			this.deps.store.updateExecution({ steps: [...run.steps] });
			if (run.target === "frontmost") this.syncFrontmostOverlay(run);
			return;
		}
		await this.executeStep(run, step, assessed, action);
	}

	private async refreshOwnWindowSnapshot(run: ActiveRun): Promise<boolean> {
		try {
			const snapshot = await this.deps.desktopControl.elementSnapshot({ target: run.target });
			run.snapshotRevision = snapshot.revision;
			run.elements = new Map(snapshot.elements.map((element) => [element.n, element]));
			return true;
		} catch {
			return false;
		}
	}

	private async executeStep(
		run: ActiveRun,
		step: OperationStep,
		command: FarsightCommand,
		action: DesktopAction | null,
		attempt = 0,
	): Promise<void> {
		if (!this.isCurrent(run)) return;
		const stepId = step.id ?? this.nextStepId();
		step.id = stepId;
		step.status = "running";
		this.deps.store.updateExecution({ steps: [...run.steps] });
		if (run.target === "frontmost") this.syncFrontmostOverlay(run);

		let effectiveAction = action;
		try {
			if (command.verb === "agent_stop") {
				const conversation = this.deps.conversation;
				if (!conversation) throw new Error(this.t("companion.error.noConversation"));
				await conversation.abort();
				if (!this.isCurrent(run)) return;
				run.failedActions.delete(stepId);
				step.status = "done";
				step.note = this.t("companion.note.aborted");
				run.agentReply = this.t("companion.reply.aborted");
				this.deps.store.updateExecution({ steps: [...run.steps] });
				return;
			}
			if (command.verb === "agent_restart") {
				const prompt = (command.text ?? "").trim();
				if (!prompt) throw new Error(this.t("companion.error.emptyPrompt"));
				const conversation = this.deps.conversation;
				if (!conversation) throw new Error(this.t("companion.error.noConversation"));
				await conversation.abort();
				const outcome = await conversation.sendPrompt(prompt);
				if (!this.isCurrent(run)) return;
				if (outcome?.status === "failed") {
					throw new Error(outcome.error?.message ?? this.t("companion.error.sendFailed"));
				}
				run.failedActions.delete(stepId);
				step.status = "done";
				step.note = this.t("companion.note.resent");
				run.agentReply = this.t("companion.reply.resent");
				this.deps.store.updateExecution({ steps: [...run.steps] });
				return;
			}
			if (command.verb === "agent_send") {
				const prompt = (command.text ?? "").trim();
				if (!prompt) throw new Error(this.t("companion.error.emptyPrompt"));
				const conversation = this.deps.conversation;
				if (!conversation) throw new Error(this.t("companion.error.noConversation"));
				const outcome = await conversation.sendPrompt(prompt);
				if (!this.isCurrent(run)) return;
				if (outcome?.status === "failed") {
					throw new Error(outcome.error?.message ?? this.t("companion.error.sendFailed"));
				}
				run.failedActions.delete(stepId);
				step.status = "done";
				step.note =
					outcome?.status === "queued"
						? this.t("companion.note.queued")
						: this.t("companion.note.sent");
				run.agentReply = this.t("companion.reply.sent");
				this.deps.store.updateExecution({ steps: [...run.steps] });
				return;
			}
			if (command.verb === "agent_task") {
				const task = (command.text ?? "").trim();
				if (!task) throw new Error(this.t("companion.error.emptyPrompt"));
				const conversation = this.deps.conversation;
				if (!conversation?.createTaskSession) throw new Error(this.t("companion.error.noConversation"));
				const prompt = `${task}\n\n${this.t("companion.agentTaskContext", { goal: run.goal })}`;
				const outcome = await conversation.createTaskSession(prompt);
				if (!this.isCurrent(run)) return;
				if (outcome.status === "failed") {
					throw new Error(outcome.error?.message ?? this.t("companion.error.sendFailed"));
				}
				run.failedActions.delete(stepId);
				step.kind = "agent";
				step.status = "done";
				step.note = this.t("companion.note.delegated");
				if (outcome.sessionPath) run.agentSessionPath = outcome.sessionPath;
				run.agentReply = this.t("companion.reply.delegated");
				this.deps.store.updateExecution({ steps: [...run.steps] });
				return;
			}
			if (command.verb === "pointer" && command.target) {
				const pointerResolver = this.deps.pointerResolver ?? resolvePointerWithDexter;
				const hint =
					command.x !== undefined && command.y !== undefined ? { x: command.x, y: command.y } : undefined;
				let resolved: DexterPointerResult | null = null;
				try {
					const shot = await this.deps.desktopControl.screenSnapshot({ target: run.target });
					if (!this.isCurrent(run)) return;
					run.snapshotRevision = shot.revision;
					resolved = await pointerResolver({
						screenshotDataUrl: shot.dataUrl,
						task: command.target,
						hint,
					});
				} catch {
					resolved = hint ? { x: hint.x, y: hint.y } : null;
				}
				if (!this.isCurrent(run)) return;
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
					await this.deps.openExternal(command.target);
				} else {
					await this.deps.desktopControl.launchApp({ name: command.target });
				}
				if (!this.isCurrent(run)) return;
				run.failedActions.delete(stepId);
				step.status = "done";
				step.note = this.t("companion.note.done");
				this.deps.store.updateExecution({ steps: [...run.steps] });
				return;
			}
			const resolvedAction = effectiveAction;
			if (!resolvedAction) {
				step.status = "failed";
				step.note = this.t("companion.note.noTarget");
				run.failedActions.set(stepId, { command, action });
				this.deps.store.updateExecution({ steps: [...run.steps] });
				return;
			}
			if (command.verb === "el_click" || command.verb === "el_type") {
				if (command.elementId !== undefined && !run.elements.has(command.elementId)) {
					if (attempt === 0 && (await this.refreshOwnWindowSnapshot(run))) {
						if (!this.isCurrent(run)) return;
						const refreshed = commandToAction(command);
						if (command.elementId !== undefined && run.elements.has(command.elementId) && refreshed) {
							this.deps.store.pushEvent({
								type: "service",
								text: this.t("companion.service.elementRefreshed", { id: command.elementId }),
							});
							await this.executeStep(run, step, command, refreshed, 1);
							return;
						}
					}
					if (!this.isCurrent(run)) return;
					step.status = "failed";
					step.note = this.t("companion.note.noTarget");
					run.failedActions.set(stepId, { command, action });
					this.deps.store.updateExecution({ steps: [...run.steps] });
					return;
				}
			}
			if (resolvedAction.type === "wait") {
				await new Promise((resolve) => setTimeout(resolve, Math.min(resolvedAction.milliseconds ?? 0, 4000)));
				if (!this.isCurrent(run)) return;
			} else {
				await this.deps.desktopControl.act({
					target: run.target,
					action: resolvedAction,
					...(run.snapshotRevision !== undefined ? { snapshotRevision: run.snapshotRevision } : {}),
				});
				if (!this.isCurrent(run)) return;
				// 动作后重新快照复核，刷新 revision 供下一步引用。
				try {
					const verification = await this.deps.desktopControl.elementSnapshot({ target: run.target });
					if (!this.isCurrent(run)) return;
					run.snapshotRevision = verification.revision;
					run.elements = new Map(verification.elements.map((element) => [element.n, element]));
					step.note = this.t("companion.note.verified");
				} catch {
					if (!this.isCurrent(run)) return;
					step.note = this.t("companion.note.unverified");
				}
			}
			run.failedActions.delete(stepId);
			step.status = "done";
		} catch (error) {
			if (!this.isCurrent(run)) return;
			const message = errorMessage(error);
			const kind = classifyStepFailure(message);
			if (attempt === 0 && canAutoRecover(kind) && (await this.refreshOwnWindowSnapshot(run))) {
				if (!this.isCurrent(run)) return;
				this.deps.store.pushEvent({
					type: "service",
					text: this.t("companion.service.stepRetried", { step: step.text, message }),
				});
				await this.executeStep(run, step, command, action, 1);
				return;
			}
			if (!this.isCurrent(run)) return;
			step.status = "failed";
			step.note = message;
			run.failedActions.set(stepId, { command, action });
			// 权限被拒或屏幕共享结束：自动降级到快捷直控，避免反复撞权限。
			if (kind === "permission" && readFarsightPrefs().screenControl) {
				writeFarsightPrefs({ screenControl: false });
				this.deps.store.pushEvent({
					type: "service",
					text: this.t("companion.service.permissionDenied"),
				});
			}
		}
		if (!this.isCurrent(run)) return;
		this.deps.store.updateExecution({ steps: [...run.steps] });
	}

	/** 安全门 / 预演模式的确认入口：只重放这一条动作，不影响已完成步骤。只在当前运行上生效。 */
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
			await this.executeStep(run, pending.step, pending.command, pending.action);
		} else {
			pending.step.status = "done";
			pending.step.note = this.t("companion.note.skipped");
			this.deps.store.updateExecution({ steps: [...run.steps] });
			if (run.target === "frontmost") this.syncFrontmostOverlay(run);
		}
		if (!this.isCurrent(run)) return null;
		await this.drainQueue(run);
		if (!this.isCurrent(run)) return null;
		if (
			run.pending.size === 0 &&
			run.queue.length === 0 &&
			run.needsNextRound &&
			run.mode !== "guide" &&
			run.round < MAX_PLAN_ROUNDS
		) {
			run.round += 1;
			const outcome = await this.runPlannerRounds(run, readFarsightPrefs());
			if (!this.isCurrent(run)) return null;
			if (outcome === "pending") return null;
		}
		if (!this.isCurrent(run)) return null;
		if (run.queue.length === 0 && run.pending.size === 0) return this.finalize(run);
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
		await this.executeStep(run, step, failed.command, failed.action);
	}

	private summarizeSteps(steps: readonly OperationStep[]): string {
		const done = steps.filter((step) => step.status === "done").length;
		const failed = steps.filter((step) => step.status === "failed").length;
		const header =
			failed === 0
				? this.t("companion.reply.completedSummary", { count: steps.length })
				: this.t("companion.reply.partialSummary", { done, total: steps.length });
		const lines = steps.map((step, index) => {
			const target = step.target && step.target !== "-" && step.target !== "frontmost" ? ` → ${step.target}` : "";
			const note = step.note ? `（${step.note}）` : "";
			return `${index + 1}. ${step.text}${target}${note}`;
		});
		return `${header}\n${lines.join("\n")}`;
	}

	private async finalize(run: ActiveRun): Promise<FarsightExecutionRecord | null> {
		if (!this.isCurrent(run)) return null;
		if (run.pending.size > 0 || run.queue.length > 0) return null;
		run.active = false;
		const now = this.deps.now?.() ?? Date.now();
		const failed = run.steps.filter((step) => step.status === "failed").length;
		const status: FarsightExecutionRecord["status"] =
			failed === 0 ? "done" : failed === run.steps.length ? "failed" : "partial";
		const reply =
			run.agentReply ??
			(run.steps.length === 0 ? stopReasonText(run.mode, this.locale) : this.summarizeSteps(run.steps));
		this.finishTrace(run, reply);
		const record: FarsightExecutionRecord = {
			id: `exec-${now.toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`,
			goal: run.goal,
			startedAt: new Date(run.startedAt).toISOString(),
			durationMs: Math.max(0, now - run.startedAt),
			rounds: run.round,
			status,
			steps: run.steps.map((step) => ({ ...step })),
			agentReply: reply,
			trace: run.trace.map((entry) => ({ ...entry })),
			...(run.agentSessionPath ? { agentSessionPath: run.agentSessionPath } : {}),
		};
		await this.deps.repository.save(record).catch(() => undefined);
		// 等待落盘期间可能已有新指令接管：旧运行不得清理新运行的 active / overlay / 语音状态。
		if (!this.isCurrent(run)) return record;
		run.needsNextRound = false;
		if (run.target === "frontmost") {
			if (run.mode === "guide") {
				this.syncFrontmostOverlay({ ...run, ...(record.agentReply ? { agentReply: record.agentReply } : {}) });
			} else {
				this.clearFrontmostOverlay();
			}
		}
		if (failed > 0) {
			const text = this.t("companion.service.failedSteps", { count: failed });
			this.deps.store.pushEvent({ type: "service", text });
			// 保留失败运行，活动面板可直接重试失败步骤或交给 Agent 修复。
		} else {
			this.deps.store.clearActive();
			this.run = null;
		}
		if (record.agentReply) {
			this.rememberHistory({ role: "assistant", text: record.agentReply });
			if (run.mode === "guide" && run.target === "own-window") {
				this.deps.store.setAnswer(record.agentReply);
			}
			if (readFarsightPrefs().ttsOn) this.deps.speak?.(record.agentReply);
		}
		return record;
	}

	/** 自愈：把失败步骤的上下文发回宿主活动会话，由 Agent 检查窗口并修复。 */
	async recoverWithAgent(stepId: string): Promise<void> {
		const run = this.run;
		const conversation = this.deps.conversation;
		if (!run || !conversation) return;
		const step = run.steps.find((candidate) => candidate.id === stepId);
		if (!step) return;
		const prompt = buildRecoveryPrompt({
			goal: run.goal,
			stepText: step.text,
			note: step.note ?? "",
			locale: this.locale,
		});
		try {
			const outcome = await conversation.sendPrompt(prompt);
			if (!this.isCurrent(run)) return;
			if (outcome?.status === "failed") {
				throw new Error(outcome.error?.message ?? this.t("companion.error.sendFailed"));
			}
			step.note = this.t("companion.note.stepHandedToAgent");
			this.deps.store.pushEvent({
				type: "service",
				text: this.t("companion.service.handedStepToAgent", { step: step.text }),
			});
		} catch (error) {
			if (!this.isCurrent(run)) return;
			step.note = errorMessage(error);
		}
		if (!this.isCurrent(run)) return;
		this.deps.store.updateExecution({ steps: [...run.steps] });
	}

	/** 取消当前执行（关闭弹窗/用户显式取消）。 */
	cancel(): void {
		if (this.run) this.run.active = false;
		this.run = null;
		this.deps.store.clearActive();
		this.deps.store.clearAnnotations();
		this.clearFrontmostOverlay();
	}
}

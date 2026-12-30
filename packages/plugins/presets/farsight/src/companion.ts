import type {
	PluginAiApi,
	PluginDesktopAction as DesktopAction,
	PluginDesktopControlApi,
	PluginDesktopElement as DesktopElement,
	PluginDesktopOverlayAnnotation,
	PluginDesktopTarget as DesktopTarget,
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
import { matchInstantCommand } from "./instant-commands";
import type { FarsightExecutionRecord, FarsightMode, FarsightPrefs, OperationStep } from "./model";
import { planWithAgent } from "./planner";
import { readFarsightPrefs, writeFarsightPrefs } from "./preferences";
import { matchQuickRule } from "./quick-rules";
import { buildRecoveryPrompt, canAutoRecover, classifyStepFailure } from "./recovery";
import type { FarsightRepository } from "./repository";
import {
	planWithLocalVision,
	type PlannerHistoryMessage,
	type VisionPlanInput,
} from "./vision-planner";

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
	/** 宿主活动会话控制：紧急停止与把失败步骤交给 Agent。 */
	conversation?: {
		abort(): Promise<void>;
		sendPrompt(text: string): Promise<{ status: string; error?: { message?: string } }>;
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
}

const MAX_COMMANDS = 12;
const MAX_PLAN_ROUNDS = 4;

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
		this.rememberHistory({ role: "user", text: goal });

		const prefs = readFarsightPrefs();
		const run: ActiveRun = {
			goal,
			mode: prefs.mode,
			target: prefs.controlTarget,
			round: 1,
			startedAt: this.deps.now?.() ?? Date.now(),
			steps: [],
			commands: [],
			pending: new Map(),
			queue: [],
			elements: new Map(),
			failedActions: new Map(),
			active: true,
			needsNextRound: false,
		};
		this.run = run;
		this.clearFrontmostOverlay();
		this.deps.store.beginExecution({ goal, mode: run.mode, target: run.target, steps: [] });

		// 1. 即时指令（零模型）
		const instant = matchInstantCommand(goal, run.mode, this.locale);
		if (instant) {
			this.deps.store.pushEvent({ type: "command", via: "instant", text: instant.reply });
			run.agentReply = instant.reply;
			await this.runCommands(instant.commands, "instant");
			return this.finalize();
		}

		// 2. 读取目标元素表（自有窗口免权限；前台应用需要辅助功能）
		let elements: DesktopElement[] = [];
		try {
			const snapshot = await this.deps.desktopControl.elementSnapshot({ target: run.target });
			elements = [...snapshot.elements];
			run.snapshotRevision = snapshot.revision;
			for (const element of elements) run.elements.set(element.n, element);
		} catch (error) {
			const message = errorMessage(error);
			if (run.target === "frontmost" && classifyStepFailure(message) === "permission") {
				this.deps.store.pushEvent({
					type: "service",
					text: this.zh
						? "读取前台应用需要辅助功能权限，请先在系统设置中授权"
						: "Reading the frontmost app needs Accessibility permission; grant it in system settings first",
				});
				run.steps.push({
					id: this.nextStepId(),
					text: this.zh ? "读取前台应用元素" : "Read frontmost app elements",
					target: "frontmost",
					status: "failed",
					kind: "observe",
					note: message,
					round: 1,
				});
				run.agentReply = this.zh
					? "无法读取前台应用：请先授予辅助功能权限（macOS），或切回「自有窗口」。"
					: "Cannot read the frontmost app: grant Accessibility permission first, or switch back to own window.";
				return this.finalize();
			}
			// 其他读取失败继续走规划器；动作执行会各自报告失败。
		}

		// 3. 快速规则（正则）
		const quick = matchQuickRule(goal, elements, this.locale, run.mode);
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
		const outcome = await this.runPlannerRounds(run, prefs);
		if (outcome === "unavailable" && run.steps.length === 0) {
			if (run.planError) {
				run.steps.push({
					id: this.nextStepId(),
					text: this.zh ? "看屏权限检查" : "Screen capture permission check",
					target: run.target,
					status: "failed",
					kind: "observe",
					note: run.planError,
					round: run.round,
				});
				run.agentReply = run.planError;
				this.deps.store.updateExecution({ steps: [...run.steps] });
				return this.finalize();
			}
			// 本地看屏规划不可用（未配置模型 / 服务未启动 / 输出无法解析）时，
			// 把用户原话交给宿主 Agent 继续干活，而不是静默返回「已执行」。
			const conversation = this.deps.conversation;
			if (conversation) {
				try {
					const sent = await conversation.sendPrompt(run.goal);
					if (sent?.status === "failed") {
						throw new Error(sent.error?.message ?? (this.zh ? "发送失败" : "send failed"));
					}
					const note = this.zh ? "已交给宿主 Agent 执行" : "Handed to host agent";
					this.deps.store.pushEvent({
						type: "service",
						text: this.zh
							? "本地看屏模型不可用，已把指令交给宿主 Agent 执行"
							: "Local vision planner unavailable; handed the instruction to the host agent",
					});
					run.steps.push({
						id: this.nextStepId(),
						text: this.zh ? "交给 Agent 执行" : "Hand to agent",
						target: "-",
						status: "done",
						kind: "agent",
						note: sent?.status === "queued" ? (this.zh ? "已排队" : "queued") : note,
						round: run.round,
					});
					run.agentReply = this.zh
						? "本地看屏模型暂不可用，已把指令交给宿主 Agent 继续执行。"
						: "The local vision planner is unavailable; the instruction was handed to the host agent.";
					this.deps.store.updateExecution({ steps: [...run.steps] });
					return this.finalize();
				} catch (error) {
					const message = errorMessage(error);
					this.deps.store.pushEvent({
						type: "service",
						text: this.zh ? `交给宿主 Agent 失败：${message}` : `Handing to the host agent failed: ${message}`,
					});
				}
			}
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
		if (outcome === "pending") return null;
		return this.finalize();
	}

	/** 单轮规划：重新读取元素表与截图，依次尝试本地看屏模型和 Agent 规划。 */
	private async planRound(
		run: ActiveRun,
		prefs: FarsightPrefs,
		onStreamed?: (command: FarsightCommand) => void,
	): Promise<{ commands: FarsightCommand[]; streamed: number } | null> {
		const zh = this.zh;
		let elements: DesktopElement[] = [];
		try {
			const snapshot = await this.deps.desktopControl.elementSnapshot({ target: run.target });
			elements = [...snapshot.elements];
			run.snapshotRevision = snapshot.revision;
			run.elements = new Map(elements.map((element) => [element.n, element]));
		} catch {
			// 元素表读取失败时继续走规划器；动作执行会各自报告失败。
		}
		const history = this.history.slice(-2);
		const previousSteps = run.steps.map((step) => step.text);
		const visionPlanner = this.deps.visionPlanner ?? planWithLocalVision;
		let planned: FarsightCommand[] | null = null;
		let streamed = 0;
		if (prefs.visionModel) {
			let screenshot: { revision: number; dataUrl: string } | null = null;
			try {
				screenshot = await this.deps.desktopControl.screenSnapshot({ target: run.target });
			} catch (error) {
				const message = errorMessage(error);
				if (run.target === "frontmost" && classifyStepFailure(message) === "permission") {
					const needsScreen = /screen|屏幕|录制/i.test(message);
					run.planError = needsScreen
						? zh
							? "读取前台应用画面需要屏幕录制权限，请先在系统设置中授权后重试"
							: "Capturing the frontmost app needs Screen Recording permission; grant it in system settings and retry"
						: zh
							? "读取前台应用需要辅助功能权限，请先在系统设置中授权后重试"
							: "Reading the frontmost app needs Accessibility permission; grant it in system settings and retry";
					this.deps.store.pushEvent({ type: "service", text: run.planError });
					return null;
				}
			}
			if (screenshot) {
				run.snapshotRevision = screenshot.revision;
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
						...(streamHook ? { onCommand: streamHook } : {}),
					});
				} catch {
					planned = null;
				}
			}
			if (!planned && streamed > 0) return { commands: [], streamed };
			if (!planned) {
				this.deps.store.pushEvent({
					type: "service",
					text: zh ? "本地看屏模型不可用，回退 Agent 规划" : "Local vision model unavailable; falling back to the agent planner",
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
			});
		}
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
			this.deps.store.updateExecution({ round: run.round });
			run.needsNextRound = false;
			// 流式规划：每解析出一行指令就入队并串行执行，不必等整轮输出结束。
			let queuedInRound = 0;
			let streamChain: Promise<void> = Promise.resolve();
			const handleStreamed = (command: FarsightCommand): void => {
				if (queuedInRound >= MAX_COMMANDS) return;
				queuedInRound += 1;
				run.commands.push(command);
				run.queue.push(command);
				streamChain = streamChain.then(() => this.drainQueue()).catch(() => undefined);
			};
			const plan = await this.planRound(run, prefs, handleStreamed);
			await streamChain;
			if (!plan) return plannedAny ? "ok" : "unavailable";
			plannedAny = true;
			this.deps.store.pushEvent({
				type: "command",
				via: "planner",
				text: plan.commands.map((cmd) => cmd.raw).join(" · ") || "(无指令)",
			});
			const remaining = plan.commands.slice(plan.streamed);
			if (remaining.length > 0) await this.runCommands(remaining, "planner");
			if (run.pending.size > 0) return "pending";
			const wantsNext = run.needsNextRound && run.mode !== "guide" && run.round < MAX_PLAN_ROUNDS;
			if (!wantsNext) break;
			run.round += 1;
		}
		return "ok";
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
			step.note = zh ? "引导标注" : "guide overlay";
			this.deps.store.updateExecution({ steps: [...run.steps] });
			// 自有窗口在 DOM 标注层显示；跨应用模式写入原生浮层，不往 Astravia 窗口内错位绘制。
			if (run.target === "own-window") this.deps.store.upsertAnnotation(step);
			else this.syncFrontmostOverlay(run);
			return;
		}

		const assessed = assessCommandRisk(command, run.elements);
		const needsConfirm = assessed.risk === "confirm" || (run.mode === "dry-run" && MUTATING_VERBS.has(command.verb));
		if (needsConfirm) {
			step.status = "confirm";
			step.note = assessed.riskReason ?? (zh ? "预演模式需确认" : "dry-run confirmation required");
			run.pending.set(stepId, { step, command: assessed, action });
			this.deps.store.updateExecution({ steps: [...run.steps] });
			if (run.target === "frontmost") this.syncFrontmostOverlay(run);
			return;
		}
		await this.executeStep(step, assessed, action);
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
		step: OperationStep,
		command: FarsightCommand,
		action: DesktopAction | null,
		attempt = 0,
	): Promise<void> {
		const run = this.run;
		if (!run) return;
		const zh = this.zh;
		const stepId = step.id ?? this.nextStepId();
		step.id = stepId;
		step.status = "running";
		this.deps.store.updateExecution({ steps: [...run.steps] });
		if (run.target === "frontmost") this.syncFrontmostOverlay(run);

		let effectiveAction = action;
		try {
			if (command.verb === "agent_stop") {
				const conversation = this.deps.conversation;
				if (!conversation) throw new Error(zh ? "未接入宿主会话" : "host conversation unavailable");
				await conversation.abort();
				run.failedActions.delete(stepId);
				step.status = "done";
				step.note = zh ? "已中止" : "aborted";
				run.agentReply = zh ? "已中止当前 Agent。" : "Stopped the current agent.";
				this.deps.store.updateExecution({ steps: [...run.steps] });
				return;
			}
			if (command.verb === "agent_restart") {
				const prompt = (command.text ?? "").trim();
				if (!prompt) throw new Error(zh ? "没有可发送的内容" : "empty prompt");
				const conversation = this.deps.conversation;
				if (!conversation) throw new Error(zh ? "未接入宿主会话" : "host conversation unavailable");
				await conversation.abort();
				const outcome = await conversation.sendPrompt(prompt);
				if (outcome?.status === "failed") {
					throw new Error(outcome.error?.message ?? (zh ? "发送失败" : "send failed"));
				}
				run.failedActions.delete(stepId);
				step.status = "done";
				step.note = zh ? "已打断并重发" : "stopped and resent";
				run.agentReply = zh ? "已中止旧任务并重发新要求。" : "Stopped the old task and resent the new request.";
				this.deps.store.updateExecution({ steps: [...run.steps] });
				return;
			}
			if (command.verb === "agent_send") {
				const prompt = (command.text ?? "").trim();
				if (!prompt) throw new Error(zh ? "没有可发送的内容" : "empty prompt");
				const conversation = this.deps.conversation;
				if (!conversation) throw new Error(zh ? "未接入宿主会话" : "host conversation unavailable");
				const outcome = await conversation.sendPrompt(prompt);
				if (outcome?.status === "failed") {
					throw new Error(outcome.error?.message ?? (zh ? "发送失败" : "send failed"));
				}
				run.failedActions.delete(stepId);
				step.status = "done";
				step.note = outcome?.status === "queued" ? (zh ? "已排队" : "queued") : zh ? "已发送" : "sent";
				run.agentReply = zh ? "已发给 Agent 开始执行。" : "Sent to the agent.";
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
					if (attempt === 0 && (await this.refreshOwnWindowSnapshot(run))) {
						const refreshed = commandToAction(command);
						if (command.elementId !== undefined && run.elements.has(command.elementId) && refreshed) {
							this.deps.store.pushEvent({
								type: "service",
								text: zh ? `元素 #${command.elementId} 未找到，已刷新元素表并重试` : `Element #${command.elementId} missing; refreshed the element tree and retried`,
							});
							await this.executeStep(step, command, refreshed, 1);
							return;
						}
					}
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
					target: run.target,
					action: resolvedAction,
					...(run.snapshotRevision !== undefined ? { snapshotRevision: run.snapshotRevision } : {}),
				});
				// 动作后重新快照复核，刷新 revision 供下一步引用。
				try {
					const verification = await this.deps.desktopControl.elementSnapshot({ target: run.target });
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
			const message = errorMessage(error);
			const kind = classifyStepFailure(message);
			if (attempt === 0 && canAutoRecover(kind) && (await this.refreshOwnWindowSnapshot(run))) {
				this.deps.store.pushEvent({
					type: "service",
					text: zh
						? `步骤「${step.text}」失败（${message}），已刷新快照并自动重试`
						: `Step "${step.text}" failed (${message}); refreshed the snapshot and retried`,
				});
				await this.executeStep(step, command, action, 1);
				return;
			}
			step.status = "failed";
			step.note = message;
			run.failedActions.set(stepId, { command, action });
			// 权限被拒或屏幕共享结束：自动降级到快捷直控，避免反复撞权限。
			if (kind === "permission" && readFarsightPrefs().screenControl) {
				writeFarsightPrefs({ screenControl: false });
				this.deps.store.pushEvent({
					type: "service",
					text: this.zh ? "屏幕操控权限被拒，已切换快捷直控" : "Screen control permission denied; switched to quick direct control",
				});
			}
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
			if (run.target === "frontmost") this.syncFrontmostOverlay(run);
		}
		await this.drainQueue();
		if (
			run.pending.size === 0 &&
			run.queue.length === 0 &&
			run.needsNextRound &&
			run.mode !== "guide" &&
			run.round < MAX_PLAN_ROUNDS
		) {
			run.round += 1;
			const outcome = await this.runPlannerRounds(run, readFarsightPrefs());
			if (outcome === "pending") return null;
		}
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
		run.needsNextRound = false;
		if (run.target === "frontmost") {
			if (run.mode === "guide") {
				this.syncFrontmostOverlay({ ...run, ...(record.agentReply ? { agentReply: record.agentReply } : {}) });
			} else {
				this.clearFrontmostOverlay();
			}
		}
		if (failed > 0) {
			const text = this.zh ? `有 ${failed} 步执行失败` : `${failed} step(s) failed`;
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
			if (outcome?.status === "failed") {
				throw new Error(outcome.error?.message ?? (this.zh ? "发送失败" : "send failed"));
			}
			step.note = this.zh ? "已交给 Agent 处理" : "handed to the agent";
			this.deps.store.pushEvent({
				type: "service",
				text: this.zh ? `已将失败步骤「${step.text}」交给 Agent 处理` : `Handed failed step "${step.text}" to the agent`,
			});
		} catch (error) {
			step.note = errorMessage(error);
		}
		this.deps.store.updateExecution({ steps: [...run.steps] });
	}

	/** 取消当前执行（关闭弹窗/用户显式取消）。 */
	cancel(): void {
		this.run = null;
		this.deps.store.clearActive();
		this.deps.store.clearAnnotations();
		this.clearFrontmostOverlay();
	}
}

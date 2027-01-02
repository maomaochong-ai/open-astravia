import type {
	PluginAiApi,
	PluginBrowserApi,
	PluginDesktopAction as DesktopAction,
	PluginDesktopControlApi,
	PluginDesktopElement as DesktopElement,
	PluginDesktopOverlayAnnotation,
	PluginDesktopTarget as DesktopTarget,
	PluginTranslate,
} from "@astravia-org/plugin-sdk";
import type { FarsightActivityStore, FarsightSubmissionKind } from "./activity-store";
import {
	browserGoalUrl,
	type FarsightBrowserContext,
	FarsightBrowserBridge,
	FarsightBuiltinBrowserBridge,
	type FarsightBrowserKind,
	isBrowserIntent,
	isBuiltinBrowserIntent,
	isExternalBrowserIntent,
	parseBrowserGoal,
} from "./browser-session";
import {
	assessCommandRisk,
	commandGeometry,
	commandToAction,
	MUTATING_VERBS,
	type FarsightCommand,
} from "./commands";
import { adviseFarsightDelegation } from "./delegation-policy";
import { type DexterPointerInput, type DexterPointerResult, resolvePointerWithDexter } from "./dexter-client";
import { translateFarsight } from "./i18n";
import { matchInstantCommand } from "./instant-commands";
import type {
	FarsightActivityEvent,
	FarsightExecutionRecord,
	FarsightMode,
	FarsightPrefs,
	FarsightTraceEntry,
	OperationStep,
} from "./model";
import { planWithAgent } from "./planner";
import { estimateRoundBudget, progressScore } from "./round-budget";
import { readFarsightPrefs, writeFarsightPrefs } from "./preferences";
import { isFastCandidateExecutable, matchControlRule, matchFastCandidate } from "./quick-rules";
import { buildRecoveryPrompt, canAutoRecover, classifyStepFailure } from "./recovery";
import type { FarsightRepository } from "./repository";
import {
	generateSuggestionsWithAi,
	type FarsightSuggestion,
	type SuggestionGenerationOptions,
} from "./suggestions";
import type { FarsightScreenTextLine } from "./screen-text";
import {
	planWithLocalVision,
	type PlannerHistoryMessage,
	type VisionPlanInput,
	usesLocalVisionEndpoint,
} from "./vision-planner";
import { sanitizeVoiceTranscript } from "./transcript-clean";

export interface FarsightTranscriptRefineContext {
	readonly mode: FarsightMode;
	readonly locale: string;
	readonly recent?: readonly { readonly role: "user" | "assistant"; readonly text: string }[];
}

export interface FarsightHostReply {
	readonly reply: string;
	readonly stopReason?: string;
	readonly sessionId?: string | null;
}

export interface FarsightHostReplyWatch {
	readonly promise: Promise<FarsightHostReply | null>;
	dispose(): void;
}

/** 监听宿主下一轮回复时可选的流式回调与超时覆盖。 */
export interface FarsightHostReplyWatchOptions {
	/** 本次等待归属的执行记录 id，供流式快照与记录页关联。 */
	readonly recordId?: string;
	/** 长任务/并行调研给宿主 Agent 更长的完成时间。 */
	readonly timeoutMs?: number;
	/** 宿主开始新一轮回答时触发。 */
	readonly onTurnStart?: () => void;
	/** 宿主流式输出新的助手文本（累计全文 + 本次增量）。 */
	readonly onText?: (text: string, delta: string) => void;
}

export interface FarsightCompanionDeps {
	desktopControl: PluginDesktopControlApi;
	browser?: PluginBrowserApi;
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
	refineTranscript?: (text: string, context?: FarsightTranscriptRefineContext) => Promise<string | null>;
	/** 本地视觉看屏实现，测试可注入。 */
	visionPlanner?: (input: VisionPlanInput) => Promise<FarsightCommand[] | null>;
	/** 宿主 OCR 提取当前截图的可见文字及坐标（纯文本模型也能理解外部应用界面）。 */
	readScreenText?: (screenshotDataUrl: string) => Promise<readonly FarsightScreenTextLine[]>;
	/** 本地 Dexter 像素指针实现，测试可注入。 */
	pointerResolver?: (input: DexterPointerInput) => Promise<DexterPointerResult | null>;
	/** 宿主内部应用入口：直接打开设置/活动面板，不依赖 DOM 元素名猜测。 */
	hostUi?: {
		openSettings(): void;
		openActivityTab(): void;
	};
	/** 把最终 Markdown 总结写入当前工作区（宿主只允许写入项目目录内）。 */
	saveMarkdown?: (fileName: string, content: string) => Promise<{ path: string } | null>;
	/** 监听当前宿主对话的下一轮结束并返回助手最终回复（用于把 Agent 结果回流到语音、记录与播报）。 */
	watchHostReply?: (options?: FarsightHostReplyWatchOptions) => FarsightHostReplyWatch;
	/** 当前工作区路径，用于无活跃会话时绑定任务落点。 */
	getWorkspaceCwd?: () => string | null;
	/** 当前已打开会话的 runtimeId；任务开始时捕获，最终卡片仍回到该会话。 */
	getActiveConversationId?: () => string | null;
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
	source: "voice" | "text";
	/** 提交来源（语音/文字/建议卡），随执行状态与记录保留。 */
	submissionKind?: FarsightSubmissionKind;
	mode: FarsightMode;
	target: DesktopTarget;
	/** 本次执行是否附带浏览器页面快照并允许 browser_* / builtin_* 指令。 */
	useBrowser: boolean;
	/** 浏览器目标：外部受管浏览器或 Astravia 内置浏览器。 */
	browserKind: FarsightBrowserKind | null;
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
	/** 本次运行是否已经/即将由规划器驱动；快捷规则确认后不应擅自启动看屏规划。 */
	plannerInvoked: boolean;
	/** 看屏链路被系统权限拒绝时的明确原因，避免误报成「模型不可用」。 */
	planError?: string;
	/** 模型流式思考/规划与最终回复轨迹。 */
	trace: FarsightTraceEntry[];
	/** 复杂任务交给宿主 Agent 后创建的独立会话路径。 */
	agentSessionPath?: string;
	/** 创建 run 时生成的记录 id；活动状态与记录页据此关联实时执行，重试同一轮复用该记录。 */
	recordId: string;
	/** run 开始时 store 中已有事件 id，收尾时据此提取本次运行产生的审计事件。 */
	eventBaseline: ReadonlySet<string>;
	/** finalize 时快照的本次审计事件，供后续宿主回复/超时保存时合并而不丢失。 */
	recordEvents?: FarsightActivityEvent[];
	/** 已通过 say 指令即时播报的文本，收尾时避免重复播放。 */
	lastSpokenReply?: string;
	/** 跨轮次累积的屏幕/页面可见文字，供文本模型在无法看全屏时也能完成总结。 */
	observationLog: string[];
	/** 规划器是否已经明确输出 done/answer 收尾。 */
	sawDone: boolean;
	/** 自适应轮次预算：按任务复杂度预估，有实质进展可扩展到硬上限。 */
	roundBudget: number;
	roundHardCap: number;
	/** 连续没有新增观测或新动作的轮数；达到阈值提前收尾。 */
	stalledRounds: number;
	/** 任务开始时已经打开的会话；有值时结果与记录仍归属该会话。 */
	conversationSessionId?: string | null;
	/** 规划失败或已转交对话时，收尾后释放活动状态，避免阻塞下一条指令。 */
	releaseOnFailure?: boolean;
	/** 任务开始时解析出的工作区（已打开会话 cwd 或新会话页所选项目/普通会话目录）。 */
	workspaceCwd?: string | null;
	/** 本次任务已交给宿主对话（「让 Agent …」/转交兜底），不在对话区再发占位结果卡。 */
	hostDelegated?: boolean;
	/** 宿主正忙，指令已进入队列：仍然等待宿主回复，但占位回复不能宣称已开始执行。 */
	hostQueued?: boolean;
	/** 宿主对话本轮结束的等待句柄，结果回流在收尾后异步完成。 */
	hostReplyWatch?: FarsightHostReplyWatch;
	hostReplyPromise?: Promise<FarsightHostReply | null>;
	/** 总结后的后续指令继承的上一轮目标、答案和观测。 */
	previousContext?: {
		goal: string;
		reply?: string;
		observations: readonly string[];
		status?: string;
	};
}

interface LastRunContext {
	goal: string;
	reply: string;
	observations: string[];
	target: DesktopTarget;
	browserKind: FarsightBrowserKind | null;
	useBrowser: boolean;
	status: FarsightExecutionRecord["status"];
}

interface LocalActionSummary {
	goal: string;
	result: string;
	run: ActiveRun;
	/** 同一 run 内为后续转交提前完成的局部动作（如浏览器预处理），允许随本轮一起发送。 */
	partial: boolean;
}

const MAX_COMMANDS = 12;
const APP_LAUNCH_SETTLE_MS = 600;
const MAX_LOCAL_SUMMARY_TEXT = 240;

function errorMessage(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

function createExecutionRecordId(now: number): string {
	return `exec-${now.toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`;
}

/** 合并多组活动事件（按 id 去重），保证重复保存不会覆盖或复制已有审计事件。 */
function mergeActivityEvents(
	...groups: ReadonlyArray<readonly FarsightActivityEvent[] | undefined>
): FarsightActivityEvent[] {
	const seen = new Set<string>();
	const merged: FarsightActivityEvent[] = [];
	for (const group of groups) {
		for (const event of group ?? []) {
			if (!event || seen.has(event.id)) continue;
			seen.add(event.id);
			merged.push({ ...event });
		}
	}
	return merged;
}

export type FollowUpKind = "none" | "text" | "ui";

const FOLLOW_UP_START =
	/^(?:继续|接着|然后|还有|补充|展开|详细|再|换|保存|整理|写下来|导出|继续完成|continue\b|keep going\b|go on\b|next\b|more\b|expand\b|elaborate\b|also\b|and then\b)/i;
const FOLLOW_UP_REFERENCE =
	/(?:刚才|刚刚|上面|之前|上一个|前面|第[一二三四五六七八九十\d]+个|这个结果|这份|那个|它)/;
const NEW_TASK_VERB = /(?:打开|启动|搜索|查找|查询|\bopen\b|\blaunch\b|\bsearch\b)/i;
const UI_ACTION =
	/(?:打开|启动|点击|点一下|滚动|往下|往上|翻页|切到|切换|输入|按键|搜索|查一下|查看|看看|浏览|回到|关闭|\bclick\b|\bopen\b|\bscroll\b|\bpress\b|\btype\b|\bswitch\b|\bsearch\b|\bnavigate\b)/i;
const TEXT_FOLLOW_UP =
	/(?:保存|整理|总结|改写|展开|详细|补充|翻译|缩写|导出|写成|转成|markdown|md\b|summarize|rewrite|expand|save|export|translate|elaborate)/i;
const CONTINUE_ONLY = /^(?:继续|接着|继续完成|继续吧|continue|go on|keep going)(?:吧|完成|执行|操作)?[。.!！]*$/i;

/** 判断一条新语音/文字是否是在延续上一轮结果，而不是开启一个全新任务。 */
export function classifyFollowUp(goal: string, previousStatus?: string): FollowUpKind {
	const text = goal.trim();
	if (!text) return "none";
	const referencesEarlier =
		FOLLOW_UP_REFERENCE.test(text) || /(?:把|将).*(?:结果|内容|总结|答复|答案|上面|刚才|它)/.test(text);
	if (NEW_TASK_VERB.test(text) && !referencesEarlier) return "none";
	if (!FOLLOW_UP_START.test(text) && !referencesEarlier) return "none";
	if (UI_ACTION.test(text)) return "ui";
	if (CONTINUE_ONLY.test(text) && previousStatus && previousStatus !== "done") return "ui";
	if (TEXT_FOLLOW_UP.test(text) || CONTINUE_ONLY.test(text) || FOLLOW_UP_START.test(text) || FOLLOW_UP_REFERENCE.test(text)) {
		return "text";
	}
	return "none";
}

export function wantsMarkdownOutput(text: string): boolean {
	return /(?:\bmd\b|\.md\b|markdown)/i.test(text) || /(?:写成|保存成|整理成|导出成).*(?:文档|文件)/.test(text);
}

/** 文件名由任务显式指定，否则由模型最终生成的标题/首行决定；不写死具体主题。 */
export function deriveMarkdownFileName(contextText: string, reply: string): string {
	const explicit = contextText.match(/([A-Za-z0-9\u4e00-\u9fa5_.-]{1,48}\.md)\b/i)?.[1];
	if (explicit) return explicit;
	const heading = reply.match(/^\s*#\s+(.+?)\s*$/m)?.[1];
	if (heading) {
		const name = heading.replace(/[\\/:*?"<>|#]/g, "").trim().slice(0, 40);
		if (name) return `${name}.md`;
	}
	const firstLine = reply
		.split(/\r?\n/)
		.map((line) => line.replace(/^#+\s*/, "").trim())
		.find(Boolean);
	if (firstLine) {
		const name = firstLine.replace(/[\\/:*?"<>|]/g, "").trim().slice(0, 32);
		if (name) return `${name}.md`;
	}
	return "farsight-summary.md";
}

/** Windows 前台窗口属于 Astravia 自身时，跨应用引擎会排除自身进程并拒绝快照。 */
function isOwnWindowForegroundError(message: string): boolean {
	return /foreground window belongs to the excluded process|excluded process|foreground window is off screen/i.test(message);
}

/** 只有用户明确要求拖拽类操作时才允许 drag，普通点击/滚动任务一律拦截，避免拖走窗口。 */
export function allowsDragGoal(goal: string): boolean {
	return /(?:拖拽|拖动|拖一下|滑块|画布|绘图|手写|签名|调整窗口|\bdrag\b|\bslider\b|\bcanvas\b|\bdraw(?:ing)?\b|\bsignature\b)/i.test(
		goal,
	);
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
	private lastContext: LastRunContext | null = null;
	private lastLocalSummary: LocalActionSummary | null = null;
	private stepCounter = 0;
	private history: PlannerHistoryMessage[] = [];
	private frontmostOverlayVisible = false;
	private readonly browser: FarsightBrowserBridge;
	private readonly builtinBrowser: FarsightBuiltinBrowserBridge;

	/**
	 * 为一次委派建立宿主回复监听：在发送前订阅，避免错过本轮 turn-start；
	 * 同时把 token 级文本写入 store 的流式快照，供活动面板与记录页复用宿主渲染。
	 */
	private openHostReplyWatch(run?: ActiveRun): FarsightHostReplyWatch | undefined {
		const watcher = this.deps.watchHostReply;
		if (!watcher) return undefined;
		const recordId = run?.recordId;
		const advice = run ? adviseFarsightDelegation(run.goal) : null;
		const watch = watcher({
			...(recordId ? { recordId } : {}),
			...(advice?.longRunning ? { timeoutMs: 600_000 } : {}),
			...(recordId
				? {
						onTurnStart: () => {
							this.deps.store.beginHostReplyStream(
								recordId,
								this.deps.getActiveConversationId?.() ?? run?.conversationSessionId ?? null,
							);
						},
						onText: (text: string) => {
							this.deps.store.updateHostReplyText(recordId, text);
						},
					}
				: {}),
		});
		if (run && watch) run.hostReplyWatch = watch;
		return watch;
	}

	constructor(private readonly deps: FarsightCompanionDeps) {
		this.browser = new FarsightBrowserBridge(deps.browser, (key, params) => this.t(key, params));
		this.builtinBrowser = new FarsightBuiltinBrowserBridge(deps.browser?.builtin, (key, params) => this.t(key, params));
	}

	private rememberHistory(message: PlannerHistoryMessage): void {
		this.history = [...this.history, message].slice(-6);
	}

	private async browserPageSummary(run: ActiveRun): Promise<string | null> {
		if (!run.useBrowser || !this.deps.browser) return null;
		const context =
			run.browserKind === "builtin"
				? await this.builtinBrowser.snapshot().catch(() => null)
				: await this.browser.snapshot().catch(() => null);
		if (!context) return null;
		const snapshot = (context.snapshot ?? "").trim().slice(0, 4000);
		const page = [
			`${context.title ? `${context.title} · ` : ""}${context.url}`,
			...(snapshot ? [snapshot] : []),
		].join("\n");
		return this.t("companion.prompt.browserPage", { page });
	}

	/**
	 * 规划失败时优先交给当前活动对话继续处理；宿主没有活动会话时再退回创建任务会话。
	 * 失败不会抛出，调用方负责清理活动状态，确保下一条语音/文字指令立即可用。
	 */
	private async handOffToCurrentConversation(run: ActiveRun): Promise<boolean> {
		const conversation = this.deps.conversation;
		if (!conversation) return false;
		// 浏览器任务兜底转交时附带当前页面摘要，避免宿主 Agent 不知道浏览器停在哪一页。
		const browserPage = await this.browserPageSummary(run);
		const goal = browserPage ? `${run.goal}\n\n${browserPage}` : run.goal;
		try {
			const outcome = await this.sendToHostAgent(goal, run);
			if (outcome?.status !== "failed") {
				if (outcome?.sessionPath) run.agentSessionPath = outcome.sessionPath;
				run.hostDelegated = true;
				if (outcome?.replySessionId) run.conversationSessionId = outcome.replySessionId;
				return true;
			}
		} catch {
			// 继续尝试直接发送到当前对话。
		}
		const watch = this.openHostReplyWatch(run);
		try {
			const outcome = await conversation.sendPrompt(this.promptWithLocalSummary(goal, run));
			if (outcome?.status === "failed") {
				watch?.dispose();
				if (run && run.hostReplyWatch === watch) run.hostReplyWatch = undefined;
				return false;
			}
			const queued = outcome?.status === "queued";
			if (run) {
				run.hostQueued = queued;
				if (watch) run.hostReplyPromise = watch.promise;
			}
			if (queued) {
				this.deps.store.pushEvent({ type: "service", text: this.t("companion.service.hostQueued") });
			}
			run.hostDelegated = true;
			run.conversationSessionId = this.deps.getActiveConversationId?.() ?? run.conversationSessionId ?? null;
			return true;
		} catch (error) {
			watch?.dispose();
			if (run && run.hostReplyWatch === watch) run.hostReplyWatch = undefined;
			return false;
		}
	}

	/** 语音播报只读助手响应；如果回复只是复述用户原话，改播简短的确认语。 */
	private responseSpeechText(run: ActiveRun, reply: string): string | null {
		const trimmed = reply.trim();
		if (!trimmed) return null;
		const normalize = (value: string): string => value.replace(/[\s\p{P}\p{S}]/gu, "").toLowerCase();
		const goal = normalize(run.goal);
		const response = normalize(trimmed);
		if (goal && response && goal === response) return this.t("companion.reply.acknowledged");
		return trimmed;
	}

	private async sendToHostAgent(
		prompt: string,
		run?: ActiveRun,
	): Promise<{
		status: string;
		error?: { message?: string };
		sessionPath?: string | null;
		replySessionId?: string | null;
	}> {
		const conversation = this.deps.conversation;
		if (!conversation) throw new Error(this.t("companion.error.noConversation"));
		const outgoing = this.promptWithLocalSummary(prompt, run);
		// 在发送前开始监听，避免错过本轮 turn-start/turn-end。
		const watch = this.openHostReplyWatch(run);
		try {
			const outcome = conversation.createTaskSession
				? await conversation.createTaskSession(outgoing)
				: await conversation.sendPrompt(outgoing);
			if (outcome?.status === "failed") {
				watch?.dispose();
				if (run && run.hostReplyWatch === watch) run.hostReplyWatch = undefined;
				return outcome;
			}
			const queued = outcome?.status === "queued";
			if (run) run.hostQueued = queued;
			if (queued) {
				// 排队不是已开始执行：写本地化服务事件，同时保持 watchHostReply 继续等待本轮之后的结果。
				this.deps.store.pushEvent({ type: "service", text: this.t("companion.service.hostQueued") });
			}
			const replySessionId = this.deps.getActiveConversationId?.() ?? null;
			if (run && watch) run.hostReplyPromise = watch.promise;
			return { ...outcome, ...(replySessionId ? { replySessionId } : {}) };
		} catch (error) {
			watch?.dispose();
			if (run && run.hostReplyWatch === watch) run.hostReplyWatch = undefined;
			throw error;
		}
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

	private compactSummary(value: string, max: number): string {
		const clean = value.replace(/\s+/g, " ").trim();
		return clean.length > max ? `${clean.slice(0, max)}…` : clean;
	}

	private rememberLocalSummary(run: ActiveRun, options: { partial?: boolean; result?: string } = {}): void {
		const steps = run.steps
			.filter((step) => step.status === "done")
			.map((step) => step.text)
			.filter(Boolean)
			.slice(-4);
		const reply = (run.agentReply ?? "").trim();
		const parts = [...steps];
		if (reply && !parts.includes(reply)) parts.push(reply);
		const result = options.result ?? (parts.join(" · ") || this.t("companion.note.done"));
		this.lastLocalSummary = {
			goal: this.compactSummary(run.goal, 160),
			result: this.compactSummary(result, MAX_LOCAL_SUMMARY_TEXT),
			run,
			partial: options.partial === true,
		};
	}

	private promptWithLocalSummary(prompt: string, run?: ActiveRun): string {
		const summary = this.lastLocalSummary;
		if (!summary) return prompt;
		if (run && summary.run === run && !summary.partial) return prompt;
		return [
			this.t("companion.prompt.recentLocal"),
			this.t("companion.prompt.recentLocalGoal", { goal: summary.goal }),
			this.t("companion.prompt.recentLocalResult", { result: summary.result }),
			"",
			prompt,
		].join("\n");
	}

	isBusy(): boolean {
		return this.run?.active === true;
	}

	hasPendingConfirmation(): boolean {
		return (this.run?.pending.size ?? 0) > 0;
	}

	/** 用户手动接管（Esc / 点击页面 / 停止按钮）：立即中止当前执行并释放标注。 */
	pauseForHuman(): boolean {
		if (!this.run?.active || (this.run.hostDelegated && this.run.hostReplyPromise)) return false;
		this.cancel();
		this.deps.store.pushEvent({ type: "service", text: this.t("companion.service.pausedByHuman") });
		return true;
	}

	/**
	 * 让模型结合产品能力、当前模式、最近任务/对话与已展示卡片生成一组全新建议。
	 * 返回 null 表示模型不可用或输出无效，调用方回退到内置场景池。
	 */
	async generateSuggestions(
		options: SuggestionGenerationOptions = {},
	): Promise<Array<FarsightSuggestion> | null> {
		let recentGoals: Array<string> = [];
		try {
			const records = await this.deps.repository.list();
			recentGoals = records.slice(0, 4).map((record) => record.goal);
		} catch {
			recentGoals = [];
		}
		const prefs = readFarsightPrefs();
		const workspaceCwd = this.deps.getWorkspaceCwd?.() ?? null;
		let workspaceName: string | null = null;
		if (workspaceCwd) {
			const normalized = workspaceCwd.replace(/[\\/]+$/, "");
			const separator = Math.max(normalized.lastIndexOf("/"), normalized.lastIndexOf("\\"));
			workspaceName = normalized.slice(separator + 1) || normalized;
		}
		const events = this.deps.store.getState().events;
		let lastTranscript = "";
		for (let index = events.length - 1; index >= 0; index -= 1) {
			const event = events[index];
			if (event?.type === "transcript") {
				lastTranscript = event.text;
				break;
			}
		}
		return generateSuggestionsWithAi(
			this.deps.ai,
			{
				locale: this.locale,
				mode: prefs.mode,
				controlTarget: prefs.controlTarget,
				activeGoal: this.run?.goal ?? null,
				recentGoals,
				recentConversation: this.history.slice(-6).map((message) => `${message.role}: ${message.text}`),
				lastTranscript,
				workspaceName,
			},
			options,
		);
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
			const result = await this.deps.desktopControl.permissionRequest({
				permission: kind === "screenRecording" ? "screen-recording" : kind,
			});
			return result.granted;
		} catch {
			return false;
		}
	}

	/** 接收一条转写文本（来自流式 ASR / 本地精修 / 全双工任一档）。 */
	async handleTranscript(
		text: string,
		source: "stream" | "local" | "duplex" | "browser" | "text" = "stream",
		options?: { submissionKind?: FarsightSubmissionKind },
	): Promise<FarsightExecutionRecord | null> {
		// 语音来源先做确定性清洗（去幻听、压缩中文词间空格、修正高频同音词），
		// 清理后只剩噪声的输入直接丢弃，不生成空任务。
		let goal = source === "text" ? text.trim() : sanitizeVoiceTranscript(text);
		if (!goal) return null;
		const prefs = readFarsightPrefs();
		// 即时指令、安全控制原语和确定性浏览器/搜索口令不先过模型校对，保留原词且不拖慢首响应。
		const skipRefine =
			Boolean(matchInstantCommand(goal, prefs.mode, this.locale)) ||
			Boolean(parseBrowserGoal(goal)) ||
			Boolean(matchControlRule(goal, this.locale, prefs.mode));
		if (!skipRefine && (source === "stream" || source === "duplex" || source === "browser") && this.deps.refineTranscript) {
			try {
				const refined = (
					await this.deps.refineTranscript(goal, {
						mode: prefs.mode,
						locale: this.locale,
						recent: this.history.slice(-4),
					})
				)?.trim();
				const cleaned = refined ? sanitizeVoiceTranscript(refined) : "";
				if (cleaned && cleaned.length <= Math.max(goal.length * 2, 60)) goal = cleaned;
			} catch {
				// 校对失败时保留原始转写继续执行。
			}
		}
		const inputSource = source === "text" ? "text" : "voice";
		const submissionKind = options?.submissionKind ?? (inputSource === "text" ? "text" : "voice");
		const eventBaseline = new Set(this.deps.store.getState().events.map((event) => event.id));
		this.deps.store.pushEvent({ type: "transcript", source, text: goal });
		this.rememberHistory({ role: "user", text: goal });

		const parsedBrowserGoal = parseBrowserGoal(goal);
		const followUpKind = classifyFollowUp(goal, this.lastContext?.status);
		const continuation = followUpKind !== "none" ? this.lastContext : null;
		const browserKind: FarsightBrowserKind | null = parsedBrowserGoal?.kind
			?? (isBuiltinBrowserIntent(goal)
				? "builtin"
				: isExternalBrowserIntent(goal)
					? "managed"
					: isBrowserIntent(goal)
						? "builtin"
						: continuation?.browserKind
							? continuation.browserKind
							: this.browser.hasSession()
								? "managed"
								: this.builtinBrowser.hasSession()
									? "builtin"
									: null);
		// 仅指引模式只读：不启动浏览器、不切换页面，交给规划器基于当前画面标注步骤。
		const useBrowser = prefs.mode !== "guide" && Boolean(this.deps.browser) && browserKind !== null;
		const budget = estimateRoundBudget(goal, prefs.mode, {
			hasBrowser: useBrowser,
			hasContinuation: Boolean(continuation),
		});
		const startedAt = this.deps.now?.() ?? Date.now();
		const recordId = createExecutionRecordId(startedAt);
		const run: ActiveRun = {
			recordId,
			eventBaseline,
			goal,
			source: inputSource,
			...(submissionKind ? { submissionKind } : {}),
			mode: prefs.mode,
			target: continuation?.target ?? prefs.controlTarget,
			useBrowser,
			browserKind,
			round: 1,
			startedAt,
			steps: [],
			trace: [],
			commands: [],
			pending: new Map(),
			queue: [],
			elements: new Map(),
			failedActions: new Map(),
			active: true,
			needsNextRound: false,
			plannerInvoked: false,
			observationLog: continuation ? [...continuation.observations] : [],
			sawDone: false,
			conversationSessionId: this.deps.getActiveConversationId?.() ?? null,
			workspaceCwd: this.deps.getWorkspaceCwd?.() ?? null,
			roundBudget: budget.initial,
			roundHardCap: budget.hardCap,
			stalledRounds: 0,
			...(continuation
				? {
						previousContext: {
							goal: continuation.goal,
							...(continuation.reply ? { reply: continuation.reply } : {}),
							observations: continuation.observations,
							status: continuation.status,
						},
					}
				: {}),
		};
		// 新指令取代旧运行：旧异步链路通过 run 身份校验自行停止，不再影响新运行的状态。
		if (this.run) {
			const previous = this.run;
			previous.active = false;
		}
		this.run = run;
		this.clearFrontmostOverlay();
		this.deps.store.beginExecution({
			goal,
			source: inputSource,
			mode: run.mode,
			target: run.target,
			steps: [],
			trace: [],
			sessionId: run.conversationSessionId,
			recordId,
			eventBaseline: [...eventBaseline],
			...(submissionKind ? { submissionKind } : {}),
		});

		// 总结后的纯文本后续指令：直接从继承的答复和观测里继续，不重新操作界面。
		if (followUpKind === "text" && continuation) {
			await this.respondToTextFollowUp(run, continuation);
			if (!this.isCurrent(run)) return null;
			run.sawDone = true;
			return this.finalize(run);
		}

		// 1. 即时指令（零模型）
		const instant = matchInstantCommand(goal, run.mode, this.locale);
		if (instant) {
			this.deps.store.pushEvent({ type: "command", via: "instant", text: instant.reply });
			run.agentReply = instant.reply;
			await this.runCommands(run, instant.commands, "instant");
			this.rememberLocalSummary(run);
			return this.finalize(run);
		}

		// 1.5 L0 安全控制原语：停止/重启 Agent、交给 Agent、打开宿主内部页；不依赖元素快照。
		const control = matchControlRule(goal, this.locale, run.mode);
		if (control) {
			this.deps.store.pushEvent({ type: "command", via: "quick", text: control.reply });
			run.agentReply = control.reply;
			await this.runCommands(run, control.commands, "control");
			this.rememberLocalSummary(run);
			return this.finalize(run);
		}

		// 2. 读取目标元素表（自有窗口免权限；前台应用需要辅助功能）
		let elements: DesktopElement[] = [];
		try {
			const snapshot = await this.deps.desktopControl.elementSnapshot({
				target: run.target,
				...(run.round === 1 && run.steps.length === 0 ? { fresh: true } : {}),
			});
			if (!this.isCurrent(run)) return null;
			elements = [...snapshot.elements];
			run.snapshotRevision = snapshot.revision;
			for (const element of elements) run.elements.set(element.n, element);
		} catch (error) {
			if (!this.isCurrent(run)) return null;
			const initialMessage = errorMessage(error);
			if (run.target === "frontmost" && isOwnWindowForegroundError(initialMessage)) {
				// 用户此刻正聚焦在 Astravia 自己窗口上：先用自有窗口观察，后续 open 外部应用时再切回前台应用。
				run.target = "own-window";
				run.steps.push({
					id: this.nextStepId(),
					text: this.t("companion.step.readFrontmost"),
					target: "own-window",
					status: "done",
					kind: "observe",
					note: this.t("companion.note.ownWindowForeground"),
					round: run.round,
				});
				try {
					const snapshot = await this.deps.desktopControl.elementSnapshot({ target: "own-window" });
					if (!this.isCurrent(run)) return null;
					elements = [...snapshot.elements];
					run.snapshotRevision = snapshot.revision;
					for (const element of elements) run.elements.set(element.n, element);
				} catch {
					// 自有窗口也读取失败时继续走规划器；动作执行会各自报告失败。
				}
			}
			const message = errorMessage(error);
			if (run.target === "frontmost" && /不支持跨应用|unsupported/i.test(message)) {
				this.deps.store.pushEvent({
					type: "service",
					text: this.t("companion.reply.targetUnsupported"),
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
				run.agentReply = this.t("companion.reply.targetUnsupported");
				return this.finalize(run);
			}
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

		// 3. L1 高精度快捷候选：只产出单步候选，校验（唯一目标 / 非高风险）不过就回退给模型。
		const candidate = matchFastCandidate(goal, elements, this.locale, run.mode);
		if (candidate) {
			if (isFastCandidateExecutable(candidate.commands, elements)) {
				this.deps.store.pushEvent({ type: "command", via: "quick", text: candidate.reply });
				run.agentReply = candidate.reply;
				await this.runCommands(run, candidate.commands, "fast");
				this.rememberLocalSummary(run);
				return this.finalize(run);
			}
			this.deps.store.pushEvent({
				type: "service",
				text: this.t("companion.service.fastCandidateRejected"),
			});
		}

		// 3.5 浏览器任务：准备对应浏览器并自动导航语句中的 URL，后续轮次附带页面快照。
		if (run.useBrowser) {
			try {
				const builtin = run.browserKind === "builtin";
				if (builtin) {
					if (!this.builtinBrowser.available()) throw new Error(this.t("companion.browser.builtinUnavailable"));
				} else {
					await this.browser.ensure();
				}
				if (!this.isCurrent(run)) return null;
				const url = browserGoalUrl(parsedBrowserGoal ?? { kind: run.browserKind ?? "managed" }) ?? browserGoalUrl(parseBrowserGoal(goal) ?? { kind: "managed" });
				if (url) {
					const verb = builtin ? "builtin_open" : "browser_open";
					const command: FarsightCommand = {
						verb,
						target: url,
						raw: `${verb} "${url}"`,
						label: this.t("companion.browser.openStep", { url }),
					};
					const step: OperationStep = {
						id: this.nextStepId(),
						text: command.label ?? `${verb} ${url}`,
						target: url,
						status: "pending",
						kind: verb,
						round: run.round,
					};
					if (run.mode === "dry-run") {
						// 预演模式不得绕过确认直接导航；先展示打开页面的确认步骤，确认后再进入页内规划。
						const stepId = step.id ?? this.nextStepId();
						step.id = stepId;
						step.status = "confirm";
						step.note = this.t("companion.note.dryRunConfirm");
						run.steps.push(step);
						run.pending.set(stepId, { step, command, action: null });
						run.plannerInvoked = true;
						this.deps.store.updateExecution({ steps: [...run.steps] });
						if (run.target === "frontmost") this.syncFrontmostOverlay(run);
						return null;
					}
					run.steps.push(step);
					this.deps.store.updateExecution({ steps: [...run.steps] });
					await this.executeStep(run, step, command, null);
					if (!this.isCurrent(run)) return null;
					if (step.status === "failed") return this.finalize(run);
					this.rememberLocalSummary(run, { partial: true, result: `${step.text} · ${url}` });
				} else {
					this.rememberLocalSummary(run, { partial: true, result: this.t("companion.browser.prepareStep") });
				}
			} catch (error) {
				if (!this.isCurrent(run)) return null;
				const message = errorMessage(error);
				this.deps.store.pushEvent({ type: "service", text: message });
				const step: OperationStep = {
					id: this.nextStepId(),
					text: this.t("companion.browser.prepareStep"),
					target: "-",
					status: "failed",
					kind: "browser",
					note: message,
					round: run.round,
				};
				run.steps.push(step);
				this.deps.store.updateExecution({ steps: [...run.steps] });
				run.agentReply = message;
				return this.finalize(run);
			}
		}

		// 4. L2 自然语言：非浏览器任务优先交给宿主 Agent（它可调用 farsight_observe/act/guide 工具），
		// 语音转写作为宿主用户消息进入对话，Agent 的回复再回流到记录/上下文/播报；
		// 浏览器任务留在本地多轮规划器闭环，只有规划失败时才兜底转交宿主。
		const browserLocalPlanner = run.useBrowser && Boolean(this.deps.browser);
		if (!browserLocalPlanner && this.deps.conversation && this.deps.watchHostReply) {
			const handedOff = await this.handOffToCurrentConversation(run);
			if (!this.isCurrent(run)) return null;
			if (handedOff) {
				if (!run.hostQueued) {
					this.deps.store.pushEvent({ type: "service", text: this.t("companion.service.voiceHandedToAgent") });
				}
				run.steps.push({
					id: this.nextStepId(),
					text: this.t("companion.step.handToAgent"),
					target: "-",
					status: "done",
					kind: "agent",
					note: this.t("companion.note.handedToAgent"),
					round: run.round,
				});
				run.agentReply = this.t(
					run.hostQueued ? "companion.reply.hostQueued" : "companion.reply.handedToAgent",
				);
				this.deps.store.updateExecution({ steps: [...run.steps] });
				return this.finalize(run);
			}
		}

		// 5. 本地规划器（Agent 模型）降级路径；屏幕操控关闭时降级为快捷直控
		if (!prefs.screenControl) {
			this.deps.store.pushEvent({ type: "service", text: this.t("companion.screenControl.skipped") });
			run.agentReply = this.t("companion.reply.screenControlOff");
			return this.finalize(run);
		}
		const outcome = await this.runPlannerRounds(run, prefs);
		if (!this.isCurrent(run)) return null;
		const browserPlannerFailed =
			browserLocalPlanner &&
			(outcome === "unavailable" ||
				run.steps.some((step) => step.kind === "plan" && step.status === "failed"));
		const shouldFallbackToHost =
			(outcome === "unavailable" && run.steps.length === 0) || browserPlannerFailed;
		if (shouldFallbackToHost) {
			run.releaseOnFailure = true;
			if (outcome === "unavailable" && run.steps.length === 0 && run.planError) {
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
			// 本地模型不可用或无法识别时，自动把原指令交给当前对话（或宿主任务会话），
			// 并释放本次活动状态，保证用户可以直接继续说下一条指令。
			const handedOff = await this.handOffToCurrentConversation(run);
			if (!this.isCurrent(run)) return null;
			if (handedOff) {
				if (!run.hostQueued) {
					this.deps.store.pushEvent({ type: "service", text: this.t("companion.service.localPlannerHanded") });
				}
				run.steps.push({
					id: this.nextStepId(),
					text: this.t("companion.step.handToAgent"),
					target: "-",
					status: "done",
					kind: "agent",
					note: this.t("companion.note.handedToAgent"),
					round: 1,
				});
				run.agentReply = this.t(
					run.hostQueued ? "companion.reply.hostQueued" : "companion.reply.handedToAgent",
				);
				this.deps.store.updateExecution({ steps: [...run.steps] });
				return this.finalize(run);
			}
			if (outcome === "unavailable" && run.steps.length === 0) {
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

	private rememberObservation(run: ActiveRun, source: string, lines: readonly string[]): void {
		const seen = new Set(run.observationLog);
		for (const raw of lines) {
			const line = raw.replace(/\s+/g, " ").trim().slice(0, 240);
			if (!line) continue;
			const entry = `${source}: ${line}`;
			if (seen.has(entry)) continue;
			seen.add(entry);
			run.observationLog.push(entry);
			if (run.observationLog.length > 200) run.observationLog.splice(0, run.observationLog.length - 200);
		}
	}

	private async completeText(
		systemPrompt: string,
		prompt: string,
		maxTokens = 1200,
		onDelta?: (text: string) => void,
	): Promise<string> {
		let timer: ReturnType<typeof setTimeout> | undefined;
		const controller = new AbortController();
		try {
			const timeout = new Promise<{ text: string }>((resolve) => {
				timer = setTimeout(() => {
					controller.abort();
					resolve({ text: "" });
				}, 20_000);
			});
			const request = { systemPrompt, prompt, temperature: 0.1, maxTokens };
			const result =
				typeof this.deps.ai.stream === "function"
					? await Promise.race([
							this.deps.ai.stream(request, {
								signal: controller.signal,
								onTextDelta: (event) => onDelta?.(event.text),
							}),
							timeout,
						])
					: await Promise.race([this.deps.ai.complete(request), timeout]);
			return (result.text ?? "").trim();
		} catch {
			return "";
		} finally {
			if (timer) clearTimeout(timer);
		}
	}

	private async maybeSaveMarkdown(run: ActiveRun, reply: string, contextText: string): Promise<void> {
		if (!wantsMarkdownOutput(contextText)) return;
		const fileName = deriveMarkdownFileName(contextText, reply);
		try {
			const saved = await this.deps.saveMarkdown?.(fileName, reply);
			if (!saved) return;
			run.steps.push({
				id: this.nextStepId(),
				text: this.t("companion.step.saveMarkdown", { file: fileName }),
				target: saved.path,
				status: "done",
				kind: "file",
				note: saved.path,
				round: run.round,
			});
			run.agentReply = `${run.agentReply ?? reply}\n\n${this.t("companion.reply.markdownSaved", { path: saved.path })}`;
			this.deps.store.updateExecution({ steps: [...run.steps] });
		} catch (error) {
			run.steps.push({
				id: this.nextStepId(),
				text: this.t("companion.step.saveMarkdown", { file: fileName }),
				target: fileName,
				status: "failed",
				kind: "file",
				note: errorMessage(error),
				round: run.round,
			});
			this.deps.store.updateExecution({ steps: [...run.steps] });
		}
	}

	private async respondToTextFollowUp(run: ActiveRun, context: LastRunContext): Promise<void> {
		const prompt = [
			"Follow-up instruction (continue from the earlier run; do not redo UI actions):",
			run.goal,
			"",
			`Earlier goal: ${context.goal}`,
			"",
			"Earlier answer:",
			context.reply || "(none)",
			"",
			"Collected observations from the earlier run:",
			context.observations.join("\n").slice(-7000) || "(none)",
			"",
			"Answer only from the earlier answer and observations. Choose your own clear structure for the follow-up; if more detail or Markdown is requested, reorganize or expand what was actually observed and do not invent missing content. If something was not observed, say so.",
		].join("\n");
		const reply = await this.completeText(
			"You are Farsight's follow-up assistant. Continue the user's earlier task using only the inherited answer and observations. Follow the user's language and requested output format without fabricating unseen content.",
			prompt,
			1200,
			(text) => {
				if (!this.isCurrent(run)) return;
				run.agentReply = text;
				this.deps.store.updateExecution({ agentReply: text });
			},
		);
		if (!reply) {
			run.agentReply = context.reply || this.t("companion.reply.followUpFailed");
			return;
		}
		run.agentReply = reply;
		await this.maybeSaveMarkdown(run, reply, `${run.goal}\n${context.goal}`);
	}

	private async synthesizeFinalReply(run: ActiveRun, force = false): Promise<void> {
		if (run.sawDone && !force) return;
		const observations = run.observationLog.join("\n").slice(-7000);
		const steps = run.steps
			.filter((step) => step.status === "done")
			.map((step, index) => `${index + 1}. ${step.text}${step.note ? ` (${step.note})` : ""}`)
			.join("\n");
		if (!observations && !steps) return;
		const outputContext = [run.goal, run.previousContext?.goal].filter(Boolean).join("\n");
		const wantsMarkdown = wantsMarkdownOutput(outputContext);
		const prompt = [
			`User goal: ${run.goal}`,
			...(run.previousContext
				? [
						`Earlier goal: ${run.previousContext.goal}`,
						...(run.previousContext.reply
							? [`Earlier answer: ${run.previousContext.reply.slice(0, 1500)}`]
							: []),
					]
				: []),
			"",
			"Executed steps:",
			steps || "(none)",
			"",
			"Screen/page text collected during the run (may include earlier scrolled content):",
			observations || "(none)",
			"",
			wantsMarkdown
				? "Write the final answer in Markdown based ONLY on the collected text. Choose the sections, headings and structure that fit the actual findings; do not use a fixed template. If something could not be observed, say so explicitly. Do not invent data."
				: "Write a concise, accurate final answer in the user's language based ONLY on the collected text. If something could not be observed, say so explicitly. Do not invent data.",
		].join("\n");
		const reply = await this.completeText(
			"You are Farsight's final answer synthesizer. Summarize the user's goal using only the executed steps and collected screen/page text. Never fabricate unseen content. Follow the user's language and let the model choose a clear structure from the findings.",
			prompt,
			1200,
			(text) => {
				if (!this.isCurrent(run)) return;
				run.agentReply = text;
				this.deps.store.updateExecution({ agentReply: text });
			},
		);
		if (!reply) return;
		run.sawDone = true;
		run.agentReply = reply;
		await this.maybeSaveMarkdown(run, reply, outputContext);
	}

	/** 单轮规划：重新读取元素表与截图，依次尝试本地看屏模型和 Agent 规划。 */
	private async planRound(
		run: ActiveRun,
		prefs: FarsightPrefs,
		onStreamed?: (command: FarsightCommand) => void,
	): Promise<{ commands: FarsightCommand[]; streamed: number } | null> {
		let elements: DesktopElement[] = [];
		for (let attempt = 0; attempt < 2; attempt += 1) {
			try {
				const snapshot = await this.deps.desktopControl.elementSnapshot({ target: run.target });
				if (!this.isCurrent(run)) return null;
				elements = [...snapshot.elements];
				run.snapshotRevision = snapshot.revision;
				run.elements = new Map(elements.map((element) => [element.n, element]));
				break;
			} catch (error) {
				const snapshotMessage = errorMessage(error);
				if (run.target === "frontmost" && isOwnWindowForegroundError(snapshotMessage)) {
					run.target = "own-window";
					if (!this.isCurrent(run)) return null;
					continue;
				}
				// 应用刚启动或弹窗切换时前台窗口可能暂时不可读，短暂等待后再取一次。
				if (attempt === 0 && run.target === "frontmost") {
					await new Promise((resolve) => setTimeout(resolve, 350));
					if (!this.isCurrent(run)) return null;
					continue;
				}
				// 元素表读取失败时继续走规划器；动作执行会各自报告失败。
				break;
			}
		}
		let browserContext: FarsightBrowserContext | null = null;
		if (run.useBrowser && this.deps.browser) {
			browserContext =
				run.browserKind === "builtin"
					? await this.builtinBrowser.snapshot().catch(() => null)
					: await this.browser.snapshot().catch(() => null);
			if (!this.isCurrent(run)) return null;
			if (browserContext) {
				this.rememberObservation(run, "browser", [
					`${browserContext.title ?? ""} ${browserContext.url}`,
					...browserContext.snapshot.split(/\r?\n/),
				]);
			}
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
		const wantsLocalVision =
			Boolean(prefs.visionModel && usesLocalVisionEndpoint(prefs.visionModel)) && !browserContext;
		// 截图同时供本地 VLM 和宿主多模态 Agent 模型使用；没有看屏模型或截屏权限时，
		// 仍应继续使用元素表规划，不能因为拿不到截图把整条无看屏操控链路直接判失败。
		let screenshot: { revision: number; dataUrl: string } | null = null;
		try {
			screenshot = await this.deps.desktopControl.screenSnapshot({ target: run.target });
		} catch (error) {
			if (!this.isCurrent(run)) return null;
			const message = errorMessage(error);
			if (run.target === "frontmost" && isOwnWindowForegroundError(message)) {
				run.target = "own-window";
				try {
					screenshot = await this.deps.desktopControl.screenSnapshot({ target: "own-window" });
				} catch {
					screenshot = null;
				}
				if (!this.isCurrent(run)) return null;
			}
			if (
				!screenshot &&
				wantsLocalVision &&
				run.target === "frontmost" &&
				classifyStepFailure(message) === "permission"
			) {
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
		let screenText: readonly FarsightScreenTextLine[] = [];
		// 自有窗口同样补齐 OCR 文本：纯文本模型在会话页等控件很少的界面
		// 不能只靠可交互元素表理解“当前屏幕”，否则会误判为没有可见内容而无法接续指令。
		if (screenshot && this.deps.readScreenText) {
			try {
				screenText = await this.deps.readScreenText(screenshot.dataUrl);
			} catch {
				screenText = [];
			}
			if (!this.isCurrent(run)) return null;
		}
		if (screenText.length > 0) this.rememberObservation(run, "screen", screenText.map((line) => line.text));
		if (wantsLocalVision) {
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
						...(prefs.customVisionUrl ? { customVisionUrl: prefs.customVisionUrl } : {}),
						history,
						round: run.round,
						previousSteps,
						...(screenText.length > 0 ? { screenText } : {}),
						...(run.observationLog.length > 0 ? { observations: run.observationLog } : {}),
						...(run.previousContext
							? {
									continuation: {
										previousGoal: run.previousContext.goal,
										...(run.previousContext.reply ? { previousReply: run.previousContext.reply } : {}),
										previousObservations: run.previousContext.observations,
									},
								}
							: {}),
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
				...(screenText.length > 0 ? { screenText } : {}),
				...(browserContext ? { browser: browserContext } : {}),
				...(run.observationLog.length > 0 ? { observations: run.observationLog } : {}),
				...(run.previousContext
					? {
							continuation: {
								previousGoal: run.previousContext.goal,
								...(run.previousContext.reply ? { previousReply: run.previousContext.reply } : {}),
								previousObservations: run.previousContext.observations,
							},
						}
					: {}),
			});
		}
		if (!this.isCurrent(run)) return null;
		this.setRoundTraceStatus(run, run.round, planned ? "done" : "failed");
		if (!planned) return null;
		return { commands: planned, streamed };
	}

	/**
	 * 多轮规划闭环：规划器在跨页动作后输出 `next` 时重新观察并进入下一轮；
	 * 轮次预算按任务复杂度估算，有实质进展可扩展，无进展或到达硬上限时收尾总结。
	 */
	private async runPlannerRounds(
		run: ActiveRun,
		prefs: FarsightPrefs,
	): Promise<"ok" | "unavailable" | "pending"> {
		run.plannerInvoked = true;
		let plannedAny = false;
		while (run.round <= run.roundBudget) {
			if (!this.isCurrent(run)) return "ok";
			const progressBefore = progressScore(run);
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
			if (!plan) {
				if (!plannedAny) return "unavailable";
				run.releaseOnFailure = true;
				// 后续轮次没有拿到可执行指令时必须显式落失败步骤，不能把“只完成了打开应用”当成任务成功。
				run.steps.push({
					id: this.nextStepId(),
					text: this.t("companion.step.callLocalPlanner"),
					target: "-",
					status: "failed",
					kind: "plan",
					note: this.t("companion.note.serviceFailed"),
					round: run.round,
				});
				run.agentReply = this.t("companion.reply.plannerFailed");
				this.deps.store.updateExecution({ steps: [...run.steps] });
				return "ok";
			}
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
			const progressed = progressScore(run) > progressBefore;
			run.stalledRounds = progressed ? 0 : run.stalledRounds + 1;
			let wantsNext = run.needsNextRound && run.mode !== "guide" && run.round < run.roundBudget;
			if (run.needsNextRound && run.mode !== "guide") {
				if (run.stalledRounds >= 2 && run.round >= 2) {
					wantsNext = false;
					this.deps.store.pushEvent({
						type: "service",
						text: this.t("companion.service.roundStalled", { count: run.stalledRounds }),
					});
				} else if (run.round >= run.roundBudget && run.round < run.roundHardCap && run.stalledRounds === 0) {
					run.roundBudget = Math.min(run.roundHardCap, run.roundBudget + 4);
					this.deps.store.pushEvent({
						type: "service",
						text: this.t("companion.service.roundBudgetExtended", { count: run.roundBudget }),
					});
					wantsNext = true;
				}
			}
			if (!wantsNext) break;
			run.round += 1;
		}
		const doneSteps = run.steps.filter((step) => step.status === "done").length;
		const outputContext = [run.goal, run.previousContext?.goal].filter(Boolean).join("\n");
		const wantsMarkdown = wantsMarkdownOutput(outputContext);
		const alreadySaved = run.steps.some((step) => step.kind === "file" && step.status === "done");
		const shortDone =
			run.sawDone &&
			wantsMarkdown &&
			run.observationLog.length > 0 &&
			(run.agentReply ?? "").trim().length < 80;
		if (
			plannedAny &&
			run.mode !== "guide" &&
			((!run.sawDone && (run.observationLog.length > 0 || doneSteps > 1)) || shortDone)
		) {
			await this.synthesizeFinalReply(run, shortDone);
			if (!this.isCurrent(run)) return "ok";
		} else if (run.sawDone && run.agentReply && wantsMarkdown && !alreadySaved) {
			await this.maybeSaveMarkdown(run, run.agentReply, outputContext);
			if (!this.isCurrent(run)) return "ok";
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
			if (command.text && readFarsightPrefs().ttsOn) {
				const spoken = this.responseSpeechText(run, command.text);
				if (spoken) this.deps.speak?.(spoken);
				run.lastSpokenReply = command.text;
			}
			if (run.target === "frontmost") this.syncFrontmostOverlay(run);
			return;
		}
		if (command.verb === "done" || command.verb === "answer") {
			run.sawDone = true;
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
		// 预演模式对所有可变操作确认；自动/指引模式也不能绕过安全门标记的高风险动作。
		const needsConfirm =
			MUTATING_VERBS.has(command.verb) && (run.mode === "dry-run" || assessed.risk === "confirm");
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
			if (command.verb === "ui_settings" || command.verb === "ui_activity") {
				const hostUi = this.deps.hostUi;
				if (!hostUi) throw new Error(this.t("companion.error.noHostUi"));
				if (command.verb === "ui_settings") hostUi.openSettings();
				else hostUi.openActivityTab();
				if (!this.isCurrent(run)) return;
				run.failedActions.delete(stepId);
				step.status = "done";
				step.note = this.t("companion.note.done");
				run.agentReply = command.label ?? this.t("companion.note.done");
				this.deps.store.updateExecution({ steps: [...run.steps] });
				return;
			}
			if (command.verb.startsWith("browser_") || command.verb.startsWith("builtin_")) {
				const note = await this.executeBrowserCommand(run, command);
				if (!this.isCurrent(run)) return;
				run.failedActions.delete(stepId);
				step.status = "done";
				if (note) step.note = note;
				this.deps.store.updateExecution({ steps: [...run.steps] });
				return;
			}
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
			const outcome = await this.sendToHostAgent(prompt, run);
			if (!this.isCurrent(run)) return;
			if (outcome?.status === "failed") {
				throw new Error(outcome.error?.message ?? this.t("companion.error.sendFailed"));
			}
			run.failedActions.delete(stepId);
			step.status = "done";
			step.note = this.t("companion.note.resent");
			run.agentReply = this.t(
				outcome?.status === "queued" ? "companion.reply.hostQueued" : "companion.reply.resent",
			);
			run.hostDelegated = true;
			if (outcome?.replySessionId) run.conversationSessionId = outcome.replySessionId;
				this.deps.store.updateExecution({ steps: [...run.steps] });
				return;
			}
			if (command.verb === "agent_send") {
				const prompt = (command.text ?? "").trim();
				if (!prompt) throw new Error(this.t("companion.error.emptyPrompt"));
				const conversation = this.deps.conversation;
				if (!conversation) throw new Error(this.t("companion.error.noConversation"));
			const outcome = await this.sendToHostAgent(prompt, run);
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
			run.agentReply = this.t(
				outcome?.status === "queued" ? "companion.reply.hostQueued" : "companion.reply.sent",
			);
			run.hostDelegated = true;
			if (outcome?.replySessionId) run.conversationSessionId = outcome.replySessionId;
				this.deps.store.updateExecution({ steps: [...run.steps] });
				return;
			}
			if (command.verb === "agent_task") {
				const task = (command.text ?? "").trim();
				if (!task) throw new Error(this.t("companion.error.emptyPrompt"));
				const conversation = this.deps.conversation;
				if (!conversation?.createTaskSession) throw new Error(this.t("companion.error.noConversation"));
				const prompt = `${task}\n\n${this.t("companion.agentTaskContext", { goal: run.goal })}`;
				const outcome = await this.sendToHostAgent(prompt, run);
				if (!this.isCurrent(run)) return;
				if (outcome.status === "failed") {
					throw new Error(outcome.error?.message ?? this.t("companion.error.sendFailed"));
				}
				run.failedActions.delete(stepId);
				step.kind = "agent";
				step.status = "done";
				step.note = this.t("companion.note.delegated");
				if (outcome.sessionPath) run.agentSessionPath = outcome.sessionPath;
				run.agentReply = this.t(
					outcome.status === "queued" ? "companion.reply.hostQueued" : "companion.reply.delegated",
				);
				run.hostDelegated = true;
				if (outcome.replySessionId) run.conversationSessionId = outcome.replySessionId;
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
					step.point = point;
					step.box = undefined;
					if (resolved.ms !== undefined) step.note = `Dexter ${Math.round(resolved.ms)}ms`;
				}
			}
			if (command.verb === "close_os" && command.target) {
				const closeApp = this.deps.desktopControl.closeApp;
				if (typeof closeApp !== "function") {
					throw new Error(this.t("companion.error.closeUnsupported"));
				}
				const closed = await closeApp.call(this.deps.desktopControl, { name: command.target });
				if (!this.isCurrent(run)) return;
				if (!closed?.closed) {
					throw new Error(closed?.message ?? this.t("companion.error.closeFailed", { name: command.target }));
				}
				run.failedActions.delete(stepId);
				step.status = "done";
				step.note = this.t("companion.note.closed");
				this.deps.store.updateExecution({ steps: [...run.steps] });
				return;
			}
			if (command.verb === "open_os" && command.target) {
				if (/^https?:\/\//i.test(command.target)) {
					await this.deps.openExternal(command.target);
				} else {
					const launched = await this.deps.desktopControl.launchApp({ name: command.target });
					if (!launched.launched) {
						throw new Error(launched.message ?? this.t("companion.reply.launchFailed"));
					}
					// 给外部应用留出创建/切换窗口的时间，再让下一轮重新观察并继续操作。
					await new Promise((resolve) => setTimeout(resolve, APP_LAUNCH_SETTLE_MS));
					if (!this.isCurrent(run)) return;
					// 启动外部应用后后续轮次必须观察前台应用窗口；否则仍盯着 Astravia 自有窗口会看不到刚打开的应用。
					if (run.target === "own-window") run.target = "frontmost";
					run.needsNextRound = true;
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
				if (resolvedAction.type === "drag" && !allowsDragGoal(run.goal)) {
					step.status = "failed";
					step.note = this.t("companion.note.dragBlocked");
					this.deps.store.updateExecution({ steps: [...run.steps] });
					return;
				}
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

	private async executeBrowserCommand(run: ActiveRun, command: FarsightCommand): Promise<string> {
		if (!this.deps.browser) throw new Error(this.t("companion.browser.unavailable"));
		const builtin = command.verb.startsWith("builtin_");
		const base = builtin ? command.verb.slice("builtin_".length) : command.verb.slice("browser_".length);
		const managedBridge = this.browser;
		const builtinBridge = this.builtinBrowser;
		if (builtin && !builtinBridge.available()) throw new Error(this.t("companion.browser.builtinUnavailable"));
		const bridge = builtin ? builtinBridge : managedBridge;
		const beforeUrl = bridge.currentUrl;
		let page: { url?: string; title?: string; output?: string } = {};
		switch (base) {
			case "open": {
				if (!command.target) throw new Error(this.t("companion.browser.missingUrl"));
				const state = builtin ? await builtinBridge.open(command.target) : await managedBridge.navigate(command.target);
				page = { url: state.url, ...(state.title ? { title: state.title } : {}) };
				break;
			}
			case "click": {
				if (!command.target) throw new Error(this.t("companion.browser.missingTarget"));
				const result = await bridge.act(
					{ type: "click", target: command.target },
					{ cursorLabel: this.t("companion.browser.cursor.click") },
				);
				page = { url: result.state.url, ...(result.state.title ? { title: result.state.title } : {}), ...(result.output ? { output: result.output } : {}) };
				break;
			}
			case "fill": {
				if (!command.target || command.text === undefined) throw new Error(this.t("companion.browser.missingTarget"));
				const result = await bridge.act(
					{ type: "fill", target: command.target, value: command.text },
					{ cursorLabel: this.t("companion.browser.cursor.input") },
				);
				page = { url: result.state.url, ...(result.state.title ? { title: result.state.title } : {}) };
				break;
			}
			case "type": {
				if (!command.target || command.text === undefined) throw new Error(this.t("companion.browser.missingTarget"));
				const result = await bridge.act(
					{ type: "type", target: command.target, value: command.text },
					{ cursorLabel: this.t("companion.browser.cursor.input") },
				);
				page = { url: result.state.url, ...(result.state.title ? { title: result.state.title } : {}) };
				break;
			}
			case "press": {
				const key = command.target ?? command.text;
				if (!key) throw new Error(this.t("companion.browser.missingTarget"));
				const result = await bridge.act({ type: "press", key });
				page = { url: result.state.url, ...(result.state.title ? { title: result.state.title } : {}) };
				break;
			}
			case "scroll": {
				const direction = command.target;
				if (direction !== "up" && direction !== "down" && direction !== "left" && direction !== "right") {
					throw new Error(this.t("companion.browser.missingTarget"));
				}
				const result = await bridge.act({ type: "scroll", direction, ...(command.dy ? { amount: command.dy } : {}) });
				page = { url: result.state.url, ...(result.state.title ? { title: result.state.title } : {}) };
				break;
			}
			case "back": {
				const result = await bridge.act({ type: "back" });
				page = { url: result.state.url, ...(result.state.title ? { title: result.state.title } : {}) };
				break;
			}
			case "reload": {
				const result = await bridge.act({ type: "reload" });
				page = { url: result.state.url, ...(result.state.title ? { title: result.state.title } : {}) };
				break;
			}
			case "wait": {
				const result = await bridge.act({ type: "wait", milliseconds: command.ms ?? 800 });
				page = { url: result.state.url, ...(result.state.title ? { title: result.state.title } : {}) };
				break;
			}
			default:
				throw new Error(this.t("companion.browser.unsupportedAction", { action: command.verb }));
		}
		if (base === "open" || base === "back" || base === "reload") {
			run.needsNextRound = true;
		} else if (page.url && beforeUrl && page.url !== beforeUrl) {
			run.needsNextRound = true;
		}
		if (page.title) return `${page.title}${page.url ? ` · ${page.url}` : ""}`;
		return page.url ?? page.output ?? "";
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
			run.plannerInvoked &&
			run.mode !== "guide" &&
			run.round < run.roundBudget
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
		if (!this.isCurrent(run)) return;
		await this.finalize(run);
	}

	private collectRunEvents(run: ActiveRun): FarsightActivityEvent[] {
		const baseline = run.eventBaseline;
		return this.deps.store
			.getState()
			.events.filter((event) => !baseline.has(event.id))
			.map((event) => ({ ...event }));
	}

	private summarizeSteps(steps: readonly OperationStep[]): string {
		const done = steps.filter((step) => step.status === "done").length;
		const failed = steps.filter((step) => step.status === "failed").length;
		const header =
			failed === 0
				? this.t("companion.reply.completedSummary", { count: steps.length })
				: this.t("companion.reply.partialSummary", { done, total: steps.length });
		const lines = steps.map((step, index) => {
			const target =
				step.target &&
				step.target !== "-" &&
				step.target !== "frontmost" &&
				step.target !== "own-window" &&
				step.target !== step.text
					? ` → ${step.target}`
					: "";
			const note = step.note ? ` (${step.note})` : "";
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
		// 转交宿主对话时新会话是运行中才创建的：收尾时回填，避免结果卡落到陈旧/错误的会话。
		if (!run.conversationSessionId) run.conversationSessionId = this.deps.getActiveConversationId?.() ?? null;
		const keepActiveForRetry = failed > 0 && !run.releaseOnFailure;
		if (keepActiveForRetry) {
			const text = this.t("companion.service.failedSteps", { count: failed });
			this.deps.store.pushEvent({ type: "service", text });
		}
		const events = this.collectRunEvents(run);
		run.recordEvents = events;
		const record: FarsightExecutionRecord = {
			id: run.recordId,
			goal: run.goal,
			source: run.source,
			startedAt: new Date(run.startedAt).toISOString(),
			durationMs: Math.max(0, now - run.startedAt),
			rounds: run.round,
			status,
			steps: run.steps.map((step) => ({ ...step })),
			agentReply: reply,
			trace: run.trace.map((entry) => ({ ...entry })),
			events,
			...(run.agentSessionPath ? { agentSessionPath: run.agentSessionPath } : {}),
			...(run.submissionKind ? { submissionKind: run.submissionKind } : {}),
			sessionId: run.conversationSessionId ?? this.deps.getActiveConversationId?.() ?? null,
		};
		await this.deps.repository.save(record).catch(() => undefined);
		// 等待落盘期间可能已有新指令接管：旧运行不得清理新运行的 active / overlay / 语音状态。
		if (!this.isCurrent(run)) return record;
		this.lastContext = {
			goal: run.previousContext ? `${run.previousContext.goal}\nFollow-up: ${run.goal}` : run.goal,
			reply: record.agentReply ?? reply,
			observations: run.observationLog.slice(-150),
			target: run.target,
			browserKind: run.browserKind,
			useBrowser: run.useBrowser,
			status,
		};
		const contextRef = this.lastContext;
		run.needsNextRound = false;
		// 结果只写执行记录与活动面板：对话区只保留宿主标准消息流，不再发插件结果卡片。
		// 任务过程中新开的会话在收尾时回填会话 id，避免记录被当前会话过滤掉。
		const resolvedSessionId = this.deps.getActiveConversationId?.() ?? null;
		if (resolvedSessionId && resolvedSessionId !== record.sessionId) {
			record.sessionId = resolvedSessionId;
			run.conversationSessionId = resolvedSessionId;
			await this.deps.repository.save(record).catch(() => undefined);
		}
		if (!this.isCurrent(run)) return record;
		if (run.target === "frontmost") {
			if (run.mode === "guide") {
				this.syncFrontmostOverlay({ ...run, ...(record.agentReply ? { agentReply: record.agentReply } : {}) });
			} else {
				this.clearFrontmostOverlay();
			}
		}
		if (keepActiveForRetry) {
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
			// 宿主对话的真实回复稍后才到：不在收尾时播报占位文案，等回复回流后再播报。
			const waitingHostReply = Boolean(run.hostDelegated && run.hostReplyPromise);
			if (!waitingHostReply && readFarsightPrefs().ttsOn && record.agentReply !== run.lastSpokenReply) {
				const spoken = this.responseSpeechText(run, record.agentReply);
				if (spoken) this.deps.speak?.(spoken);
			}
			if (waitingHostReply && run.hostReplyPromise) {
				const pendingReply = run.hostReplyPromise;
				run.hostReplyPromise = undefined;
				run.hostReplyWatch = undefined;
				void this.resolveHostReply(run, record, pendingReply, contextRef);
			}
		}
		return record;
	}

	/** 宿主对话本轮结束后的回流：写回记录、lastContext、活动流与语音播报。 */
	private async resolveHostReply(
		run: ActiveRun,
		record: FarsightExecutionRecord,
		pending: Promise<FarsightHostReply | null>,
		contextRef: LastRunContext | null,
	): Promise<void> {
		const awaited = await pending.catch(() => null);
		const reply = awaited?.reply?.trim();
		if (!reply) {
			this.deps.store.clearHostReplyStream(record.id);
			const stopReason = awaited?.stopReason;
			// 主动中止或会话切换不是超时：不要记为超时事件，也不要播报占位内容。
			if (stopReason === "aborted" || stopReason === "session-changed" || stopReason === "disposed") return;
			const timeoutEvent = this.deps.store.pushEvent({
				type: "service",
				text: this.t("companion.service.hostReplyTimeout"),
			});
			const stored = await this.deps.repository.read?.(record.id).catch(() => null);
			const base = stored ?? record;
			const events = mergeActivityEvents(base.events, record.events, run.recordEvents, [timeoutEvent]);
			record.events = events;
			await this.deps.repository.save({ ...base, events }).catch(() => undefined);
			return;
		}
		this.rememberHistory({ role: "assistant", text: reply });
		const excerpt = reply.length > 160 ? `${reply.slice(0, 160)}…` : reply;
		const receivedEvent = this.deps.store.pushEvent({
			type: "service",
			text: this.t("companion.service.hostReplyReceived", { reply: excerpt }),
		});
		const stored = await this.deps.repository.read?.(record.id).catch(() => null);
		const base = stored ?? record;
		const trace = (base.trace ?? []).map((entry) => ({ ...entry }));
		const replyEntry = trace.find((entry) => entry.kind === "reply");
		if (replyEntry) {
			replyEntry.text = reply;
			replyEntry.status = "done";
		} else {
			trace.push({ id: `trace-${trace.length + 1}-reply`, kind: "reply", text: reply, status: "done" });
		}
		const events = mergeActivityEvents(base.events, record.events, run.recordEvents, [receivedEvent]);
		record.agentReply = reply;
		record.trace = trace;
		record.events = events;
		await this.deps.repository.save({ ...base, agentReply: reply, trace, events }).catch(() => undefined);
		this.deps.store.finishHostReplyStream(record.id, reply);
		// 失败重试路径里 run 仍可能是当前活动执行：同步更新活动状态里的回复与 trace。
		if (this.run && this.run.recordId === record.id) {
			this.run.agentReply = reply;
			this.deps.store.updateExecution({ agentReply: reply, trace });
		}
		if (this.lastContext === contextRef && contextRef) {
			this.lastContext = { ...contextRef, reply, status: "done" };
		}
		if (readFarsightPrefs().ttsOn && reply !== run.lastSpokenReply) {
			const spoken = this.responseSpeechText(run, reply);
			if (spoken) this.deps.speak?.(spoken);
		}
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
			const outcome = await this.sendToHostAgent(prompt, run);
			if (!this.isCurrent(run)) return;
			if (outcome?.status === "failed") {
				throw new Error(outcome.error?.message ?? this.t("companion.error.sendFailed"));
			}
			step.note = this.t("companion.note.stepHandedToAgent");
			this.deps.store.pushEvent({
				type: "service",
				text: this.t("companion.service.handedStepToAgent", { step: step.text }),
			});
			if (run.hostReplyPromise) {
				const pending = run.hostReplyPromise;
				run.hostReplyPromise = undefined;
				run.hostReplyWatch = undefined;
				const existing = run.recordId ? await this.deps.repository.read?.(run.recordId).catch(() => null) : null;
				const fallback: FarsightExecutionRecord = existing ?? {
					id: run.recordId ?? `exec-${Date.now().toString(36)}`,
					goal: run.goal,
					source: run.source,
					startedAt: new Date(run.startedAt).toISOString(),
					durationMs: 0,
					rounds: run.round,
					status: "partial",
					steps: run.steps.map((item) => ({ ...item })),
					agentReply: run.agentReply ?? "",
					trace: run.trace.map((entry) => ({ ...entry })),
					events: run.recordEvents ?? this.collectRunEvents(run),
					sessionId: run.conversationSessionId ?? null,
				};
				void this.resolveHostReply(run, fallback, pending, this.lastContext);
			}
		} catch (error) {
			if (!this.isCurrent(run)) return;
			step.note = errorMessage(error);
		}
		if (!this.isCurrent(run)) return;
		this.deps.store.updateExecution({ steps: [...run.steps] });
	}

	/** 取消当前执行（关闭弹窗/用户显式取消）。 */
	cancel(): void {
		if (this.run) {
			const previous = this.run;
			previous.active = false;
		}
		this.run = null;
		this.deps.store.clearActive();
		this.deps.store.clearAnnotations();
		this.clearFrontmostOverlay();
	}
}

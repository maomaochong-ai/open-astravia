import type { PluginAiApi } from "@astravia-org/plugin-sdk";
import {
	buildConversationContext,
	buildPolishPrompt,
	cleanPolishResult,
	POLISH_SYSTEM_PROMPT,
	polishTemperature,
} from "./polish-prompts";
import { getRuntime, readRecentConversation, readSettings } from "./runtime";
import type { OptimizerSettings } from "./settings";
import { usablePresets } from "./settings";

/**
 * 一次优化从点击到写回的全过程。
 *
 * - `choosing`：选项优化，舞台上列出优化方向等用户挑；
 * - `results`：正在生成或已生成。`staged` 为 false 时只有一个结果、不开舞台，按钮转圈，
 *   生成完直接写回；为 true 时舞台上并排列出候选，用户挑一个写回。
 *
 * 状态挂在 globalThis：按钮（宿主的输入栏里）与舞台（全局浮层里）是两棵 React 树，
 * 走模块单例才看得到同一份状态。
 */

export interface Candidate {
	readonly text: string;
	readonly status: "streaming" | "done" | "failed";
}

export type FlowState =
	| { readonly phase: "idle" }
	| {
			readonly phase: "choosing";
			readonly draft: string;
			readonly presets: readonly { readonly id: string; readonly name: string; readonly instruction: string }[];
			readonly selected: string;
	  }
	| {
			readonly phase: "results";
			readonly draft: string;
			readonly staged: boolean;
			readonly candidates: readonly Candidate[];
			readonly selected: number | null;
	  };

const IDLE: FlowState = { phase: "idle" };

interface FlowContext {
	/** 点按钮那一刻的草稿与设置：中途改设置不该让这一轮换口径。 */
	readonly draft: string;
	readonly settings: OptimizerSettings;
	/** 点按钮那一刻的对话摘录；挑方向要花时间，期间对话可能又往前走了。 */
	readonly conversation: string | null;
	abort: AbortController | null;
}

interface FlowStore {
	state: FlowState;
	context: FlowContext | null;
	busy: boolean;
	listeners: Set<() => void>;
}

const KEY = "__astraviaPromptOptimizeFlow__";

function store(): FlowStore {
	const g = globalThis as Record<string, unknown>;
	g[KEY] ??= { state: IDLE, context: null, busy: false, listeners: new Set() } satisfies FlowStore;
	return g[KEY] as FlowStore;
}

function setState(next: FlowState): void {
	const current = store();
	current.state = next;
	for (const listener of current.listeners) listener();
}

export function getFlowState(): FlowState {
	return store().state;
}

/** 正在请求改写：按钮据此把魔杖换成转圈（直接模式没有舞台，这是唯一的进度反馈）。 */
export function getFlowBusy(): boolean {
	return store().busy;
}

export function subscribeFlow(listener: () => void): () => void {
	const { listeners } = store();
	listeners.add(listener);
	return () => listeners.delete(listener);
}

function conversationExcerpt(settings: OptimizerSettings): string | null {
	if (!settings.useConversation) return null;
	return buildConversationContext(readRecentConversation());
}

/**
 * 点输入框按钮：读草稿，按设置进入挑选方向或直接生成。
 *
 * 设置取运行时单例：设置页改完会立刻把新值推给它（`setRuntimeSettings`），
 * 所以刚改过的模式当场生效，不必等写盘、也不必重启。
 * 上一轮若因异常停在中途（舞台没关、请求没收），这里先收掉，绝不出现「点了没反应」。
 */
export function startOptimize(draft: string): void {
	if (store().state.phase !== "idle") cancelOptimize();
	const runtime = getRuntime();
	if (!runtime) return;
	if (draft.trim() === "") {
		runtime.ctx.ui.notify({ message: runtime.ctx.i18n.t("notice.emptyDraft"), variant: "info" });
		return;
	}
	const settings = readSettings();
	const context: FlowContext = {
		draft,
		settings,
		conversation: conversationExcerpt(settings),
		abort: null,
	};

	if (settings.mode === "options") {
		const presets = usablePresets(settings, (key) => runtime.ctx.i18n.t(key));
		if (presets.length === 0) {
			runtime.ctx.ui.notify({ message: runtime.ctx.i18n.t("notice.noPresets"), variant: "info" });
			return;
		}
		store().context = context;
		setState({ phase: "choosing", draft, presets, selected: presets[0]?.id ?? "" });
		return;
	}
	store().context = context;
	void generate(draft, settings.guidance);
}

export function selectPreset(id: string): void {
	const state = store().state;
	if (state.phase === "choosing" && state.presets.some((preset) => preset.id === id)) {
		setState({ ...state, selected: id });
	}
}

/** 舞台上点「优化」：用所选方向生成。 */
export function confirmPreset(): void {
	const state = store().state;
	if (state.phase !== "choosing") return;
	const preset = state.presets.find((entry) => entry.id === state.selected);
	if (preset) void generate(state.draft, preset.instruction);
}

export function selectCandidate(index: number): void {
	const state = store().state;
	if (state.phase === "results" && state.candidates[index]?.status === "done") {
		setState({ ...state, selected: index });
	}
}

/** 舞台上点「使用」：把选中的候选写回输入框。 */
export function confirmCandidate(): void {
	const state = store().state;
	if (state.phase !== "results" || state.selected === null) return;
	const candidate = state.candidates[state.selected];
	if (candidate?.status === "done") apply(candidate.text);
}

/** 关掉舞台或放弃：停掉还在跑的请求，草稿原样保留。 */
export function cancelOptimize(): void {
	const current = store();
	current.context?.abort?.abort();
	current.context = null;
	current.busy = false;
	setState(IDLE);
}

/** 从按钮提示卡或舞台去设置页：先收场，避免设置回来还挂着一块舞台。 */
export function openSettings(): void {
	cancelOptimize();
	getRuntime()?.ctx.ui.openWorkspaceView("settings");
}

function failureReason(error: unknown): string | undefined {
	const message = error instanceof Error ? error.message : typeof error === "string" ? error : undefined;
	if (!message) return undefined;
	return (
		message
			// Electron 的 invoke 包装对用户没有意义，只保留真正原因（如 Insufficient Balance）。
			.replace(/^Error invoking remote method '[^']+':\s*/u, "")
			.replace(/^CapabilityError:\s*/u, "")
			.trim() || undefined
	);
}

function apply(text: string): void {
	const runtime = getRuntime();
	store().context = null;
	setState(IDLE);
	// 与上游一致：结果照实写回。空结果已在上游被当作失败处理，这里不再拿「和原文相同」
	// 拦截——那正是「点完按钮提示优化结果和之前一样」的来源。
	runtime?.ctx.conversation.insertText(text);
}

function updateCandidates(abort: AbortController, update: (candidates: readonly Candidate[]) => Candidate[]): void {
	const current = store();
	// 已经取消或换了一轮：迟到的流式片段丢掉。
	if (current.context?.abort !== abort || current.state.phase !== "results") return;
	setState({ ...current.state, candidates: update(current.state.candidates) });
}

async function generate(draft: string, instruction: string): Promise<void> {
	const runtime = getRuntime();
	const context = store().context;
	if (!runtime || !context) return;
	const { settings, conversation } = context;
	const count = Math.max(1, Math.min(5, settings.resultCount));
	const abort = new AbortController();
	context.abort = abort;
	const staged = count > 1;
	const current = store();
	current.busy = true;
	setState({
		phase: "results",
		draft,
		staged,
		candidates: Array.from({ length: count }, () => ({ text: "", status: "streaming" as const })),
		selected: null,
	});

	const prompt = buildPolishPrompt(draft, instruction, conversation);

	let firstError: unknown;
	const runOne = async (index: number): Promise<string | null> => {
		try {
			const result = await (runtime.ctx.ai as PluginAiApi).stream(
				{
					systemPrompt: POLISH_SYSTEM_PROMPT,
					prompt,
					temperature: polishTemperature(count),
					...(settings.modelKey ? { modelKey: settings.modelKey } : {}),
				},
				{
					signal: abort.signal,
					onTextDelta: ({ text }) =>
						updateCandidates(abort, (candidates) =>
							candidates.map((candidate, at) =>
								at === index ? { text, status: "streaming" as const } : candidate,
							),
						),
				},
			);
			return cleanPolishResult(result.text);
		} catch (error) {
			// 取消由 cancelOptimize 收场；其余（无凭据、模型拒绝、网络）留一条原因给用户看，
			// 不能只让转圈停下来而什么都不说。
			firstError ??= error;
			return null;
		}
	};

	const texts = await Promise.all(Array.from({ length: count }, (_, index) => runOne(index)));
	if (store().context?.abort !== abort) return;
	store().busy = false;

	const candidates: Candidate[] = texts.map((text) =>
		text === null || text === "" ? { text: "", status: "failed" } : { text, status: "done" },
	);
	const firstDone = candidates.findIndex((candidate) => candidate.status === "done");
	if (firstDone < 0) {
		const reason = failureReason(firstError);
		runtime.ctx.ui.notify({
			message: reason ? `${runtime.ctx.i18n.t("notice.failed")} ${reason}` : runtime.ctx.i18n.t("notice.failed"),
			variant: "error",
		});
		cancelOptimize();
		return;
	}
	// 单版本：直接写回，按钮转圈结束就出结果；多版本：登台让用户自己挑。
	if (!staged) {
		apply(candidates[firstDone].text);
		return;
	}
	setState({ phase: "results", draft, staged: true, candidates, selected: firstDone });
}

/** 舞台关着时不需要；导出给测试与外部触发用。 */
export { generate as runOptimizeFlow };

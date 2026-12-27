import {
	definePlugin,
	type PluginComposerActionContext,
	type PluginComposerActionState,
	useTranslation,
} from "@astravia-org/plugin-sdk";
import { ScrollFade, StageChoiceCard, StageDialog } from "@astravia-org/theme-ui/plugin-ui";
import { Button } from "@astravia-org/ui";
import { type JSX, type ReactNode, useEffect, useState } from "react";
import "./style.css";
import {
	type Candidate,
	cancelOptimize,
	confirmCandidate,
	confirmPreset,
	type FlowState,
	getFlowBusy,
	getFlowState,
	openSettings,
	selectCandidate,
	selectPreset,
	startOptimize,
	subscribeFlow,
} from "./flow";
import { getRuntime, type PluginRuntime, setRuntime } from "./runtime";
import { defaultSettings, loadSettings } from "./settings";
import { SettingsView } from "./SettingsView";

/**
 * 「优化提示词」舞台：挑方向与看候选都在同一块浮层里完成，从挑方向到出结果不关舞台、只换内容。
 *
 * 版式与宿主的「选项目 / 选专家」舞台一致：左侧是一列卡（上下边缘随滚动渐隐），
 * 右侧是说明列——标题、说明、原文，底下两颗整宽按钮。没有外层卡片面板（那是插件自己
 * 想出来的样子，与宿主其它舞台不一致）。
 */

/**
 * 输入栏按钮的图标：静态魔杖。请求期间的转圈由宿主按 `busy` 统一画——
 * 这样「按钮进进度态」和「不再弹说明卡」由同一个状态管，不会出现图标转了卡还在的情况。
 */
function OptimizeGlyph(): JSX.Element {
	return <span aria-hidden className="icon-[solar--magic-wand-2-linear] h-3.5 w-3.5" />;
}

/**
 * 插件的 CSS 作用域根。
 *
 * 插件样式编译成 `@scope ([data-astravia-plugin-root=<id>])`，宿主只会在**内联**渲染的
 * 贡献点外包一层这样的元素。舞台走的是 Radix Portal，内容挂在 document.body 下，
 * 天然跑出了那层包装——不加这一层，舞台里所有 Tailwind 类与 po-* 动画都会失效：
 * 骨架条没有底色（看着像一块空白卡）、卡宽/内边距全丢、候选卡被拉成整行宽。
 * 上游同样在舞台里自带这一层根节点。
 */
const PLUGIN_ROOT_ID = "prompt-optimize";

function PluginRoot({ children }: { readonly children: ReactNode }): JSX.Element {
	return <div data-astravia-plugin-root={PLUGIN_ROOT_ID}>{children}</div>;
}

function StageSurface(): JSX.Element | null {
	const state = useFlowState();
	// 与上游同一条判定：挑方向一定上台；结果只在「多个版本让你挑」时上台，
	// 单版本已经直接写回输入框了，再弹一块舞台就是多此一举。
	const staged = state.phase === "choosing" || (state.phase === "results" && state.staged) ? state : null;
	if (!staged) return null;
	return <Stage state={staged} />;
}

function useFlowState(): FlowState {
	const [state, setState] = useState(getFlowState);
	useEffect(() => subscribeFlow(() => setState(getFlowState())), []);
	return state;
}

/** 输入框上的「优化提示词」按钮：生成中转圈，舞台开着时呈选中态。 */
function useOptimizeAction(context: PluginComposerActionContext): PluginComposerActionState {
	const { t } = useTranslation();
	const state = useFlowState();
	const staged = state.phase === "choosing" || (state.phase === "results" && state.staged);
	return {
		title: t("action.title"),
		tooltipDescription: t("action.description"),
		icon: <OptimizeGlyph />,
		busy: getFlowBusy(),
		active: staged,
		onClick: () => void startOptimize(context.draft.read()),
		tooltipLinks: [
			{
				id: "settings",
				label: t("action.settings"),
				onSelect: openSettings,
			},
		],
	};
}

/** 卡片依次浮起（po-rise），每张晚一点点。 */
function riseDelay(index: number): { animationDelay: string } {
	return { animationDelay: `${index * 40}ms` };
}

/** 与宿主选项目、选专家同款的单列列表：上下边缘渐隐，四周留出选中描边的余量。 */
function ChoiceList({
	width,
	label,
	children,
}: {
	readonly width: string;
	readonly label: string;
	readonly children: ReactNode;
}): JSX.Element {
	return (
		<div className={`flex max-h-[calc(100vh-112px)] flex-col ${width}`}>
			{/* no-scrollbar：上下沿的渐隐已经承担「还能滚」的提示；原生滚动条压在卡片右缘，
			    还会盖住选中描边。宿主所有 mask 渐隐的滚动容器都用这个类。 */}
			<ScrollFade
				edges="both"
				fadeSize={32}
				className="no-scrollbar min-h-0 flex-1 overflow-y-auto overscroll-contain p-1.5"
			>
				<div role="radiogroup" aria-label={label} className="flex flex-col gap-2">
					{children}
				</div>
			</ScrollFade>
		</div>
	);
}

function PresetList({ state }: { readonly state: Extract<FlowState, { phase: "choosing" }> }): JSX.Element {
	const { t } = useTranslation();
	return (
		<ChoiceList width="w-[min(380px,calc(100vw-64px))]" label={t("stage.chooseTitle")}>
			{state.presets.map((preset, index) => (
				<StageChoiceCard
					key={preset.id}
					role="radio"
					selected={preset.id === state.selected}
					onClick={() => selectPreset(preset.id)}
					// 双击直接确定：挑中了不必再去点右边的按钮。
					onDoubleClick={() => {
						selectPreset(preset.id);
						confirmPreset();
					}}
					style={riseDelay(index)}
					className="po-rise flex w-full items-center gap-3 px-3 py-2.5"
				>
					<span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-background text-muted-foreground" aria-hidden>
						<span className="icon-[solar--magic-wand-2-linear] h-5 w-5" />
					</span>
					<span className="flex min-w-0 flex-1 flex-col gap-0.5">
						<span className="truncate text-[13px] font-medium text-foreground">{preset.name}</span>
						<span className="line-clamp-2 text-[12px] leading-relaxed text-muted-foreground/80">
							{preset.instruction}
						</span>
					</span>
				</StageChoiceCard>
			))}
		</ChoiceList>
	);
}

function CandidateBody({ candidate }: { readonly candidate: Candidate }): JSX.Element {
	const { t } = useTranslation();
	if (candidate.status === "failed") {
		return <span className="text-[13px] text-muted-foreground">{t("stage.candidateFailed")}</span>;
	}
	if (candidate.text === "") {
		// 骨架用宿主自己的占位约定（`animate-pulse` + `bg-foreground/10`），不另造一套配色：
		// 以前用 `currentColor` 加透明度，在深色卡上是一片接近纯白的横条，与宿主其它骨架不一致。
		return (
			<span className="flex w-full flex-col gap-2 py-1" aria-label={t("stage.generating")}>
				<span className="h-2.5 w-11/12 animate-pulse rounded-full bg-foreground/10" />
				<span className="h-2.5 w-3/4 animate-pulse rounded-full bg-foreground/5" />
			</span>
		);
	}
	return (
		<span className="w-full whitespace-pre-wrap break-words text-[13px] leading-relaxed text-foreground">
			{candidate.text}
			{candidate.status === "streaming" ? <span className="po-caret" aria-hidden /> : null}
		</span>
	);
}

function CandidateList({ state }: { readonly state: Extract<FlowState, { phase: "results" }> }): JSX.Element {
	const { t } = useTranslation();
	return (
		<ChoiceList width="w-[min(560px,calc(100vw-64px))]" label={t("stage.pickTitle")}>
			{state.candidates.map((candidate, index) => (
				<StageChoiceCard
					key={`candidate-${index}`}
					role="radio"
					selected={state.selected === index}
					disabled={candidate.status !== "done"}
					onClick={() => selectCandidate(index)}
					onDoubleClick={() => {
						selectCandidate(index);
						confirmCandidate();
					}}
					style={riseDelay(index)}
					className={`po-rise flex w-full flex-col items-start gap-1.5 px-4 py-3 ${
						candidate.status === "failed" ? "opacity-60" : ""
					}`}
				>
					<span className="flex items-center gap-1.5 text-[12px] text-muted-foreground/70">
						{t("stage.candidateLabel", { index: index + 1 })}
						{candidate.status === "streaming" ? (
							<span className="icon-[solar--refresh-linear] h-3 w-3 animate-spin" aria-hidden />
						) : null}
					</span>
					<CandidateBody candidate={candidate} />
				</StageChoiceCard>
			))}
		</ChoiceList>
	);
}

/** 右侧说明列，排法与宿主选项目的舞台一致。 */
function Caption({ state }: { readonly state: Exclude<FlowState, { phase: "idle" }> }): JSX.Element {
	const { t } = useTranslation();
	const choosing = state.phase === "choosing";
	const generating =
		state.phase === "results" && state.candidates.some((candidate) => candidate.status === "streaming");
	const canConfirm = choosing || (state.phase === "results" && state.selected !== null);
	return (
		<div className="flex flex-col">
			<h2 className="text-[20px] font-semibold text-foreground">
				{choosing ? t("stage.chooseTitle") : t("stage.pickTitle")}
			</h2>
			<p className="mt-2 text-[13px] leading-relaxed text-muted-foreground">
				{choosing ? t("stage.chooseHint") : generating ? t("stage.generating") : t("stage.pickHint")}
			</p>
			<p className="mt-6 text-[12px] text-muted-foreground/70">{t("stage.original")}</p>
			<p className="mt-1.5 line-clamp-6 whitespace-pre-wrap break-words text-[13px] leading-relaxed text-foreground/80">
				{state.draft}
			</p>
			<Button
				variant="primary"
				className="mt-7 w-full"
				disabled={!canConfirm}
				onClick={choosing ? confirmPreset : confirmCandidate}
			>
				{choosing ? t("stage.optimize") : t("stage.use")}
			</Button>
			<Button variant="secondary" className="mt-2 w-full" onClick={cancelOptimize}>
				{t("stage.cancel")}
			</Button>
		</div>
	);
}

function Stage({ state }: { readonly state: Exclude<FlowState, { phase: "idle" }> }): JSX.Element {
	const { t } = useTranslation();
	return (
		<StageDialog
			open
			onOpenChange={(next) => {
				if (!next) cancelOptimize();
			}}
			closeLabel={t("stage.close")}
			title={state.phase === "choosing" ? t("stage.chooseTitle") : t("stage.pickTitle")}
			description={state.phase === "choosing" ? t("stage.chooseHint") : t("stage.pickHint")}
			headerActions={
				<button
					type="button"
					aria-label={t("stage.settings")}
					title={t("stage.settings")}
					onClick={openSettings}
					className="flex h-9 w-9 items-center justify-center rounded-full bg-muted text-foreground outline-none transition-[transform,background-color] hover:scale-105 hover:bg-accent active:scale-95 focus-visible:ring-2 focus-visible:ring-ring"
				>
					<span aria-hidden className="icon-[solar--settings-linear] h-5 w-5" />
				</button>
			}
			// 焦点留在舞台上，不落到第一张卡：免得一打开就像选中了什么。
			preventAutoFocus
			artwork={
				<PluginRoot>
					{state.phase === "choosing" ? <PresetList state={state} /> : <CandidateList state={state} />}
				</PluginRoot>
			}
		>
			<PluginRoot>
				<Caption state={state} />
			</PluginRoot>
		</StageDialog>
	);
}

/** 离场时收舞台用的监听句柄：activate 里装，deactivate 里卸。 */
let routeListener: (() => void) | undefined;

export default definePlugin({
	activate(ctx) {
		// 最近几轮对话只在内存里留一小段：宿主没有「读历史」的插件接口，只有实时事件。
		const recent: { role: "user" | "assistant"; text: string }[] = [];
		const remember = (role: "user" | "assistant", text: string): void => {
			if (text.trim() === "") return;
			recent.push({ role, text });
			if (recent.length > 8) recent.splice(0, recent.length - 8);
		};
		const subscription = ctx.conversation.on((event) => {
			if (event.type === "message-added") {
				if (event.message.role === "user" || event.message.role === "assistant") {
					remember(event.message.role, event.message.text);
				}
				return;
			}
		});

		const runtime: PluginRuntime = {
			ctx,
			settings: defaultSettings((key) => ctx.i18n.t(key)),
			recent,
			releaseConversation: () => subscription.dispose(),
		};

		// 舞台是会话级的浮层：用户离开会话（切到设置、切页面）时把它收掉。
		// 否则一块铺满窗口的舞台会跟着人跑到别的页面上，看起来像卡死了。
		routeListener = (): void => cancelOptimize();
		window.addEventListener("hashchange", routeListener);
		setRuntime(runtime);
		void loadSettings().then((settings) => {
			const active = getRuntime();
			if (active) active.settings = settings;
		});

		ctx.ui.registerGlobalSlot({ id: "stage", component: StageSurface });
		ctx.ui.registerWorkspaceView({
			id: "settings",
			label: "%settings.title%",
			icon: "icon-[solar--magic-wand-2-linear]",
			description: "%settings.tagline%",
			// 配好之后很少再来：只进 设置 → 更多选项，不占侧边栏。
			sidebar: false,
			component: SettingsView,
		});
		ctx.ui.registerComposerAction({ id: "optimize", order: 10, useAction: useOptimizeAction });
	},
	deactivate() {
		if (routeListener) window.removeEventListener("hashchange", routeListener);
		routeListener = undefined;
		cancelOptimize();
		setRuntime(null);
	},
});

import { type CardDescriptor, definePlugin, type PluginContext, type PluginPendingToolCall } from "@astravia-org/plugin-sdk";
import { type ComponentType, lazy, Suspense } from "react";
import "./style.css";
import { SCREENSHOT_CARD_TYPE, SCREENSHOT_TOOL_NAME, screenshotCardDescriptor } from "./cards/screenshot-card";
import {
	getCanvasController,
	markEngineUsed,
	notifyAgentToolArgs,
	notifyAgentToolEnd,
	notifyAgentToolStart,
	notifyFrameSettled,
	setDisplayedConversation,
	setPendingDesignPath,
	wasEngineUsed,
} from "./canvas/design-runtime";
import { SHARE_EXTENSION, SHARE_PREVIEW_EXTENSIONS } from "./export/share-format";
import { claimCanvasReveal } from "./gallery/open-project";
import { DesignIcon, useCanvasHeaderAction } from "./header/canvas-header-action";
import { registerTurnHistory } from "./history/turn-history";
import { setPluginCtx } from "./plugin-context";
import { openCanvasTab } from "./canvas/open-canvas-tab";
import { CANVAS_TAB_ID, GALLERY_VIEW_ID } from "./tab-ids";
import { registerDesignTools } from "./tools";
import { openCanvasAfterWarmup } from "./astravia-design/auto-open";
import { cachedDesignPaths, refreshDesignPaths } from "./astravia-design/design-presence";
import { sessionDesignOf } from "./astravia-design/design-target";
import { CreatedDesignRow } from "./tool-call/CreatedDesignRow";
import { OpenCanvasTurnCard } from "./turn-card/OpenCanvasTurnCard";
import { registerToolGate } from "./astravia-design/tool-gate";

/**
 * 大件 UI 面组件全部懒加载：App 启动时宿主会整包求值本插件的入口 chunk，
 * 画布 / 画廊 / 导出 / 预览的代码只有在对应面真正打开时才需要。切开后
 * activate() 只注册描述符，入口 chunk 的解析与求值成本大幅下降（低配机
 * 上直接决定「设计入口首开」与冷启动首轮发送的等待时长）。
 */
function lazySurface<P extends object>(load: () => Promise<{ default: ComponentType<P> }>): (props: P) => JSX.Element {
	const Lazy = lazy(load);
	return function LazyPluginSurface(props: P) {
		return (
			<Suspense fallback={null}>
				<Lazy {...props} />
			</Suspense>
		);
	};
}

const loadCanvasTab = () => {
	markEngineUsed();
	return import("./canvas/CanvasTab");
};
const CanvasTab = lazySurface(async () => ({ default: (await loadCanvasTab()).CanvasTab }));
const GalleryView = lazySurface(async () => ({ default: (await import("./gallery/GalleryView")).GalleryView }));
const ExportMockupDialog = lazySurface(async () => ({
	default: (await import("./mockup/ExportMockupDialog")).ExportMockupDialog,
}));
const AstraviaDesignPreview = lazySurface(async () => ({ default: (await import("./preview/AstraviaDesignPreview")).AstraviaDesignPreview }));
const ScreenshotCard = lazySurface(async () => ({ default: (await import("./cards/ScreenshotCard")).ScreenshotCard }));

const CATALOG_REFRESH_DELAY_MS = 1_500;
let catalogRefreshTimer: number | null = null;

function ScreenshotIcon() {
	return (
		<svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden>
			<rect x="3" y="6" width="18" height="14" rx="2" />
			<circle cx="12" cy="13" r="3.2" />
			<path d="M8.5 6l1.3-2h4.4l1.3 2" strokeLinejoin="round" />
		</svg>
	);
}

function AstraviaDesignFileIcon({ src }: { src: string }) {
	return <img src={src} alt="" className="h-3.5 w-3.5 object-contain" draggable={false} />;
}

/**
 * 截图进行中就先出卡（骨架占位）。key 与 handler 同源（同一个画布控制器），
 * 所以 pending 卡和落定卡是同一张逻辑卡；画布没开时 handler 直接报错、块随即落定，
 * 骨架自然消失。
 */
function pendingScreenshotCard(toolCall: PluginPendingToolCall): CardDescriptor | null {
	if (toolCall.toolName !== SCREENSHOT_TOOL_NAME) return null;
	const raw = toolCall.args.frame;
	const frameId = typeof raw === "string" ? raw.replace(/\.tsx$/, "") : "";
	// 显式指定了设计就按它出卡；否则按画布那份——用户看得到的进行中卡片只属于前台会话，
	// 而前台会话的截图目标正是画布上的设计（见 astravia-design/design-target）。
	const design = typeof toolCall.args.design === "string" ? toolCall.args.design : null;
	const astraviaDesignPath = design ?? getCanvasController()?.session.astraviaDesignPath ?? null;
	if (!frameId || !astraviaDesignPath) return null;
	return screenshotCardDescriptor(astraviaDesignPath, astraviaDesignPath, frameId);
}

let pickedSystemReady: (() => void) | null = null;

const DesignStyleLibrary = lazy(() => {
	pickedSystemReady?.();
	return import("./new-session/DesignStyleLibrary").then((module) => ({ default: module.DesignStyleLibrary }));
});

export default definePlugin({
	activate(ctx) {
		setPluginCtx(ctx);
		// 设计体系清单：冷启动延迟 1.5s 再动态加载拉取，避免启动瞬间解析整个清单同步模块。
		// 拉不到就一直用内置/已有状态，用户不感知「源」，所以这里不等待、不报错。
		if (catalogRefreshTimer !== null) window.clearTimeout(catalogRefreshTimer);
		catalogRefreshTimer = window.setTimeout(() => {
			catalogRefreshTimer = null;
			void import("./design-systems/catalog-sync").then((module) => module.refreshDesignCatalog(ctx));
		}, CATALOG_REFRESH_DELAY_MS);
		// 品牌图由宿主从 plugin.json#icon 解析后注入；插件不拼宿主协议、不 import 包内 png。
		const packageIcon = ctx.plugin.iconUrl ? <AstraviaDesignFileIcon src={ctx.plugin.iconUrl} /> : undefined;

		/** 最近一次 conversation-changed 的 cwd 与会话状态，用于丢弃过期的探测结果及补放。 */
		let latestCwd: string | null = null;
		let latestSessionId: string | null = null;
		let latestConversation: Parameters<Parameters<PluginContext["conversation"]["on"]>[0]>[0] | null = null;
		let pickedSystemWatched = false;
		const ensurePickedSystemWatcher = (): void => {
			if (pickedSystemWatched) return;
			pickedSystemWatched = true;
			void import("./new-session/picked-system").then(({ watchPickedSystem }) => {
				// 若在懒加载前已经收到过 conversation-changed，补放一次最新事件，确保首轮发送能落盘。
				const replayCtx: PluginContext = {
					...ctx,
					conversation: {
						...ctx.conversation,
						on(listener) {
							if (latestConversation !== null) {
								listener(latestConversation);
							}
							return ctx.conversation.on(listener);
						},
					},
				};
				watchPickedSystem(replayCtx);
			});
		};
		pickedSystemReady = ensurePickedSystemWatcher;

		const applyDiscoveredDesigns = (cwd: string, sessionId: string | null, paths: readonly string[]): void => {
			if (latestCwd !== cwd || latestSessionId !== sessionId) return;
			const found = paths.length;
			ctx.ui.setActivityTabVisible(CANVAS_TAB_ID, found > 0);
			if (found === 0) return;
			// 从画廊点进来的这一次，用户已经说清楚要看设计了：混合项目也铺开，
			// 且不受「同一会话只弹一次」的去重影响（那是给自动判断兜底的）。
			const openCanvas = (): void => {
				void openCanvasAfterWarmup(
					loadCanvasTab,
					() => latestCwd !== cwd || latestSessionId !== sessionId,
				() => openCanvasTab(ctx.ui, { cwd }),
				);
			};
			if (claimCanvasReveal(cwd)) openCanvas();
		};

		/**
		 * cwd 里有 .astd 才把画布 Tab 上栏。
		 *
		 * 切入会话不自动展开画布（哪怕是纯设计项目）：切换会话从不替用户打开面板。
		 * 自动打开只发生在用户正在看的会话新建设计时（astravia_design_create）；其余时候由顶栏
		 * 「打开画布」和做过设计的会话底部的 turn 卡给入口。唯一例外是从画廊点进来的
		 * 那一次——用户已经明说要看设计了。
		 */
		const revealTabForCwd = (cwd: string | null, sessionId: string | null): void => {
			if (!cwd) return;
			const cached = cachedDesignPaths(cwd);
			if (cached !== undefined) {
				applyDiscoveredDesigns(cwd, sessionId, cached);
				return;
			}
			void refreshDesignPaths(ctx.fs, cwd).then((paths) => applyDiscoveredDesigns(cwd, sessionId, paths));
		};

		/**
		 * 这批 UI 一律常驻，不按工作模式装卸（见 ADR-0046 修订：模式只做提示词软引导，
		 * 系统里不再有任何模式硬闸）。是否露出由「cwd 里有没有 .astd」决定——那本来
		 * 就是比模式更准的条件：在代码仓库里写着写着要看设计稿，画布就该在。
		 */
		ctx.ui.registerActivityTab({
			id: CANVAS_TAB_ID,
			label: "%tab.label%",
			// icon 省略：宿主用 plugin.json#icon → ctx.plugin.iconUrl 填品牌图。
			component: CanvasTab,
			scope_use: ["project", "conversation"],
			// 出现条件由插件驱动：cwd 里有 .astd 才上栏；astravia_design_create / 预览「打开画布」也会拉起。
			initiallyVisible: false,
			// 画布很吃宽度：这张卡默认拉满。宽度按标签卡记，用户在画布上拖过就以用户为准，
			// 也不会带到待办这类普通卡上（所以不能在挂载时调 setActivityPanelWidth 强行拉满）。
			defaultWidth: "max",
			// 右侧留给竖排的画布工具栏。
			conversationDock: { inset: { right: 60 } },
		});
		// 会话顶栏的「打开画布」：cwd 里有 .astd 才出现，一份直接开、多份列出来选。
		// 声明 `pin: "prefer"`：有设计稿的会话里，进画布是最主要的动作，藏在收纳托盘
		// 里等于让用户自己去找标签卡（仍然受 7 格上限与用户布局约束）。
		ctx.ui.registerHeaderAction({
			id: "canvas",
			order: 60,
			surfaces: ["conversation"],
			pin: "prefer",
			useAction: useCanvasHeaderAction,
		});
		// 导出渲染图的 dialog 走全局插槽：设计画布在活动面板里太窄，
		// 判断圆角/边框需要整窗口的预览面积。
		// 新会话页的风格库：选中设计师/设计团队，或提到本插件的 skill 时由宿主唤起。
		// 选风格是这条链路上最容易被省略、却最影响产出的一步，摆在开工前最后一屏。
		// picked-system 仅在风格库加载时按需接入，避免冷启动把 gallery-actions / fflate / engine-manager 拖进入口包。
		ctx.ui.registerNewSessionContext({
			id: "design-styles",
			label: "%tab.label%",
			activateWhen: { agents: ["designer"], skills: ["astravia-ui-design"] },
			// 画廊类内容压在输入框宽度里，每一项都会小到看不出风格。
			width: "wide",
			render: (context) => <DesignStyleLibrary context={context} />,
		});
		ctx.ui.registerGlobalSlot({ id: "export-mockup-dialog", component: ExportMockupDialog });
		// 做过设计、画布又不在眼前时，消息列表底部给一个「打开画布」入口（切入会话不再自动展开）。
		ctx.ui.registerTurnCard({ id: "open-canvas", component: OpenCanvasTurnCard, scope_use: ["project", "conversation"] });
		// 只有一行，随入口加载：懒加载的话第一次露出时会空一下再撑开。
		ctx.ui.registerToolCallSlot({
			id: "created-design",
			toolName: "astravia_design_create",
			component: CreatedDesignRow,
			foldable: true,
		});
		ctx.ui.registerCardRenderer({
			type: SCREENSHOT_CARD_TYPE,
			component: ScreenshotCard,
			title: "%card.screenshot.title%",
			icon: <ScreenshotIcon />,
			pendingFor: pendingScreenshotCard,
		});
		// 画廊：跨项目的设计注册中心，整页 surface + 侧边栏入口。
		ctx.ui.registerWorkspaceView({
			id: GALLERY_VIEW_ID,
			label: "%gallery.nav.label%",
			icon: "icon-[solar--palette-2-linear]",
			description: "%gallery.nav.description%",
			component: GalleryView,
		});
		// 设计版本历史的自动提交（ADR-0069）。commitTurn 只遍历 cwd 下真实存在的
		// .astd 目录，纯代码仓库里是空操作，所以无条件注册不会产生噪音提交。
		registerTurnHistory(ctx);

		ctx.conversation.on((event) => {
			if (event.type === "conversation-changed") {
				latestConversation = event;
				const { cwd, id } = event.conversation;
				// 新会话页等还没有会话（或项目）的页面：没有哪个会话在前台，工具都不该认画布。
				setDisplayedConversation(id && cwd ? { id, cwd } : null);
				if (!cwd) return;
				latestCwd = cwd;
				latestSessionId = id;
				// 画布跟着会话走：切到一个在做别的设计的会话时，画布换到那份。同一项目的几个
				// 会话共用一块画布，不换的话用户看到的是上一个会话的设计。
				const ownDesign = id ? sessionDesignOf(id) : null;
				if (ownDesign) setPendingDesignPath(ownDesign, cwd);
				revealTabForCwd(cwd, id);
				return;
			}
			// 生成阶段就点亮：edit/write 的时间几乎全花在生成参数上，等到执行事件
			// 才亮的话，浮层是在活干完之后才出现的。
			if (event.type === "tool-call-args") {
				notifyAgentToolArgs(event.toolCallId, event.toolName, event.args, latestCwd);
				return;
			}
			if (event.type === "tool-call-start") {
				notifyAgentToolStart(event.toolCallId, event.toolName, event.args, latestCwd);
				return;
			}
			if (event.type === "tool-call-end") {
				notifyAgentToolEnd(event.toolCallId, event.isError);
				return;
			}
			if (event.type === "turn-end") {
				notifyFrameSettled(null);
			}
		});

		// 跨模式唯一保留的能力：编程模式里也可能点开一份设计看看。分享包（`.astravia-design-share`，
		// 以及历史导出的 `.astd` zip）是文件，走预览；设计本体是目录，走右键打开画布。
		ctx.ui.registerFilePreview({ extensions: [...SHARE_PREVIEW_EXTENSIONS], component: AstraviaDesignPreview });
		if (packageIcon) {
			ctx.fileExplorer.registerDecorationProvider({
				id: "astravia-design-file-icon",
				priority: 100,
				when: { extensions: ["astravia-design", SHARE_EXTENSION] },
				provideDecoration: () => ({ icon: packageIcon }),
			});
		}
		ctx.fileExplorer.registerContextMenuAction({
			id: "astravia-design-open-canvas",
			label: "%fileExplorer.openCanvas%",
			icon: <DesignIcon className="h-4 w-4" />,
			when: { resourceType: "directory", extensions: ["astravia-design"] },
			run: ({ entry }) => {
				setPendingDesignPath(entry.path);
				ctx.ui.setActivityTabVisible(CANVAS_TAB_ID, true);
				openCanvasTab(ctx.ui);
			},
		});

		registerDesignTools(ctx);
		// 设计专用工具只在有设计稿的会话里进入工具表（见 astravia-design/tool-gate）。
		registerToolGate(ctx);
	},
	deactivate() {
		pickedSystemReady = null;
		if (catalogRefreshTimer !== null) {
			window.clearTimeout(catalogRefreshTimer);
			catalogRefreshTimer = null;
		}
		if (wasEngineUsed() || getCanvasController() !== null) {
			void import("./engine/engine-manager").then((module) => module.stopAllDesignServers());
		}
	},
});

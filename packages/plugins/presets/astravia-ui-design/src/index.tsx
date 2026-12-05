import { type CardDescriptor, definePlugin, type PluginPendingToolCall } from "@astravia-org/plugin-sdk";
import { type ComponentType, lazy, Suspense } from "react";
import "./style.css";
import { SCREENSHOT_CARD_TYPE, SCREENSHOT_TOOL_NAME, screenshotCardDescriptor } from "./cards/screenshot-card";
import {
	getCanvasController,
	notifyAgentToolArgs,
	notifyAgentToolEnd,
	notifyAgentToolStart,
	notifyFrameSettled,
	setDisplayedConversation,
	setPendingDesignPath,
} from "./canvas/design-runtime";
import { refreshDesignCatalog } from "./design-systems/index";
import { sessionDesignOf } from "./astravia-design/design-target";
import { stopAllDesignServers } from "./engine/engine-manager";
import { SHARE_EXTENSION, SHARE_PREVIEW_EXTENSIONS } from "./export/share-format";
import { claimCanvasReveal } from "./gallery/open-project";
import { registerTurnHistory } from "./history/turn-history";
import { watchPickedSystem } from "./new-session/picked-system";
import { setPluginCtx } from "./plugin-context";
import { CANVAS_TAB_ID, GALLERY_VIEW_ID } from "./tab-ids";
import { registerDesignTools } from "./tools";
import { openCanvasAfterWarmup } from "./astravia-design/auto-open";
import { setDesignPaths, setDesignPresence } from "./astravia-design/design-presence";
import { registerToolGate } from "./astravia-design/tool-gate";
import { pickDesignPaths } from "./astravia-design/discover";
import { OpenCanvasTurnCard } from "./turn-card/OpenCanvasTurnCard";
import { useCanvasHeaderAction } from "./header/canvas-header-action";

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

const loadCanvasTab = () => import("./canvas/CanvasTab");
const CanvasTab = lazySurface(async () => ({ default: (await loadCanvasTab()).CanvasTab }));
const GalleryView = lazySurface(async () => ({ default: (await import("./gallery/GalleryView")).GalleryView }));
const ExportMockupDialog = lazySurface(async () => ({
	default: (await import("./mockup/ExportMockupDialog")).ExportMockupDialog,
}));
const AstraviaDesignPreview = lazySurface(async () => ({ default: (await import("./preview/AstraviaDesignPreview")).AstraviaDesignPreview }));
const ScreenshotCard = lazySurface(async () => ({ default: (await import("./cards/ScreenshotCard")).ScreenshotCard }));

function DesignIcon() {
	return (
		<svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
			<rect x="3" y="3" width="8" height="12" rx="1" />
			<rect x="14" y="6" width="7" height="9" rx="1" />
			<path d="M7 19h10" strokeLinecap="round" />
		</svg>
	);
}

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
	const session = getCanvasController()?.session;
	if (!frameId || !session) return null;
	return screenshotCardDescriptor(session.astraviaDesignPath, session.dirPath, frameId);
}

const DesignStyleLibrary = lazy(() =>
	import("./new-session/DesignStyleLibrary").then((module) => ({ default: module.DesignStyleLibrary })),
);

export default definePlugin({
	activate(ctx) {
		setPluginCtx(ctx);
		// 设计体系清单：先用打包内置那份渲染，随后静默换成缓存/远端的最新版本。
		// 拉不到就一直用内置的，用户不感知「源」，所以这里不等待、不报错。
		void refreshDesignCatalog(ctx);
		// 品牌图由宿主从 plugin.json#icon 解析后注入；插件不拼宿主协议、不 import 包内 png。
		const packageIcon = ctx.plugin.iconUrl ? <AstraviaDesignFileIcon src={ctx.plugin.iconUrl} /> : undefined;

		/** 最近一次 conversation-changed 的 cwd 与会话 id，用于丢弃过期的探测结果。 */
		let latestCwd: string | null = null;
		let latestSessionId: string | null = null;

		/**
		 * cwd 里有 .astd 才把画布 Tab 上栏。
		 *
		 * 纯设计项目（除设计稿和 README 之类外没有别的文件）额外自动展开画布：
		 * 这种目录打开就是为了看设计，先给面板。混合项目不抢；每次打开（切入）
		 * 会话都展开一次，同一会话内关掉后不再反复弹。
		 */
		const revealTabForCwd = (cwd: string | null, sessionId: string | null): void => {
			if (!cwd) return;
			void ctx.fs
				.listFilesRecursive(cwd)
				.catch(() => [])
				.then((files) => {
					if (latestCwd !== cwd || latestSessionId !== sessionId) return;
					// 还没迁移的旧格式也算数：Tab 先亮出来，真正的迁移在画布打开时发生。
					const { bundles, legacyFiles } = pickDesignPaths(files);
					const found = bundles.length + legacyFiles.length;
					// 这趟全量列举同时是设计工具闸门的判定依据，顺手喂进去，
					// 免得闸门在每次模型调用前自己再扫一遍工作区。
					setDesignPresence(cwd, found > 0);
					// 同一趟扇描的结论：这个项目里到底有哪几份设计。顶栏入口与 turn 卡
					// 都只读这份缓存（渲染期不能跑全量列举）。
					setDesignPaths(cwd, bundles);
					ctx.ui.setActivityTabVisible(CANVAS_TAB_ID, found > 0);
					if (found === 0) return;
					// 从画廊点进来的这一次，用户已经说清楚要看设计了：混合项目也铺开，
					// 且不受「同一会话只弹一次」的去重影响（那是给自动判断兜底的）。
					const openCanvas = (): void => {
						void openCanvasAfterWarmup(
							loadCanvasTab,
							() => latestCwd !== cwd || latestSessionId !== sessionId,
							() => ctx.ui.openActivityTab(CANVAS_TAB_ID, { width: "max" }),
						);
					};
					if (claimCanvasReveal(cwd)) openCanvas();
				});
		};

		/**
		 * 这批 UI 一律常驻，不按工作模式装卸（修订：模式只做提示词软引导，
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
		});
		// 导出渲染图的 dialog 走全局插槽：设计画布在活动面板里太窄，
		// 判断圆角/边框需要整窗口的预览面积。
		// 新会话页的风格库：选中设计师/设计团队，或提到本插件的 skill 时由宿主唤起。
		// 选风格是这条链路上最容易被省略、却最影响产出的一步，摆在开工前最后一屏。
		watchPickedSystem(ctx);
		ctx.ui.registerNewSessionContext({
			id: "design-styles",
			label: "%tab.label%",
			activateWhen: { agents: ["designer"], skills: ["astravia-ui-design"] },
			// 画廊类内容压在输入框宽度里，每一项都会小到看不出风格。
			width: "wide",
			render: (context) => <DesignStyleLibrary context={context} />,
		});
		ctx.ui.registerGlobalSlot({ id: "export-mockup-dialog", component: ExportMockupDialog });
		ctx.ui.registerCardRenderer({
			type: SCREENSHOT_CARD_TYPE,
			component: ScreenshotCard,
			title: "%card.screenshot.title%",
			icon: <ScreenshotIcon />,
			pendingFor: pendingScreenshotCard,
		});
		// 会话顶栏的「打开画布」：cwd 里有设计稿才出现，一份直接开，多份列出来选。
		ctx.ui.registerHeaderAction({
			id: "canvas",
			order: 60,
			pin: "prefer",
			surfaces: ["conversation"],
			useAction: useCanvasHeaderAction,
		});
		// 做过设计、画布又不在眼前时，消息列表底部给一个「打开画布」入口（切入会话不再自动展开）。
		ctx.ui.registerTurnCard({ id: "open-canvas", component: OpenCanvasTurnCard, scope_use: ["project", "conversation"] });
		// 画廊：跨项目的设计注册中心，整页 surface + 侧边栏入口。
		ctx.ui.registerWorkspaceView({
			id: GALLERY_VIEW_ID,
			label: "%gallery.nav.label%",
			icon: "icon-[solar--ruler-pen-linear]",
			description: "%gallery.nav.description%",
			component: GalleryView,
		});
		// 设计版本历史的自动提交。commitTurn 只遍历 cwd 下真实存在的
		// .astd 目录，纯代码仓库里是空操作，所以无条件注册不会产生噪音提交。
		registerTurnHistory(ctx);

		ctx.conversation.on((event) => {
			if (event.type === "conversation-changed") {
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
			icon: <DesignIcon />,
			when: { resourceType: "directory", extensions: ["astravia-design"] },
			run: ({ entry }) => {
				setPendingDesignPath(entry.path);
				ctx.ui.setActivityTabVisible(CANVAS_TAB_ID, true);
				ctx.ui.openActivityTab(CANVAS_TAB_ID, { width: "max" });
			},
		});

		registerDesignTools(ctx);
		// 设计专用工具只在有设计稿的会话里进入工具表（见 astravia-design/tool-gate）。
		registerToolGate(ctx);
	},
	deactivate() {
		void stopAllDesignServers();
	},
});

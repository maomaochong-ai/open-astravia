import { type PluginContext, definePlugin } from "@astravia-org/plugin-sdk";
import { type ComponentType, lazy, Suspense } from "react";
import "./style.css";
import { GitTurnCard } from "./components/GitTurnCard";
import { useGitHeaderAction } from "./components/HeaderStatusAction";
import { GitIcon } from "./components/icons";
import { useGitTabMeta } from "./components/useGitTabMeta";
import {
	emitRefreshSignal,
	invalidateGitTabProbe,
	onRefreshSignal,
	setAiApi,
	setConversationApi,
	setFsApi,
	setGitCommand,
	setI18nApi,
	setOfficialApi,
	setPanelOpener,
	setPanelResizer,
	setStorageApi,
	setUiApi,
} from "./git/runtime";
import { parseStatus } from "./git/parseStatus";
import { resolveRepoAnchor, statusPorcelain } from "./git/run";
import { FileStatusBadges } from "./git/statusBadges";
import { createStatusRefresher, type StatusRefresher } from "./git/statusRefresher";
import { CHANGES_TAB_ID } from "./git/tab-visibility";
import { registerTurnLedger } from "./git/turnLedger";
import { handleConversationEvent, handleSessionRunning, hydrateTurnReviews } from "./git/turnReview";

/**
 * 面板与设置页按需懒加载：避免启动时把 `@pierre/diffs` 及其高亮引擎随入口 chunk
 * 一并求值进主渲染进程，仅在用户实际打开 Git 面板或设置页时加载。
 */
function lazySurface<P extends object>(load: () => Promise<{ default: ComponentType<P> }>): (props: P) => JSX.Element {
	const Lazy = lazy(load);
	return function LazyGitSurface(props: P) {
		return (
			<Suspense fallback={null}>
				<Lazy {...props} />
			</Suspense>
		);
	};
}

const GitPanel = lazySurface(async () => ({ default: (await import("./components/GitPanel")).GitPanel }));
const GitSettingsView = lazySurface(async () => ({
	default: (await import("./components/GitSettingsView")).GitSettingsView,
}));

/**
 * 文件树右侧的一字状态标记（M/A/D/R/U）。宿主已有的插件装饰管线就能画：这里只维护
 * 「工作区根 → 仓库相对状态」的内存索引，行渲染时查表，不跑命令。
 */
function startStatusBadges(ctx: PluginContext): StatusBadgeRuntime | null {
	// 清单升级过但权限还没授予时，别让这一块把整个 Git 面板一起带下去。
	if (!ctx.permissions.has("ui.file-explorer.decorations") || !ctx.permissions.has("workspace.read")) return null;

	const badges = new FileStatusBadges();
	const refresher: StatusRefresher = createStatusRefresher({
		listRoots: () => ctx.fileExplorer.getWorkspaceRoots(),
		resolveRepo: resolveRepoAnchor,
		readStatus: async (root) => parseStatus(await statusPorcelain(root)),
		applySlices: (slices) => badges.replace(slices),
	});
	ctx.fileExplorer.registerDecorationProvider(badges.provider());
	// 保存、还原、重命名都会改工作区；面板里的暂存/提交/丢弃不改文件但会改索引，
	// 所以除了文件事件，还要跟面板自己的刷新信号。
	const fileWatcher = ctx.fileExplorer.onDidChangeFiles(() => refresher.schedule());
	const refreshSignal = onRefreshSignal(() => refresher.schedule());
	void refresher.refresh();
	return {
		// 工作区根换了之后要按新根重算，文件树不会为此发事件。
		schedule: () => refresher.schedule(),
		dispose: () => {
			fileWatcher.dispose();
			refreshSignal();
			refresher.dispose();
		},
	};
}

interface StatusBadgeRuntime {
	schedule(): void;
	dispose(): void;
}

let statusBadges: StatusBadgeRuntime | null = null;

export default definePlugin({
	activate(ctx) {
		// Stash the command API for panels (zero-prop activity-tab components read it
		// via the globalThis runtime holder).
		setGitCommand(ctx.command);
		// 同理：右键菜单的「忽略此文件」要写 .gitignore，「在文件管理器中显示」走官方窄口子。
		setFsApi(ctx.fs);
		setOfficialApi(ctx.official);
		// 提交信息草稿按仓库持久化，避免切会话/重启后白写一场。
		setStorageApi(ctx.storage);
		// 提交信息的一键生成走宿主推理，不建会话、不落 session 文件。
		setAiApi(ctx.ai);
		// 失败统一走宿主 toast（自带「复制堆栈」），不在面板里长期占位。
		setUiApi(ctx.ui);
		// 后台快照（影子仓库停用）弹的提示不在 React 里，翻译走 ctx.i18n。
		setI18nApi(ctx.i18n);
		// 审阅意见由用户点「发给 Agent」才发出，走宿主的正常发送路径（流式中会排队）。
		setConversationApi(ctx.conversation);
		// 本轮审阅落在插件存储里：重启后 turn 卡与面板「本轮」视图照旧可用。
		void hydrateTurnReviews();
		statusBadges = startStatusBadges(ctx);
		// 本轮审阅只认领本会话工具改的文件：同目录里别的 Agent、编辑器写的改动只读展示。
		registerTurnLedger(ctx.agent);

		// Let panels resize their host activity panel (narrow click → max, close → narrow).
		// 面板内部改宽度走 setActivityPanelWidth：openActivityTab 语义是「打开某个标签卡」，
		// 在已经身处该标签卡里时用它拉宽，等于每次点文件都重新打开一次自己。
		setPanelResizer((width) => ctx.ui.setActivityPanelWidth(width));
		// 会话里的 turn 卡要的是「把 Git 面板拿到眼前」，不是改宽度：不覆盖用户拖出来的
		// 宽度，也不会把聊天区挤没。
		setPanelOpener(() => ctx.ui.openActivityTab(CHANGES_TAB_ID));

		// Refresh the panel after each agent turn (it may have edited files), and
		// feed turn start/end to the turn review, which snapshots the worktree at both ends.
		// 标签卡本身的显隐不再由这里驱动：它跟着面板工作空间走（见 useGitTabMeta），
		// 新会话页与项目详情页没有会话事件也能判断。turn 结束时仓库状态可能变了
		// （agent 可能刚跑过 git init），作废探测缓存让标签卡重新判定一次。
		ctx.conversation.on((event) => {
			void handleConversationEvent(event);
			if (event.type === "turn-end") {
				invalidateGitTabProbe();
				emitRefreshSignal();
			} else if (event.type === "conversation-changed") {
				statusBadges?.schedule();
			}
		});
		// 会话事件只有屏幕上那一个会话的。后台跑完、或跑到一半被切走的会话，靠宿主对所有
		// 会话的运行态广播收尾，切回去才看得到它自己的本轮审阅。旧宿主的广播不带目录，
		// handleSessionRunning 会跳过，退回只审阅当前会话。订阅不上（宿主拒绝）同样退回，不拖垮激活。
		let stopRunningFeed = (): void => {};
		try {
			stopRunningFeed = ctx.official.sessions.onRunningChanged((event) => {
				void handleSessionRunning(event);
			});
		} catch (error) {
			console.warn("[git] background turn reviews unavailable", error);
		}

		// 顶栏状态：分支名 + 未提交文件数，点开就能切分支 / 提交 / 拉推。
		// 声明 `pin: "prefer"`：用户没调整过布局时它优先上顶栏——「我在哪个分支」
		// 这类信息藏在收纳托盘里就等于没有。仍然受 7 格上限与用户布局的约束。
		ctx.ui.registerHeaderAction({
			id: "status",
			order: 40,
			surfaces: ["conversation"],
			pin: "prefer",
			useAction: useGitHeaderAction,
		});

		ctx.ui.registerActivityTab({
			id: CHANGES_TAB_ID,
			label: "%tab.label%",
			icon: <GitIcon className="h-4 w-4" />,
			component: GitPanel,
			// 排在计划/待办之后、后台任务之前：写代码的项目里，Git 比后台任务更常看。
			order: 25,
			// 凡是可能出现真实代码目录的场景都放开：`project` 覆盖项目会话、新会话页与
			// 项目详情页（后两者现在都下推 project），另外批量与自动化会话也跑在项目里。
			// 「对话」项目（conversation）的 cwd 是宿主内部目录，永远不是仓库，
			// 列进来只会在那里多一个空的可选面板。
			scope_use: ["project", "batch", "automation"],
			// 默认不上栏：由 useMeta 按工作空间决定——Git 工作区里固定上栏且不可移除，
			// 其它目录只留在「+」可添加池里（「初始化仓库」仍需从那里进入）。
			initiallyVisible: false,
			useMeta: useGitTabMeta,
		});

		// Git 相关配置（提交信息模板、常用行为开关）。纯配置页，配好之后很少再来：
		// sidebar: false 只让它出现在 设置 → 扩展 里，不占侧边栏。
		ctx.ui.registerWorkspaceView({
			id: "settings",
			label: "%settings.title%",
			icon: "icon-[mdi--source-branch]",
			description: "%settings.tagline%",
			sidebar: false,
			component: GitSettingsView,
		});

		// 消息列表底部的 turn 卡：仅当目录是 Git 仓库且有变更时自显示。
		ctx.ui.registerTurnCard({
			id: "changes",
			component: GitTurnCard,
			scope_use: ["project"],
		});

		// 运行态广播是宿主的原始订阅，不随 ctx 一起回收，由本次激活的清理函数退订。
		return stopRunningFeed;
	},
	deactivate() {
		statusBadges?.dispose();
		statusBadges = null;
	},
});

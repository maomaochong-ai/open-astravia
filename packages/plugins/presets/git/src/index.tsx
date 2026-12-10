import { type PluginContext, definePlugin } from "@astravia-org/plugin-sdk";
import "./style.css";
import { GitPanel } from "./components/GitPanel";
import { GitSettingsView } from "./components/GitSettingsView";
import { GitTurnCard } from "./components/GitTurnCard";
import { GitIcon } from "./components/icons";
import { useGitHeaderAction } from "./components/HeaderStatusAction";
import { useGitTabMeta } from "./components/useGitTabMeta";
import {
	emitRefreshSignal,
	invalidateGitTabProbe,
	onRefreshSignal,
	publishGitTabProbe,
	setAiApi,
	setFsApi,
	setGitCommand,
	setConversationApi,
	setOfficialApi,
	setPanelOpener,
	setPanelResizer,
	setStorageApi,
	setUiApi,
	setI18nApi,
} from "./git/runtime";
import { parseStatus } from "./git/parseStatus";
import { resolveRepoAnchor, statusPorcelain } from "./git/run";
import { FileStatusBadges } from "./git/statusBadges";
import { createStatusRefresher, type StatusRefresher } from "./git/statusRefresher";
import { handleConversationEvent, hydrateTurnReviews } from "./git/turnReview";
import { CHANGES_TAB_ID, probeGitTab } from "./git/tab-visibility";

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

/** 反注册 activate 里手工订阅的东西；contributions 由宿主按插件生命周期回收。 */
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
		// 「发给 Agent」要一串会话 API；本轮变更卡的快照也要读工作区。
		setConversationApi(ctx.conversation);
		// 上次进程里留存的评审先回读：重启后卡片还能找回上一轮的改动与留言。
		void hydrateTurnReviews();

		statusBadges = startStatusBadges(ctx);

		/** 最近一次 conversation-changed 的 cwd，用于丢弃过期的仓库探测结果。 */
		let latestCwd: string | null = null;

		// Let panels resize their host activity panel (narrow click → max, close → narrow).
		// 面板内部改宽度走 setActivityPanelWidth：openActivityTab 语义是「打开某个标签卡」，
		// 在已经身处该标签卡里时用它拉宽，等于每次点文件都重新打开一次自己。
		setPanelResizer((width) => ctx.ui.setActivityPanelWidth(width));
		// 会话里的 turn 卡要的是「把 Git 面板拿到眼前」，不是改宽度：不覆盖用户拖出来的
		// 宽度，也不会把聊天区挤没。cwd 必须带上——不传时宿主回落到「前台工作区」，
		// turn 卡所在的会话不是前台时，打开动作会被丢弃或落到别人身上。
		setPanelOpener((options) => ctx.ui.openActivityTab(CHANGES_TAB_ID, options?.cwd ? { cwd: options.cwd } : undefined));

		// 每轮开始前给工作区拍快照、结束后 diff 出「这一轮改了什么」，是本轮变更卡的
		// 唯一数据源；面板的刷新信号另走 emitRefreshSignal，两者不互相替代。
		// Refresh the panel after each agent turn (it may have edited files).
		// 会话切换（含订阅时的首次回放）按 cwd 判定是不是 git 仓库：是才把「Git 面板」
		// 放进标签栏，非仓库项目不占位。setActivityTabVisible 不会抢焦点弹开面板。
		ctx.conversation.on((event) => {
			void handleConversationEvent(event);
			if (event.type === "turn-end") {
				emitRefreshSignal();
				// 仓库状态可能变了（agent 可能刚跑过 git init）：作废探测缓存让标签卡重新判定。
				invalidateGitTabProbe();
			} else if (event.type === "conversation-changed") {
				statusBadges?.schedule();
				const { cwd } = event.conversation;
				if (!cwd) return;
				latestCwd = cwd;
				void probeGitTab(ctx.command, ctx.fs, cwd)
					.then((probe) => {
						// 探测是异步的，期间可能已切走——切走后再写就会写到别人的 cwd 上。
						if (latestCwd !== cwd) return;
						// 写入缓存即广播：标签卡由 useMeta 按同一份结论决定上不上栏，
						// 不再由这里直接调 setActivityTabVisible（两套驱动会互相顶掉）。
						publishGitTabProbe(cwd, probe);
					})
					// 结论只决定标签卡上不上栏：拿不到就不上栏，不拿一个探测去打扰用户。
					.catch(() => {});
			}
		});

		ctx.ui.registerActivityTab({
			id: CHANGES_TAB_ID,
			label: "%tab.label%",
			icon: <GitIcon className="h-4 w-4" />,
			component: GitPanel,
			// 排在计划/待办之后、后台任务之前：写代码的项目里，Git 比后台任务更常看。
			order: 25,
			// 凡是可能出现真实代码目录的场景都放开：项目会话、新会话页、项目详情页、批量与自动化。
			scope_use: ["project", "batch", "automation"],
			// 默认不上栏：由 useMeta 按工作空间决定——Git 工作区里固定上栏且不可移除，
			// 其它目录只留在「+」可添加池里（「初始化仓库」仍需从那里进入）。
			initiallyVisible: false,
			useMeta: useGitTabMeta,
		});

		// 顶栏状态：分支名 + 未提交文件数，点开就能切分支 / 提交 / 拉推。
		// `pin: "prefer"`：用户没调整过布局时它优先上顶栏——「我在哪个分支」这类信息
		// 藏在收纳托盘里就等于没有。仍然受 7 格上限与用户布局的约束。
		ctx.ui.registerHeaderAction({
			id: "status",
			order: 40,
			surfaces: ["conversation"],
			pin: "prefer",
			useAction: useGitHeaderAction,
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
	},
	deactivate() {
		statusBadges?.dispose();
		statusBadges = null;
	},
});

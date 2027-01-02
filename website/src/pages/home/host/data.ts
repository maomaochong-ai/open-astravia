export type HostTaskStatus = "done" | "doing" | "todo";

export type HostTask = {
	label: string;
	owner: string;
	status: HostTaskStatus;
};

export type HostPanelTab = "files" | "git" | "hive" | "design" | "github";

export type HostSessionKind = "swarm" | "design" | "github" | "git" | "poster" | "normal";

export type HostProjectId = "open-astravia" | "astravia-official-marketplace" | "open-ai-canvas";

export type HostSession = {
	id: string;
	project: HostProjectId;
	kind: HostSessionKind;
	/** 选中该会话时活动栏默认打开的标签 */
	panel: HostPanelTab;
	/** 该会话在活动栏中提供的标签集合 */
	tabs: HostPanelTab[];
	title: string;
	time: string;
	duration: string;
	user: string;
	reply: string[];
	/** 可选的宿主式对话统计行（例如发版海报会话的 token 与模型调用统计） */
	stats?: string[];
	goal: string;
	tasks: HostTask[];
};

/** 官网独立展示的项目分组，与宿主真实项目名一致。 */
export const HOST_PROJECTS: readonly { id: HostProjectId; label: string }[] = [
	{ id: "open-astravia", label: "open-astravia" },
	{ id: "astravia-official-marketplace", label: "astravia-official-marketplace" },
	{ id: "open-ai-canvas", label: "open-ai-canvas" },
];

export const SESSIONS: HostSession[] = [
	// ---------- open-astravia ----------
	{
		id: "swarm",
		project: "open-astravia",
		kind: "swarm",
		panel: "hive",
		tabs: ["hive", "files", "git"],
		title: "蜂巢协作：给官网加订阅入口",
		time: "17:31:08",
		duration: "48s",
		user: "这个功能块比较大，交给蜂巢并行做，记得最后合并回来。",
		reply: [
			"蜂后已经拆成 4 块，分别交给 scout、cover、window、i18n 四只工蜂，各自在隔离副本里推进。",
			"右侧蜂巢面板可以看概览、留言板和蜂巢图，全部完成后由蜂后做文件级合并。",
		],
		goal: "给官网加订阅入口",
		tasks: [
			{ label: "盘点同类订阅流程", owner: "scout", status: "done" },
			{ label: "编写订阅表单组件", owner: "cover", status: "done" },
			{ label: "接入提交接口", owner: "window", status: "doing" },
			{ label: "检查移动端布局", owner: "mobile", status: "todo" },
			{ label: "校对中英文案", owner: "i18n", status: "todo" },
		],
	},
	{
		id: "github",
		project: "open-astravia",
		kind: "github",
		panel: "github",
		tabs: ["github", "git", "files"],
		title: "GitHub 工作台：处理待审 PR",
		time: "16:42:10",
		duration: "52s",
		user: "过一遍待我审阅的 PR，CI 失败的那条直接交给 Agent 修。",
		reply: [
			"GitHub 工作台里现在有 4 个待处理项：2 个待审 PR、1 个 CI 失败、1 个提到我的 Issue。",
			"我先打开了 CI 失败的 #164，确认是类型检查挂了，可以在本地克隆目录里直接开新会话修。",
		],
		goal: "处理待审 PR",
		tasks: [
			{ label: "分诊待审 PR", owner: "scout", status: "done" },
			{ label: "修复 #164 CI", owner: "git", status: "doing" },
			{ label: "起草 PR 回复", owner: "writer", status: "todo" },
			{ label: "确认后推送", owner: "git", status: "todo" },
			{ label: "关闭已处理 Issue", owner: "gh", status: "todo" },
		],
	},
	{
		id: "git",
		project: "open-astravia",
		kind: "git",
		panel: "git",
		tabs: ["git", "files"],
		title: "Git：审查改动并提交",
		time: "15:08:33",
		duration: "41s",
		user: "只审这一轮改过的文件，留下意见后一起发给 Agent，再生成提交信息。",
		reply: [
			"这一轮改动了 3 个文件：CommandPalette.tsx（+2 −2）、shortcut.ts（+6 −0）、app.test.tsx（+14 −0）。",
			"在 CommandPalette.tsx 第 14 行留了一条意见：把「No matches」写成常量，测试里也要用到同一个字符串。",
			"意见已发给 Agent，提交信息按仓库风格起草好了：fix(desktop): clamp command palette selection。",
		],
		goal: "审查并提交本轮改动",
		tasks: [
			{ label: "列出本轮改动文件", owner: "git", status: "done" },
			{ label: "标注行内意见", owner: "scout", status: "done" },
			{ label: "应用修改建议", owner: "git", status: "doing" },
			{ label: "生成提交信息", owner: "writer", status: "todo" },
			{ label: "提交到当前分支", owner: "git", status: "todo" },
		],
	},
	{
		id: "poster",
		project: "open-astravia",
		kind: "poster",
		panel: "files",
		tabs: ["files", "git", "github"],
		title: "0.6.58 发版海报",
		time: "11:40:09",
		duration: "2m 12s",
		user: "按我们的像素风，做一张 0.6.58 发版的 16:9 海报。",
		reply: ["做好了，1920 × 1080。标题和版本号都是真实文字，可以继续在画布上改。"],
		stats: ["142 tok/s", "首字 3.3 s · 输出 4,860 token · 7 次模型调用 · deepseek-v4.1-flash"],
		goal: "0.6.58 发版海报",
		tasks: [],
	},
	{
		id: "design",
		project: "open-astravia",
		kind: "design",
		panel: "design",
		tabs: ["design", "files"],
		title: "设计滑雪应用 Firn",
		time: "17:29:36",
		duration: "3m 04s",
		user: "帮我设计一个滑雪应用：今日雪况、雪道、手表三块屏，再配一个官网首页。",
		reply: [
			"方向定了：傍晚雪山的蓝和橙，最重要的数字放到最大。四个画框都在画布上，是能点的真实页面，不是图片。",
			"选中任意画框就能告诉我怎么改，切到「交互」可以直接点着用。",
		],
		stats: ["164 tok/s", "首字 3.1 s · 输出 8,478 token · 9 次模型调用 · deepseek-v4.1-flash"],
		goal: "设计滑雪应用 Firn",
		tasks: [
			{ label: "今日雪况屏", owner: "design", status: "done" },
			{ label: "雪道屏", owner: "design", status: "done" },
			{ label: "手表屏", owner: "design", status: "doing" },
			{ label: "官网首页", owner: "design", status: "todo" },
			{ label: "校对配色与字号", owner: "scout", status: "todo" },
		],
	},

];

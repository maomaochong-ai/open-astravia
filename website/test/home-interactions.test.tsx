// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * 首页各区块的关键交互：挂载真实组件，按用户的点击路径断言可观察文字与
 * aria 状态，不依赖内部 state 或脆弱 DOM 层级。
 *
 * 语言在导入组件前定成中文：`lang.ts` 在模块初始化时只读一次。
 */
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
// 封面的 PixelSnow 会挂 ResizeObserver；jsdom 没有实现，补一个空壳。
if (!("ResizeObserver" in globalThis)) {
	class ResizeObserverStub {
		observe() {}
		unobserve() {}
		disconnect() {}
	}
	Object.assign(globalThis, { ResizeObserver: ResizeObserverStub });
}

type CoverModule = typeof import("../src/pages/home/Cover");
type FeaturesModule = typeof import("../src/pages/home/Features");
let Cover: CoverModule["HomeCover"];
let Features: FeaturesModule["HomeFeatures"];

beforeAll(async () => {
	document.documentElement.dataset.lang = "zh";
	Cover = (await import("../src/pages/home/Cover")).HomeCover;
	Features = (await import("../src/pages/home/Features")).HomeFeatures;
});

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

function mount(node: React.ReactElement) {
	act(() => {
		root.render(node);
	});
}

function click(target: Element) {
	act(() => {
		(target as HTMLElement).click();
	});
}

beforeEach(() => {
	host = document.createElement("div");
	document.body.appendChild(host);
	root = createRoot(host);
});

afterEach(() => {
	act(() => {
		root.unmount();
	});
	host.remove();
});

describe("封面里的应用窗口", () => {
	it("点击侧栏会话切换当前会话与对话内容", () => {
		mount(<Cover />);
		const sessions = [...host.querySelectorAll<HTMLButtonElement>(".host-side__session")];
		expect(sessions).toHaveLength(5);
		expect(host.querySelectorAll(".host-side__session-spin svg")).toHaveLength(5);
		expect(sessions[0].querySelector(".host-side__session-spin")).not.toBeNull();
		expect(sessions[0].getAttribute("aria-pressed")).toBe("true");
		expect(sessions[0].textContent).toContain("蜂巢协作：给官网加订阅入口");
		expect(host.textContent).toContain("这个功能块比较大，交给蜂巢并行做，记得最后合并回来。");

		const github = sessions.find((button) => button.textContent?.includes("GitHub 工作台"));
		if (!github) throw new Error("缺少 GitHub 会话");
		click(github);
		expect(github.getAttribute("aria-pressed")).toBe("true");
		expect(sessions[0].getAttribute("aria-pressed")).toBe("false");
		expect(host.textContent).toContain("过一遍待我审阅的 PR，CI 失败的那条直接交给 Agent 修。");
	});

	it("对话区顶栏展示项目面包屑与宿主动作，侧栏顶部与底部对齐宿主", () => {
		mount(<Cover />);
		const bar = host.querySelector(".host-frame__bar");
		if (!bar) throw new Error("缺少内容区顶栏");
		expect(bar.querySelector(".host-frame__crumb")?.textContent).toBe("open-astravia");
		expect(bar.querySelector(".host-frame__title")?.textContent).toContain("蜂巢协作：给官网加订阅入口");
		const actions = [...bar.querySelectorAll<HTMLButtonElement>(".host-frame__action-group .host-frame__icon-btn")];
		expect(actions.length).toBe(4);
		click(actions[0]);
		expect(actions[0].getAttribute("aria-pressed")).toBe("true");
		click(actions[1]);
		expect(actions[1].getAttribute("aria-pressed")).toBe("true");
		click(actions[2]);
		expect(actions[2].getAttribute("aria-pressed")).toBe("true");
		expect(host.querySelectorAll(".host-side__top-actions .host-side__tool")).toHaveLength(2);
		expect(host.querySelectorAll(".host-side__spaces .host-side__space")).toHaveLength(4);
		expect(host.querySelector(".host-side__settings-group .host-side__tool")).not.toBeNull();
		expect(host.querySelectorAll(".host-side__traffic i")).toHaveLength(3);
		expect(host.querySelector(".host-side__appicon")).toBeNull();
		// 顶栏应位于会话区与活动栏的共同上方
		const content = host.querySelector(".host-content");
		expect(content?.firstElementChild?.className).toContain("host-frame__bar");
		expect(content?.querySelector(".host-frame__body .host-main")).not.toBeNull();
		expect(content?.querySelector(".host-frame__body .host-panel")).not.toBeNull();
	});

	it("对话区背景使用桌面端同款涂鸦墙纸", () => {
		mount(<Cover />);
		const doodle = host.querySelector(".host-chat [data-chat-doodle]");
		expect(doodle).not.toBeNull();
		expect(doodle?.querySelectorAll("pattern")).toHaveLength(2);
		expect(doodle?.querySelectorAll("linearGradient stop")).toHaveLength(5);
	});

	it("独立模式与分屏模式的会话标签都能下拉切换同项目会话", () => {
		mount(<Cover />);
		// 分屏模式：标题下拉只列当前项目的会话
		const title = host.querySelector<HTMLButtonElement>(".host-frame__title");
		if (!title) throw new Error("缺少会话标题菜单");
		click(title);
		let options = [...host.querySelectorAll<HTMLButtonElement>('[role="listbox"] [role="option"]')];
		expect(options).toHaveLength(5);
		expect(options.map((o) => o.textContent).join(" ")).toContain("设计滑雪应用 Firn");
		const githubOption = options.find((o) => o.textContent?.includes("GitHub 工作台"));
		if (!githubOption) throw new Error("缺少 GitHub 会话选项");
		click(githubOption);
		expect(host.textContent).toContain("GitHub 工作台：处理待审 PR");

		// 活动面板标题栏的独立模式按钮（宿主位置）
		const enterBtn = host.querySelector<HTMLButtonElement>('.host-panel__standalone-btn[aria-label="独立模式"]');
		if (!enterBtn) throw new Error("缺少活动栏独立模式按钮");
		click(enterBtn);
		expect(host.querySelector(".host-frame__body--standalone")).not.toBeNull();
		expect(host.querySelector(".host-standalone-tabs")).not.toBeNull();
		const sessionTab = host.querySelector<HTMLButtonElement>(".host-standalone-tab");
		if (!sessionTab) throw new Error("缺少独立模式会话标签");
		expect(sessionTab.textContent).toContain("open-astravia");
		expect(sessionTab.textContent).toContain("对话");
		click(sessionTab);
		options = [...host.querySelectorAll<HTMLButtonElement>('[role="listbox"] [role="option"]')];
		expect(options).toHaveLength(5);
		const gitOption = options.find((o) => o.textContent?.includes("Git：审查改动并提交"));
		if (!gitOption) throw new Error("缺少同项目 Git 会话");
		click(gitOption);
		expect(host.textContent).toContain("只审这一轮改过的文件，留下意见后一起发给 Agent，再生成提交信息。");
		expect(host.querySelector(".host-frame__body--standalone")).not.toBeNull();

		// 独立模式下切换活动栏标签，整页展示对应视图
		const tabs = [...host.querySelectorAll<HTMLButtonElement>(".host-standalone-tab")];
		const filesTab = tabs.find((tab) => tab.textContent?.trim() === "文件");
		if (!filesTab) throw new Error("缺少独立模式文件标签");
		click(filesTab);
		expect(host.querySelector(".host-panel--standalone")?.textContent).toContain("项目文件");

		// 退出独立模式恢复分屏
		const exitBtn = host.querySelector<HTMLButtonElement>(".host-frame__mode-toggle");
		if (!exitBtn) throw new Error("缺少退出独立模式按钮");
		click(exitBtn);
		expect(host.querySelector(".host-frame__body--standalone")).toBeNull();
		expect(host.querySelector(".host-frame__body .host-panel")).not.toBeNull();
	});

	it("活动栏标签页菜单可添加缺失标签", () => {
		mount(<Cover />);
		const picker = host.querySelector<HTMLButtonElement>('.host-panel__picker button[aria-label="添加标签页"]');
		if (!picker) throw new Error("缺少添加标签页按钮");
		click(picker);
		const item = [...host.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((button) =>
			button.textContent?.includes("设计"),
		);
		if (!item) throw new Error("菜单里缺少设计标签");
		click(item);
		expect([...host.querySelectorAll(".host-panel__tab")].some((tab) => tab.textContent?.includes("设计"))).toBe(true);
		expect(host.querySelector(".host-design")).not.toBeNull();

		// 标签可像宿主一样关闭，关闭后从「+」菜单重新添加
		const designWrap = [...host.querySelectorAll<HTMLElement>(".host-panel__tab-wrap")].find((wrap) =>
			wrap.textContent?.includes("设计"),
		);
		const closeDesign = designWrap?.querySelector<HTMLButtonElement>(".host-panel__tab-close");
		if (!closeDesign) throw new Error("缺少标签关闭按钮");
		click(closeDesign);
		expect([...host.querySelectorAll(".host-panel__tab")].some((tab) => tab.textContent?.includes("设计"))).toBe(false);
		const pickerAgain = host.querySelector<HTMLButtonElement>('.host-panel__picker button[aria-label="添加标签页"]');
		if (!pickerAgain) throw new Error("缺少添加标签页按钮");
		click(pickerAgain);
		const readd = [...host.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((button) =>
			button.textContent?.includes("设计"),
		);
		if (!readd) throw new Error("菜单里缺少可恢复的设计标签");
		click(readd);
		expect(host.querySelector(".host-design")).not.toBeNull();
	});

	it("顶栏的活动栏开关可以收起并展开右侧面板", () => {
		mount(<Cover />);
		const toggle = host.querySelector<HTMLButtonElement>(".host-frame__panel-toggle");
		if (!toggle) throw new Error("缺少活动栏开关");
		expect(toggle.getAttribute("aria-pressed")).toBe("false");
		click(toggle);
		expect(toggle.getAttribute("aria-pressed")).toBe("true");
		expect(host.querySelector(".host-app")?.className).toContain("is-panel-collapsed");
		click(toggle);
		expect(host.querySelector(".host-app")?.className).not.toContain("is-panel-collapsed");
	});
});

describe("设计画布的备注面板", () => {
	it("点击备注工具打开备注框，输入发送后生成画布气泡与卡片", () => {
		mount(<Cover />);
		const design = [...host.querySelectorAll<HTMLButtonElement>(".host-side__session")].find((b) =>
			b.textContent?.includes("设计滑雪应用 Firn"),
		);
		if (!design) throw new Error("缺少设计滑雪应用会话");
		click(design);
		const noteTool = host.querySelector<HTMLButtonElement>('.host-design__tool[aria-label="备注"]');
		if (!noteTool) throw new Error("缺少备注工具");
		click(noteTool);
		const drawer = host.querySelector<HTMLElement>(".firn-notes-drawer");
		if (!drawer) throw new Error("备注开启后缺少备注框");
		const textarea = drawer.querySelector("textarea") as HTMLTextAreaElement;
		expect(textarea).not.toBeNull();
		const valueSetter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
		act(() => {
			valueSetter?.call(textarea, "给新雪数字加一个动画");
			textarea.dispatchEvent(new Event("input", { bubbles: true }));
		});
		const send = drawer.querySelector<HTMLButtonElement>('button[type="submit"]') as HTMLButtonElement;
		click(send);
		expect(host.querySelector(".firn-note-pin")).not.toBeNull();
		const thread = host.querySelector<HTMLElement>(".firn-note-thread");
		if (!thread) throw new Error("发送备注后缺少卡片");
		expect(thread.textContent).toContain("给新雪数字加一个动画");
		expect(host.querySelector(".firn-notes-drawer")).toBeNull();
		// 备注气泡锚在第一张画稿（今日雪况）上
		expect(host.querySelector(".firn-note-pin")?.parentElement?.querySelector(".firn-frame--today")).not.toBeNull();
		click(noteTool);
		expect(host.querySelectorAll(".firn-notes-drawer__item")).toHaveLength(1);
		const selectTool = host.querySelector<HTMLButtonElement>('.host-design__tool[aria-label="选择"]');
		if (!selectTool) throw new Error("缺少选择工具");
		click(selectTool);
		expect(host.querySelector(".firn-notes-drawer")).toBeNull();
	});
});

describe("其余能力区块", () => {
	it("点击能力词切换高亮与说明", () => {
		mount(<Features />);
		const items = [...host.querySelectorAll<HTMLLIElement>(".feat-item")];
		expect(items).toHaveLength(7);
		expect(items[0].className).toContain("is-active");
		click(items[1]);
		expect(items[1].className).toContain("is-active");
		expect(items[0].className).not.toContain("is-active");
		expect(host.textContent).toContain("勾上一批文件夹，一句话一次发下去");
	});
});

describe("交互式宿主外壳", () => {
	it("侧栏项目可展开并切换会话，侧栏可折叠和恢复", () => {
		mount(<Cover />);
		expect(host.querySelectorAll(".host-side__session")).toHaveLength(5);
		const folders = [...host.querySelectorAll<HTMLButtonElement>(".host-side__folder")];
		expect(folders).toHaveLength(3);
		expect(folders.map((folder) => folder.textContent).join(" ")).toContain("astravia-official-marketplace");
		expect(folders.map((folder) => folder.textContent).join(" ")).toContain("open-ai-canvas");
		const poster = [...host.querySelectorAll<HTMLButtonElement>(".host-side__session")].find((b) =>
			b.textContent?.includes("0.6.58 发版海报"),
		);
		if (!poster) throw new Error("缺少发版海报会话");
		click(poster);
		expect(host.textContent).toContain("按我们的像素风，做一张 0.6.58 发版的 16:9 海报。");
		const design = [...host.querySelectorAll<HTMLButtonElement>(".host-side__session")].find((b) =>
			b.textContent?.includes("设计滑雪应用 Firn"),
		);
		if (!design) throw new Error("缺少设计滑雪应用会话");
		click(design);
		expect(host.textContent).toContain("帮我设计一个滑雪应用：今日雪况、雪道、手表三块屏，再配一个官网首页。");
		// 其他项目分组仍存在但不再包含会话
		click(folders[1]);
		expect(host.querySelectorAll(".host-side__session")).toHaveLength(5);

		const collapse = host.querySelector<HTMLButtonElement>('.host-side__top-actions button[aria-label="收起侧栏"]');
		if (!collapse) throw new Error("缺少侧栏折叠按钮");
		click(collapse);
		expect(host.querySelector(".host-app")?.className).toContain("is-side-collapsed");
		const topToggle = host.querySelector<HTMLButtonElement>(".host-frame__icon-btn");
		if (!topToggle) throw new Error("缺少顶栏侧栏开关");
		click(topToggle);
		expect(host.querySelector(".host-app")?.className).not.toContain("is-side-collapsed");
	});

	it("顶栏会话菜单可切换会话，回复区可折叠", () => {
		mount(<Cover />);
		const title = host.querySelector<HTMLButtonElement>(".host-frame__title");
		if (!title) throw new Error("缺少会话标题菜单");
		click(title);
		const options = [...host.querySelectorAll<HTMLButtonElement>('[role="listbox"] [role="option"]')];
		expect(options.length).toBe(5);
		const git = options.find((option) => option.textContent?.includes("Git：审查改动并提交"));
		if (!git) throw new Error("缺少 Git 会话选项");
		click(git);
		expect(host.textContent).toContain("只审这一轮改过的文件，留下意见后一起发给 Agent，再生成提交信息。");

		const done = host.querySelector<HTMLButtonElement>(".host-chat__done");
		if (!done) throw new Error("缺少已完成折叠按钮");
		click(done);
		expect(done.getAttribute("aria-expanded")).toBe("false");
		expect(host.querySelector(".host-chat__reply")?.className).toContain("is-collapsed");
	});

	it("输入框可添加附件、切换模型并发送消息，发送后先思考再流式回复", async () => {
		vi.useFakeTimers();
		try {
			mount(<Cover />);
		const attach = host.querySelector<HTMLButtonElement>('.host-composer__icon-btn');
		if (!attach) throw new Error("缺少附件按钮");
		click(attach);
		expect(host.textContent).toContain("截图.png");

		const modelBtn = host.querySelector<HTMLButtonElement>(".host-composer__model-btn");
		if (!modelBtn) throw new Error("缺少模型按钮");
		click(modelBtn);
		const model = [...host.querySelectorAll<HTMLButtonElement>('[role="listbox"] [role="option"]')].find(
			(option) => option.textContent === "Kimi K2",
		);
		if (!model) throw new Error("缺少模型选项");
		click(model);
		expect(modelBtn.textContent).toContain("Kimi K2");

		const input = host.querySelector<HTMLInputElement>(".host-composer__input");
		const send = host.querySelector<HTMLButtonElement>(".host-composer__send");
		if (!input || !send) throw new Error("缺少输入框或发送按钮");
		expect(send.disabled).toBe(true);
		act(() => {
			const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
			setter?.call(input, "再补一个移动端检查");
			input.dispatchEvent(new Event("input", { bubbles: true }));
		});
		expect(send.disabled).toBe(false);
			click(send);
			expect(host.textContent).toContain("再补一个移动端检查");
			expect(host.querySelector(".host-chat__typing")).not.toBeNull();
			expect(host.textContent).not.toContain("收到，我接着在项目里处理。");
			act(() => {
				vi.advanceTimersByTime(700);
			});
			expect(host.querySelector(".host-chat__typing")).toBeNull();
			expect(host.querySelector(".host-chat__caret")).not.toBeNull();
			act(() => {
				vi.advanceTimersByTime(3000);
			});
			expect(host.textContent).toContain("收到，我接着在项目里处理。");
		} finally {
			vi.useRealTimers();
		}
	});

	it("点击建议消息自动回填对话并流式返回回复", () => {
		vi.useFakeTimers();
		try {
			mount(<Cover />);
			const suggestion = [...host.querySelectorAll<HTMLButtonElement>(".host-chat__suggestion")].find(
				(button) => button.textContent?.includes("做到哪一步了？"),
			);
			if (!suggestion) throw new Error("缺少继续追问建议");
			click(suggestion);
			expect([...host.querySelectorAll(".host-chat__bubble")].some((el) => el.textContent === "做到哪一步了？")).toBe(
				true,
			);
			expect(host.querySelector(".host-chat__typing")).not.toBeNull();
			act(() => {
				vi.advanceTimersByTime(700);
			});
			expect(host.querySelector(".host-chat__typing")).toBeNull();
			expect(host.querySelector(".host-chat__caret")).not.toBeNull();
			act(() => {
				vi.advanceTimersByTime(4000);
			});
			expect(host.textContent).toContain("蜂后已经拆成 4 块：2 块完成");
			expect(host.querySelector(".host-chat__caret")).toBeNull();
		} finally {
			vi.useRealTimers();
		}
	});

	it("活动面板可切到文件、暂存提交，蜂巢内部可切到留言板和蜂巢图", () => {
		mount(<Cover />);
		const tabs = [...host.querySelectorAll<HTMLButtonElement>('.host-panel [role="tab"]')];
		const fileTab = tabs.find((tab) => tab.textContent?.includes("文件"));
		const gitTab = tabs.find((tab) => tab.textContent?.trim() === "Git");
		const hiveTab = tabs.find((tab) => tab.textContent?.includes("蜂巢"));
		if (!fileTab || !gitTab || !hiveTab) throw new Error("缺少活动面板标签");

		click(fileTab);
		expect(host.textContent).toContain("项目文件");
		const rows = [...host.querySelectorAll<HTMLButtonElement>(".host-files__row")];
		expect(rows.length).toBeGreaterThan(1);
		expect(rows[1].textContent).toContain("subscribe.css");
		click(rows[1]);
		expect(rows[1].getAttribute("aria-pressed")).toBe("true");
		expect(host.querySelector(".host-files__preview")).toBeNull();

		click(gitTab);
		const stage = host.querySelector<HTMLButtonElement>(".host-git__stage");
		const commit = host.querySelector<HTMLButtonElement>(".host-git__btn");
		if (!stage || !commit) throw new Error("缺少暂存或提交按钮");
		expect(commit.disabled).toBe(true);
		click(stage);
		expect(commit.disabled).toBe(false);
		click(commit);
		expect(host.textContent).toContain("已提交");

		click(hiveTab);
		// 概览：点击任务与成员查看工蜂详情和记录
		const hiveTask = [...host.querySelectorAll<HTMLButtonElement>(".host-hive-task")].find((button) =>
			button.textContent?.includes("接入提交接口"),
		);
		if (!hiveTask) throw new Error("缺少蜂巢任务行");
		click(hiveTask);
		const detail = host.querySelector(".host-worker-detail");
		expect(detail?.textContent).toContain("@window");
		expect(detail?.textContent).toContain("接入提交接口");
		const recordToggle = host.querySelector<HTMLButtonElement>(".host-worker-detail__toggle");
		if (!recordToggle) throw new Error("缺少查看记录按钮");
		click(recordToggle);
		expect(host.querySelector(".host-worker-record")?.textContent).toContain("读取相关文件并整理结论");
		const member = [...host.querySelectorAll<HTMLButtonElement>(".host-member")].find((button) =>
			button.textContent?.includes("@cover"),
		);
		if (!member) throw new Error("缺少成员按钮");
		click(member);
		expect(host.querySelector(".host-worker-detail")?.textContent).toContain("@cover");

		const modes = [...host.querySelectorAll<HTMLButtonElement>(".host-hive__mode")];
		const board = modes.find((button) => button.textContent === "留言板");
		const graph = modes.find((button) => button.textContent === "蜂巢图");
		if (!board || !graph) throw new Error("缺少蜂巢子视图");
		click(board);
		expect(host.textContent).toContain("同类周报的订阅入口都放在首页顶部。");
		const post = host.querySelector<HTMLButtonElement>(".host-board__btn");
		if (!post) throw new Error("缺少留言条目");
		click(post);
		expect(host.textContent).toContain("收到，我按这个结论调整表单位置。");
		click(graph);
		const workerNode = [...host.querySelectorAll<HTMLButtonElement>(".host-graph__node")].find((button) =>
			button.textContent?.includes("@cover"),
		);
		if (!workerNode) throw new Error("缺少工蜂节点");
		click(workerNode);
		expect(host.querySelector(".host-graph__tasks")?.textContent).toContain("编写订阅表单组件");
		const node = host.querySelector<HTMLButtonElement>(".host-graph__node--queen");
		if (!node) throw new Error("缺少蜂后节点");
		click(node);
		expect(host.textContent).toContain("蜂后负责拆解目标并做文件级合并。");

		// 暂停与继续会切换蜂巢动画状态
		const pause = [...host.querySelectorAll<HTMLButtonElement>(".host-hive__control")].find(
			(button) => button.textContent === "暂停",
		);
		if (!pause) throw new Error("缺少暂停按钮");
		click(pause);
		expect(host.querySelector(".host-hive")?.className).toContain("is-paused");
		expect(pause.textContent).toBe("继续");

		// 结束蜂巢先打开宿主同款结束舞台，可选择落地、逐个查看、丢弃或继续运行
		const endSwarm = [...host.querySelectorAll<HTMLButtonElement>(".host-hive__control")].find(
			(button) => button.textContent === "结束蜂巢",
		);
		if (!endSwarm) throw new Error("缺少结束蜂巢按钮");
		click(endSwarm);
		const endStage = host.querySelector<HTMLElement>(".host-swarm-stage");
		if (!endStage) throw new Error("缺少结束蜂巢舞台");
		for (const label of ["全部落地", "逐个查看", "全部丢弃", "继续运行"]) {
			expect(endStage.textContent).toContain(label);
		}
		const keepRunning = [...endStage.querySelectorAll<HTMLButtonElement>("button")].find(
			(button) => button.textContent === "继续运行",
		);
		if (!keepRunning) throw new Error("缺少继续运行按钮");
		click(keepRunning);
		expect(host.querySelector(".host-swarm-stage")).toBeNull();

		// 落地记录可逐文件合并或丢弃
		const landings = [...host.querySelectorAll<HTMLButtonElement>(".host-hive__mode")].find(
			(button) => button.textContent === "落地记录",
		);
		if (!landings) throw new Error("缺少落地记录标签");
		click(landings);
		const landButtons = [...host.querySelectorAll<HTMLButtonElement>(".host-landings__actions button")];
		const land = landButtons.find((button) => button.textContent === "合并");
		if (!land) throw new Error("缺少合并按钮");
		click(land);
		expect(host.textContent).toContain("已合并");
	});

	it("Git 会话对话区展示真实本轮改动并支持撤回与提交", () => {
		mount(<Cover />);
		const gitSession = [...host.querySelectorAll<HTMLButtonElement>(".host-side__session")].find((button) =>
			button.textContent?.includes("Git：审查改动并提交"),
		);
		if (!gitSession) throw new Error("缺少 Git 会话");
		click(gitSession);
		expect(host.textContent).toContain("这一轮改动了 3 个文件：CommandPalette.tsx（+2 −2）");
		const card = host.querySelector(".git-turn");
		if (!card) throw new Error("缺少 Git 本轮改动卡");
		expect(host.querySelectorAll(".git-turn__item")).toHaveLength(3);

		const toggles = [...host.querySelectorAll<HTMLButtonElement>(".git-turn__toggle")];
		click(toggles[0]);
		expect(host.querySelectorAll(".git-turn__item.is-reverted")).toHaveLength(1);
		click(toggles[0]);
		expect(host.querySelectorAll(".git-turn__item.is-reverted")).toHaveLength(0);

		const actions = [...host.querySelectorAll<HTMLButtonElement>(".git-turn__foot .git-turn__action")];
		const revertAll = actions.find((button) => button.textContent?.includes("全部撤回"));
		if (!revertAll) throw new Error("缺少全部撤回按钮");
		click(revertAll);
		expect(host.querySelectorAll(".git-turn__item.is-reverted")).toHaveLength(3);
		const restoreAll = actions.find((button) => button.textContent?.includes("全部恢复"));
		if (!restoreAll) throw new Error("缺少全部恢复按钮");
		click(restoreAll);
		expect(host.querySelectorAll(".git-turn__item.is-reverted")).toHaveLength(0);

		const commit = host.querySelector<HTMLButtonElement>(".git-turn__commit");
		if (!commit) throw new Error("缺少提交本轮改动按钮");
		click(commit);
		expect(commit.textContent).toContain("已提交");
	});

	it("Git 会话的建议卡展示 Git 操作并流式回复", () => {
		vi.useFakeTimers();
		try {
			mount(<Cover />);
			const gitSession = [...host.querySelectorAll<HTMLButtonElement>(".host-side__session")].find((button) =>
				button.textContent?.includes("Git：审查改动并提交"),
			);
			if (!gitSession) throw new Error("缺少 Git 会话");
			click(gitSession);
			const suggestions = [...host.querySelectorAll<HTMLButtonElement>(".host-chat__suggestion")];
			expect(suggestions.length).toBe(3);
			expect(suggestions.map((item) => item.textContent).join(" ")).toContain("把第 14 行的意见发给 Agent");
			const draft = suggestions.find((item) => item.textContent?.includes("起草提交信息"));
			if (!draft) throw new Error("缺少起草提交信息建议卡");
			click(draft);
			expect(host.querySelector(".host-chat__typing")).not.toBeNull();
			act(() => {
				vi.advanceTimersByTime(700);
			});
			expect(host.querySelector(".host-chat__caret")).not.toBeNull();
			act(() => {
				vi.advanceTimersByTime(6000);
			});
			expect(host.textContent).toContain("已按仓库风格生成提交信息");
			expect(host.querySelector(".host-git__textarea")).not.toBeNull();
		} finally {
			vi.useRealTimers();
		}
	});

	it("设计、GitHub、Git 与海报会话复用同一外壳呈现各自对话区与活动栏", () => {
		mount(<Cover />);
		const pickSession = (label: string) => {
			const button = [...host.querySelectorAll<HTMLButtonElement>(".host-side__session")].find((item) =>
				item.textContent?.includes(label),
			);
			if (!button) throw new Error(`缺少会话：${label}`);
			click(button);
		};

		// 发版海报：参考目标站点的文本对话 + 宿主式文件/Git/GitHub 活动面板
		pickSession("0.6.58 发版海报");
		expect(host.textContent).toContain("按我们的像素风，做一张 0.6.58 发版的 16:9 海报。");
		expect(host.textContent).toContain("做好了，1920 × 1080。");
		expect(host.querySelector(".host-poster")).toBeNull();
		const posterTabs = [...host.querySelectorAll<HTMLButtonElement>("button.host-panel__tab")].map((tab) =>
			tab.textContent?.trim(),
		);
		expect(posterTabs).toEqual(["文件", "Git", "GitHub"]);
		expect(host.querySelector(".host-files")?.textContent).toContain("项目文件");
		const posterRows = [...host.querySelectorAll(".host-files__row")].map((row) => row.textContent ?? "");
		expect(posterRows.join(" ")).toContain("brand-kit.md");
		expect(posterRows.join(" ")).toContain("release-0.6.58.tsx");
		expect(posterRows.join(" ")).toContain("release-0.6.58.png");
		expect(host.textContent).toContain("再做一张方形的社交图");
		expect(host.textContent).toContain("换成浅色背景试试");
		const art = host.querySelector<HTMLButtonElement>(".host-chat__release-btn");
		if (!art) throw new Error("缺少发布笔记插图");
		expect(art.querySelector("img")?.getAttribute("src")).toBe("/images/release-notes/whats-new-0.6.58-zh.webp");
		expect(art.getAttribute("aria-expanded")).toBe("false");
		click(art);
		expect(art.getAttribute("aria-expanded")).toBe("true");
		expect(host.querySelector(".host-chat__release-art")?.className).toContain("is-expanded");

		// 设计画布：Firn 四个画框与设计/交互切换
		pickSession("设计滑雪应用 Firn");
		const frames = [...host.querySelectorAll<HTMLButtonElement>(".host-design__frame")];
		expect(frames.length).toBe(4);
		expect(frames.map((button) => button.textContent ?? "").join(" ")).toContain("今日雪况");
		expect(host.textContent).toContain("干粉雪，上午最好");
		const runsFrame = frames.find((button) => button.textContent?.includes("雪道"));
		if (!runsFrame) throw new Error("缺少雪道画框");
		click(runsFrame);
		expect(host.querySelector(".host-design__canvas")?.className).toContain("is-runs");
		expect(host.textContent).toContain("Lerche");
		expect(host.textContent).toContain("Nordkamm");
		const homeFrame = frames.find((button) => button.textContent?.includes("官网首页"));
		if (!homeFrame) throw new Error("缺少官网首页画框");
		click(homeFrame);
		expect(host.querySelector(".host-design__canvas")?.className).toContain("is-home");
		expect(host.textContent).toContain("先看雪，再出门。");
		const frameMenu = host.querySelector<HTMLElement>(".firn-frame.is-selected .firn-frame-menu");
		if (!frameMenu) throw new Error("选中画框后缺少 Frame Menu");
		expect(frameMenu.textContent).toContain("让 Astravia 去做");
		expect(frameMenu.textContent).toContain("改「官网首页」");
		expect(frameMenu.textContent).toContain("运行交互");
		const sizePill = [...frameMenu.querySelectorAll<HTMLButtonElement>(".firn-frame-menu__pill")].find((b) =>
			b.textContent?.includes("×"),
		);
		if (!sizePill) throw new Error("缺少画框尺寸按钮");
		click(sizePill);
		expect(host.querySelectorAll(".firn-frame-menu__sizes button").length).toBeGreaterThan(2);
		// 插件同款 dock：撤销/重做、选择/抓手/画框、备注+显隐开关、设计体系、缩放
		const zoomValue = host.querySelector<HTMLButtonElement>(".host-design__zoom-value");
		if (!zoomValue) throw new Error("缺少缩放读数");
		expect(zoomValue.textContent?.trim()).toBe("42%");
		const zoomIn = host.querySelector<HTMLButtonElement>('.host-design__tool[aria-label="放大"]');
		if (!zoomIn) throw new Error("缺少放大按钮");
		click(zoomIn);
		expect(zoomValue.textContent?.trim()).toBe("52%");
		click(zoomValue);
		expect(zoomValue.textContent?.trim()).toBe("42%");
		expect(host.querySelector('.host-design__tool[aria-label="隐藏备注"]')).toBeNull();
		const noteSwitch = host.querySelector<HTMLButtonElement>(".host-design__note-switch");
		if (!noteSwitch) throw new Error("缺少备注显隐开关");

		// 备注：点击画布弹出输入卡片，发送后生成 thread 卡片和气泡
		const noteTool = host.querySelector<HTMLButtonElement>('.host-design__tool[aria-label="备注"]');
		const stage = host.querySelector<HTMLElement>(".host-design__stage");
		if (!noteTool || !stage) throw new Error("缺少备注工具或画布");
		click(noteTool);
		click(stage);
		const draft = host.querySelector<HTMLElement>(".firn-note-draft");
		if (!draft) throw new Error("缺少备注草稿卡片");
		const textarea = draft.querySelector("textarea") as HTMLTextAreaElement;
		const valueSetter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
		act(() => {
			valueSetter?.call(textarea, "新雪数字再大一点");
			textarea.dispatchEvent(new Event("input", { bubbles: true }));
		});
		const sendNote = draft.querySelector<HTMLButtonElement>('button[type="submit"]') as HTMLButtonElement;
		click(sendNote);
		expect(host.querySelector(".firn-note-draft")).toBeNull();
		expect(host.querySelector(".firn-note-pin")).not.toBeNull();
		const thread = host.querySelector<HTMLElement>(".firn-note-thread");
		if (!thread) throw new Error("发送后缺少备注卡片");
		expect(thread.textContent).toContain("新雪数字再大一点");
		expect(thread.querySelector(".firn-note-thread__handoff button")).not.toBeNull();

		click(noteSwitch);
		expect(host.querySelector(".firn-note-pin")).toBeNull();
		expect(host.querySelector(".firn-note-thread")).toBeNull();
		click(noteSwitch);
		expect(host.querySelector(".firn-note-pin")).not.toBeNull();
		click(host.querySelector<HTMLButtonElement>('.firn-note-panel__icon[aria-label="关闭"]') as HTMLButtonElement);

		const frameTool = host.querySelector<HTMLButtonElement>('.host-design__tool[aria-label="新建 Frame"]');
		if (!frameTool) throw new Error("缺少画框工具");
		click(frameTool);
		expect(host.querySelectorAll(".firn-frame--extra")).toHaveLength(1);
		const newFrame = host.querySelector<HTMLElement>(".firn-frame--extra");
		expect(newFrame?.querySelector(".firn-frame-menu")?.textContent).toContain("让 Astravia 去做");
		expect(newFrame?.querySelector(".firn-frame-menu")?.textContent).toContain("393 × 852");
		const undo = host.querySelector<HTMLButtonElement>('.host-design__tool[aria-label="撤销"]');
		if (!undo) throw new Error("缺少撤销按钮");
		click(undo);
		expect(host.querySelectorAll(".firn-frame--extra")).toHaveLength(0);
		const redo = host.querySelector<HTMLButtonElement>('.host-design__tool[aria-label="重做"]');
		if (!redo) throw new Error("缺少重做按钮");
		click(redo);
		expect(host.querySelectorAll(".firn-frame--extra")).toHaveLength(1);
		click(undo);
		expect(host.querySelectorAll(".firn-frame.is-selected .firn-frame__handle").length).toBeGreaterThanOrEqual(4);

		// 交互模式：独立预览视图、导航栏、CTA 跳转与后退
		const interact = host.querySelector<HTMLButtonElement>(".host-design__mode:not(.is-active)");
		if (!interact) throw new Error("缺少交互模式按钮");
		click(interact);
		expect(host.querySelector(".host-design")?.className).toContain("is-interact");
		expect(host.querySelector(".host-interact")).not.toBeNull();
		expect(host.querySelector(".host-interact__path")?.textContent).toBe("/today");
		const cta = host.querySelector<HTMLButtonElement>(".host-interact .firn-cta");
		if (!cta) throw new Error("交互视图缺少今日雪况 CTA");
		click(cta);
		expect(host.querySelector(".host-interact__path")?.textContent).toBe("/runs");
		const back = host.querySelector<HTMLButtonElement>('.host-interact__route [aria-label="后退"]');
		if (!back) throw new Error("缺少后退按钮");
		click(back);
		expect(host.querySelector(".host-interact__path")?.textContent).toBe("/today");
		expect(host.querySelector(".host-interact__device")?.className).toContain("is-mobile");
		expect(host.querySelector(".host-interact__device .host-interact__screen")).not.toBeNull();
		expect(host.querySelector(".host-interact__device .host-interact__content .firn-cta")).not.toBeNull();
		const pageTrigger = host.querySelector<HTMLButtonElement>(".host-interact__pages");
		if (!pageTrigger) throw new Error("缺少页面下拉");
		click(pageTrigger);
		const pageOptions = [...host.querySelectorAll<HTMLButtonElement>(".host-interact__page-option")];
		expect(pageOptions).toHaveLength(4);
		const watchOption = pageOptions.find((option) => option.textContent?.trim() === "手表");
		if (!watchOption) throw new Error("缺少手表页面选项");
		click(watchOption);
		expect(host.querySelector(".host-interact__path")?.textContent).toBe("/watch");
		expect(host.querySelector(".host-interact__pages")?.textContent).toContain("手表");
		expect(host.querySelector(".host-interact__device")?.className).toContain("is-watch");
		expect(host.querySelector(".host-interact__device .host-interact__crown")).not.toBeNull();
		// 浮层菜单：当前项高亮带勾选，方向键移动焦点，Escape 收起
		click(pageTrigger);
		const reopened = [...host.querySelectorAll<HTMLButtonElement>(".host-interact__page-option")];
		expect(reopened).toHaveLength(4);
		const selectedOption = reopened.find((option) => option.getAttribute("aria-selected") === "true");
		expect(selectedOption?.textContent).toContain("手表");
		expect(selectedOption?.querySelector(".host-interact__page-check")).not.toBeNull();
		expect(reopened.filter((option) => option.querySelector(".host-interact__page-check"))).toHaveLength(1);
		const menu = host.querySelector<HTMLElement>(".host-interact__pages-menu");
		if (!menu || !selectedOption) throw new Error("缺少页面菜单");
		act(() => {
			selectedOption.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
		});
		expect(document.activeElement).toBe(reopened[3]);
		act(() => {
			menu.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));
		});
		expect(document.activeElement).toBe(selectedOption);
		act(() => {
			menu.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
		});
		expect(host.querySelector(".host-interact__pages-menu")).toBeNull();
		// 切到桌面画框时套用桌面边框外壳
		click(pageTrigger);
		const homeOption = [...host.querySelectorAll<HTMLButtonElement>(".host-interact__page-option")].find(
			(option) => option.textContent?.includes("官网首页"),
		);
		if (!homeOption) throw new Error("缺少官网首页选项");
		click(homeOption);
		expect(host.querySelector(".host-interact__path")?.textContent).toBe("/");
		expect(host.querySelector(".host-interact__device")?.className).toContain("is-desktop");
		// 交互视图里仍可切回设计模式
		const designToggle = [...host.querySelectorAll<HTMLButtonElement>(".host-design__mode")].find(
			(button) => button.textContent?.trim() === "设计",
		);
		if (!designToggle) throw new Error("缺少设计模式按钮");
		click(designToggle);
		expect(host.querySelector(".host-design__canvas")).not.toBeNull();

		// GitHub：可切队列并把 PR 交给 Agent
		pickSession("GitHub 工作台：处理待审 PR");
		expect(host.querySelectorAll(".host-gh__row").length).toBeGreaterThan(0);
		const handoff = host.querySelector<HTMLButtonElement>(".host-gh__detail .host-gh__action");
		if (!handoff) throw new Error("缺少交给 Agent 按钮");
		click(handoff);
		expect(handoff.disabled).toBe(true);
		expect(handoff.textContent).toContain("已在新会话中处理");

		// Git：可切到提交图
		pickSession("Git：审查改动并提交");
		const graphMode = [...host.querySelectorAll<HTMLButtonElement>(".host-git [role=\"tab\"]")].find(
			(button) => button.textContent === "提交图",
		);
		if (!graphMode) throw new Error("缺少提交图标签");
		click(graphMode);
		expect(host.querySelectorAll(".host-git__commit-row").length).toBe(4);
	});
});

describe("蜂巢会话扩展与活动栏联动", () => {
	const hiveControl = (label: string): HTMLButtonElement => {
		const button = [...host.querySelectorAll<HTMLButtonElement>(".host-hive__control")].find(
			(item) => item.textContent === label,
		);
		if (!button) throw new Error(`缺少蜂巢控制按钮：${label}`);
		return button;
	};

	it("蜂巢会话输入框支持 @ 提及工蜂并生成可展开的回复卡", () => {
		vi.useFakeTimers();
		try {
			mount(<Cover />);
			expect(host.querySelectorAll(".host-swarm-reply").length).toBeGreaterThan(0);
			const firstOpen = host.querySelector<HTMLButtonElement>(".host-swarm-reply__open");
			if (!firstOpen) throw new Error("缺少工蜂回复卡的查看记录按钮");
			click(firstOpen);
			expect(firstOpen.getAttribute("aria-expanded")).toBe("true");
			expect(host.querySelector(".host-swarm-reply__record")?.textContent).toContain(
				"读取相关文件并整理结论",
			);

			const input = host.querySelector<HTMLInputElement>(".host-composer__input");
			if (!input) throw new Error("缺少输入框");
			act(() => {
				const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
				setter?.call(input, "@cov");
				input.dispatchEvent(new Event("input", { bubbles: true }));
			});
			const options = [...host.querySelectorAll<HTMLButtonElement>(".host-composer__mention")];
			expect(options).toHaveLength(1);
			expect(options[0].textContent).toContain("@cover");
			expect(options[0].textContent).toContain("编写订阅表单组件");
			click(options[0]);
			expect(input.value).toBe("@cover ");
			const send = host.querySelector<HTMLButtonElement>(".host-composer__send");
			if (!send) throw new Error("缺少发送按钮");
			expect(send.disabled).toBe(false);
			click(send);
			const pendingCard = host.querySelector<HTMLElement>(".host-chat__sent .host-swarm-reply");
			expect(pendingCard?.textContent).toContain("你的指示");
			expect(pendingCard?.textContent).toContain("正在回复…");
			act(() => {
				vi.advanceTimersByTime(700);
			});
			const resolvedCard = host.querySelector<HTMLElement>(".host-chat__sent .host-swarm-reply");
			expect(resolvedCard?.getAttribute("data-status")).toBe("resolved");
			expect(resolvedCard?.textContent).toContain("收到，已按你的指示处理");
		} finally {
			vi.useRealTimers();
		}
	});

	it("概览可打开「了解蜂巢模式」引导弹层并切到下一步", () => {
		mount(<Cover />);
		click(hiveControl("了解蜂巢模式"));
		const guide = host.querySelector<HTMLElement>(".host-swarm-guide");
		if (!guide) throw new Error("缺少蜂巢模式引导弹层");
		expect(guide.getAttribute("role")).toBe("dialog");
		expect(guide.textContent).toContain("说一句话，蜂后拆任务");
		const prev = [...guide.querySelectorAll<HTMLButtonElement>(".host-swarm-guide__btn")].find(
			(button) => button.textContent === "上一步",
		);
		expect(prev?.disabled).toBe(true);
		const next = [...guide.querySelectorAll<HTMLButtonElement>(".host-swarm-guide__btn")].find(
			(button) => button.textContent === "下一步",
		);
		if (!next) throw new Error("缺少下一步按钮");
		click(next);
		expect(host.querySelector(".host-swarm-guide")?.textContent).toContain(
			"工蜂在隔离副本里并行推进",
		);
		const close = host.querySelector<HTMLButtonElement>(".host-swarm-guide__close");
		if (!close) throw new Error("缺少引导关闭按钮");
		click(close);
		expect(host.querySelector(".host-swarm-guide")).toBeNull();
	});

	it("底栏显示动态成本，并可通过蜂巢切换器回看更早蜂巢", () => {
		mount(<Cover />);
		const summary = host.querySelector(".host-hive__summary")?.textContent ?? "";
		expect(summary).toContain("$0.68");
		expect(summary).not.toContain("$0.66");
		const trigger = host.querySelector<HTMLButtonElement>(".host-swarm-switcher__trigger");
		if (!trigger) throw new Error("缺少蜂巢切换器");
		expect(trigger.textContent).toContain("最新");
		click(trigger);
		const options = [...host.querySelectorAll<HTMLButtonElement>(".host-swarm-switcher__option")];
		expect(options).toHaveLength(2);
		const earlier = options.find((option) => option.textContent?.includes("更早 1"));
		if (!earlier) throw new Error("缺少上一轮蜂巢选项");
		click(earlier);
		expect(host.querySelector(".host-hive")?.className).toContain("is-ended");
		expect(host.querySelector(".host-hive__summary")?.textContent).toContain("正在查看更早的蜂巢");
		expect(
			[...host.querySelectorAll<HTMLButtonElement>(".host-hive__control")].some(
				(button) => button.textContent === "暂停",
			),
		).toBe(false);

		const triggerAgain = host.querySelector<HTMLButtonElement>(".host-swarm-switcher__trigger");
		if (!triggerAgain) throw new Error("缺少切换回最新蜂巢的入口");
		click(triggerAgain);
		const latest = [...host.querySelectorAll<HTMLButtonElement>(".host-swarm-switcher__option")].find(
			(option) => option.textContent?.includes("最新"),
		);
		if (!latest) throw new Error("缺少最新蜂巢选项");
		click(latest);
		expect(host.querySelector(".host-hive")?.className).not.toContain("is-ended");
		expect(host.querySelector(".host-hive__summary")?.textContent).toContain("$0.68");
	});

	it("模拟应用重启舞台的继续、结束与暂不处理都会给出反馈并关闭弹层", () => {
		mount(<Cover />);
		click(hiveControl("模拟应用重启"));
		let stage = host.querySelector<HTMLElement>(".host-swarm-restart");
		if (!stage) throw new Error("缺少应用重启舞台");
		expect(stage.textContent).toContain("还有 3 个工蜂没做完");
		expect(stage.textContent).toContain("@window");
		const continueButton = [...stage.querySelectorAll<HTMLButtonElement>("button")].find(
			(button) => button.textContent === "继续",
		);
		if (!continueButton) throw new Error("缺少继续按钮");
		click(continueButton);
		expect(host.querySelector(".host-swarm-restart")).toBeNull();
		expect(host.querySelector(".host-hive__notice")?.textContent).toContain(
			"已继续运行中断的蜂巢",
		);

		click(hiveControl("模拟应用重启"));
		stage = host.querySelector<HTMLElement>(".host-swarm-restart");
		if (!stage) throw new Error("重新打开后缺少应用重启舞台");
		const laterButton = [...stage.querySelectorAll<HTMLButtonElement>("button")].find(
			(button) => button.textContent === "暂不处理",
		);
		if (!laterButton) throw new Error("缺少暂不处理按钮");
		click(laterButton);
		expect(host.querySelector(".host-swarm-restart")).toBeNull();
		expect(host.querySelector(".host-hive")?.className).toContain("is-paused");
		expect(host.querySelector(".host-hive__notice")?.textContent).toContain(
			"已暂不处理，蜂巢保持暂停",
		);

		click(hiveControl("模拟应用重启"));
		stage = host.querySelector<HTMLElement>(".host-swarm-restart");
		if (!stage) throw new Error("再次打开后缺少应用重启舞台");
		const endButton = [...stage.querySelectorAll<HTMLButtonElement>("button")].find(
			(button) => button.textContent === "结束蜂巢",
		);
		if (!endButton) throw new Error("缺少结束蜂巢按钮");
		click(endButton);
		expect(host.querySelector(".host-swarm-restart")).toBeNull();
		expect(host.querySelector(".host-swarm-stage")).not.toBeNull();
		expect(host.querySelector(".host-hive__notice")?.textContent).toContain(
			"已结束被中断的蜂巢",
		);
		const keepRunning = [
			...(host.querySelector(".host-swarm-stage")?.querySelectorAll<HTMLButtonElement>("button") ?? []),
		].find((button) => button.textContent === "继续运行");
		if (!keepRunning) throw new Error("缺少继续运行按钮");
		click(keepRunning);
		expect(host.querySelector(".host-swarm-stage")).toBeNull();
		expect(host.querySelector(".host-hive__notice")).toBeNull();
		expect(host.querySelector(".host-hive")?.className).not.toContain("is-ended");
	});

	it("结束舞台的全部落地会同步落地记录并结束蜂巢，逐个查看直接进入落地记录", () => {
		mount(<Cover />);
		click(hiveControl("结束蜂巢"));
		const stage = host.querySelector<HTMLElement>(".host-swarm-stage");
		if (!stage) throw new Error("缺少结束蜂巢舞台");
		expect(stage.textContent).toContain("还有 3 个工蜂的改动没落地");
		expect(stage.querySelectorAll(".host-swarm-stage__rows > div")).toHaveLength(3);
		expect(stage.textContent).toContain("@window");
		expect(stage.textContent).not.toContain("@scout");
		expect(stage.textContent).not.toContain("@cover");
		const reviewEach = [...stage.querySelectorAll<HTMLButtonElement>("button")].find(
			(button) => button.textContent === "逐个查看",
		);
		if (!reviewEach) throw new Error("缺少逐个查看按钮");
		click(reviewEach);
		expect(host.querySelector(".host-swarm-stage")).toBeNull();
		expect(host.querySelector(".host-landings")).not.toBeNull();
		expect(host.querySelector(".host-hive")?.className).not.toContain("is-ended");

		click(hiveControl("结束蜂巢"));
		const reopenStage = host.querySelector<HTMLElement>(".host-swarm-stage");
		if (!reopenStage) throw new Error("再次打开后缺少结束蜂巢舞台");
		const landAll = [...reopenStage.querySelectorAll<HTMLButtonElement>("button")].find(
			(button) => button.textContent === "全部落地",
		);
		if (!landAll) throw new Error("缺少全部落地按钮");
		click(landAll);
		expect(host.querySelector(".host-swarm-stage")).toBeNull();
		expect(host.querySelector(".host-hive")?.className).toContain("is-ended");
		expect(host.querySelector(".host-hive__notice")?.textContent).toBe("全部改动已落地");
		const landingsMode = [...host.querySelectorAll<HTMLButtonElement>(".host-hive__mode")].find(
			(button) => button.textContent === "落地记录",
		);
		if (!landingsMode) throw new Error("缺少落地记录标签");
		click(landingsMode);
		const i18nRow = host.querySelector<HTMLElement>('[data-landing="land-i18n"]');
		expect(i18nRow?.getAttribute("data-status")).toBe("landed");
		expect(i18nRow?.textContent).toContain("已合并");
	});
});

describe("设计画布的画框布局与菜单", () => {
	const mountDesign = () => {
		mount(<Cover />);
		const design = [...host.querySelectorAll<HTMLButtonElement>(".host-side__session")].find((button) =>
			button.textContent?.includes("设计滑雪应用 Firn"),
		);
		if (!design) throw new Error("缺少设计滑雪应用会话");
		click(design);
	};
	const rectOf = (element: Element) => {
		const style = (element as HTMLElement).style;
		return {
			x: Number.parseFloat(style.left),
			y: Number.parseFloat(style.top),
			width: Number.parseFloat(style.width),
			height: Number.parseFloat(style.height),
		};
	};
	const overlaps = (
		a: { x: number; y: number; width: number; height: number },
		b: { x: number; y: number; width: number; height: number },
	) => a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
	const openContextMenu = (target: Element, clientX = 60, clientY = 100) => {
		act(() => {
			target.dispatchEvent(
				new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX, clientY }),
			);
		});
	};

	it("新建 Frame 自动放到空余空间，不覆盖已有画框且连续新建互不重叠", () => {
		mountDesign();
		const initial = [...host.querySelectorAll<HTMLElement>(".firn-frame")].map(rectOf);
		expect(initial).toHaveLength(4);
		const frameTool = host.querySelector<HTMLButtonElement>('.host-design__tool[aria-label="新建 Frame"]');
		if (!frameTool) throw new Error("缺少画框工具");
		click(frameTool);
		click(frameTool);
		const extras = [...host.querySelectorAll<HTMLElement>(".firn-frame--extra")];
		expect(extras).toHaveLength(2);
		const placed = extras.map(rectOf);
		for (const rect of placed) {
			expect(rect.width).toBe(165);
			expect(rect.height).toBe(358);
			expect(rect.y).toBe(72);
		}
		expect(placed[1].x).toBeGreaterThan(placed[0].x + placed[0].width);
		expect(overlaps(placed[0], placed[1])).toBe(false);
		for (const rect of placed) {
			for (const existing of initial) expect(overlaps(rect, existing)).toBe(false);
		}
		expect(host.querySelector(".firn-frame--extra .firn-frame-menu")?.textContent).toContain("393 × 852");
	});

	it("Frame Menu 与右键菜单提供展开收起、重命名与删除等宿主语义操作", () => {
		mountDesign();
		// 展开 / 收起当前选中的画框
		const today = host.querySelector<HTMLElement>(".firn-frame--today");
		if (!today) throw new Error("缺少今日雪况画框");
		click(today.querySelector<HTMLButtonElement>(".host-design__frame") as HTMLButtonElement);
		expect(rectOf(today).height).toBe(302);
		const expandButton = [...host.querySelectorAll<HTMLButtonElement>(".firn-frame-menu__pill")].find(
			(button) => button.textContent?.includes("展开画框"),
		);
		if (!expandButton) throw new Error("缺少展开画框按钮");
		click(expandButton);
		expect(rectOf(today).height).toBe(453);
		const collapseButton = [...host.querySelectorAll<HTMLButtonElement>(".firn-frame-menu__pill")].find(
			(button) => button.textContent?.includes("收起画框"),
		);
		if (!collapseButton) throw new Error("缺少收起画框按钮");
		click(collapseButton);
		expect(rectOf(today).height).toBe(302);

		// 右键菜单：语义与宿主 FrameContextMenu 对齐
		openContextMenu(today);
		const menu = host.querySelector<HTMLElement>(".firn-context-menu");
		if (!menu) throw new Error("右键后缺少画框菜单");
		const labels = [...menu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].map(
			(item) => item.textContent ?? "",
		);
		expect(labels.join(" ")).toContain("运行交互");
		expect(labels.join(" ")).toContain("重命名");
		expect(labels.join(" ")).toContain("复制图片");
		expect(labels.join(" ")).toContain("复制完整长图");
		expect(labels.join(" ")).toContain("导出样机图");
		expect(labels.join(" ")).toContain("删除画框");

		// 复制选项给出反馈并关闭菜单
		const copyItem = [...menu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((item) =>
			item.textContent?.includes("复制图片"),
		);
		if (!copyItem) throw new Error("缺少复制图片菜单项");
		click(copyItem);
		expect(host.querySelector(".firn-context-menu")).toBeNull();
		expect(host.textContent).toContain("已复制画框图片");

		// 重命名进入标题输入框，Escape 取消
		openContextMenu(today);
		const renameItem = [...host.querySelectorAll<HTMLButtonElement>('.firn-context-menu [role="menuitem"]')].find(
			(item) => item.textContent?.includes("重命名"),
		);
		if (!renameItem) throw new Error("缺少重命名菜单项");
		click(renameItem);
		expect(host.querySelector(".firn-frame__title-input")).not.toBeNull();
		act(() => {
			(host.querySelector(".firn-frame__title-input") as HTMLInputElement).dispatchEvent(
				new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
			);
		});
		expect(host.querySelector(".firn-frame__title-input")).toBeNull();

		// 删除画框后可撤销恢复
		openContextMenu(today);
		const deleteItem = [...host.querySelectorAll<HTMLButtonElement>('.firn-context-menu [role="menuitem"]')].find(
			(item) => item.textContent?.includes("删除画框"),
		);
		if (!deleteItem) throw new Error("缺少删除画框菜单项");
		click(deleteItem);
		expect(host.querySelectorAll(".firn-frame")).toHaveLength(3);
		expect(host.textContent).toContain("已删除画框");
		const undo = host.querySelector<HTMLButtonElement>('.host-design__tool[aria-label="撤销"]');
		if (!undo) throw new Error("缺少撤销按钮");
		click(undo);
		expect(host.querySelectorAll(".firn-frame")).toHaveLength(4);
		expect(host.querySelector(".firn-frame--today")).not.toBeNull();

		// 新建的空白画框没有长图，不给出「复制完整长图」
		const frameTool = host.querySelector<HTMLButtonElement>('.host-design__tool[aria-label="新建 Frame"]');
		if (!frameTool) throw new Error("缺少画框工具");
		click(frameTool);
		const extra = host.querySelector<HTMLElement>(".firn-frame--extra");
		if (!extra) throw new Error("缺少新建画框");
		openContextMenu(extra);
		const extraLabels = [...host.querySelectorAll<HTMLButtonElement>('.firn-context-menu [role="menuitem"]')].map(
			(item) => item.textContent ?? "",
		);
		expect(extraLabels.join(" ")).not.toContain("复制完整长图");
		expect(extraLabels.join(" ")).toContain("删除画框");
	});

	it("右键菜单的「运行交互」直接进入该画框的交互预览", () => {
		mountDesign();
		const homeFrame = host.querySelector<HTMLElement>(".firn-frame--home");
		if (!homeFrame) throw new Error("缺少官网首页画框");
		openContextMenu(homeFrame);
		const runItem = [...host.querySelectorAll<HTMLButtonElement>('.firn-context-menu [role="menuitem"]')].find(
			(item) => item.textContent?.includes("运行交互"),
		);
		if (!runItem) throw new Error("缺少运行交互菜单项");
		click(runItem);
		expect(host.querySelector(".host-interact__path")?.textContent).toBe("/");
		expect(host.querySelector(".host-interact__device")?.className).toContain("is-desktop");
	});
});

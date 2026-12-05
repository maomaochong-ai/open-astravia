import { useEffect, useState } from "react";
import {
	ArrowUp,
	BookOpen,
	Check,
	ChevronDown,
	Command,
	Eye,
	FileText,
	FolderOpen,
	LayoutGrid,
	ListChecks,
	Loader,
	Maximize2,
	Paperclip,
	Pause,
	Play,
	Plus,
	Search,
	Settings,
	ShieldCheck,
	Sparkles,
	X,
} from "lucide-react";
import { Glyph } from "../app/icons";
import { useTr } from "../app/i18n";

/* ---------- 任务走查 ----------
   右侧面板不是插画，而是按真实客户端的信息架构拼出来的界面：
   标题栏 + 侧栏（项目 / 会话 / 知识库）+ 主区 + 状态栏，
   每一步只换主区。文案取自产品本身（新会话页、工具别名、知识库），
   不再使用「工作流模板卡片」这类产品里并不存在的东西。 */

export type JourneyStep = {
	id: string;
	num: string;
	title: string;
	desc: string;
	chipLabel: string;
	chipText: string;
	/** 面板主区那一行视图标题 */
	view: string;
};

const JOURNEY: JourneyStep[] = [
	{
		id: "需求",
		num: "01 · 提出需求",
		title: "交给 Astravia 材料，也告诉它最终目标",
		desc: "选好项目与工作模式，把已经确认的材料挂上来，再用一句话说明希望拿到什么结果。",
		chipLabel: "输入已准备",
		chipText: "已添加 3 个源文件",
		view: "新会话",
	},
	{
		id: "执行",
		num: "02 · 执行任务",
		title: "让计划变成看得见的工作过程",
		desc: "智能体读完材料就列出待办，逐条调用读取、写入与命令工具，每一步都能在面板里核对。",
		chipLabel: "任务已完成",
		chipText: "完成 4 个待办 · 写入 4 个文件",
		view: "网站初稿",
	},
	{
		id: "交付",
		num: "03 · 交付结果",
		title: "审阅真正的结果，而不是另一段聊天记录",
		desc: "草稿直接在应用内预览，改了哪些文件、跑过哪些检查，一屏就能看完。",
		chipLabel: "输出已就绪",
		chipText: "网站草稿可以开始审阅",
		view: "预览",
	},
	{
		id: "沉淀",
		num: "04 · 一键沉淀",
		title: "把刚交付的文件收进知识库",
		desc: "在文件列表中多选产出文件，右键选择「添加到知识库」，下一次任务就能直接检索这些材料。",
		chipLabel: "已加入知识库",
		chipText: "4 个交付文件可复用",
		view: "交付物",
	},
	{
		id: "知识",
		num: "05 · 知识沉淀",
		title: "在知识库里立刻看到刚添加的文件",
		desc: "标题、标签与来源一起记下来，文件不再是一次性的产物。",
		chipLabel: "知识工作区",
		chipText: "文件可持续检索和复用",
		view: "全部知识库",
	},
];

/** 自动演示的停留时长：与 step-card 的点击行为保持一致，改这里就够了 */
const DWELL = 5600;

const SESSIONS = [
	{ title: "网站初稿", meta: "刚刚" },
	{ title: "整理品牌素材", meta: "2 天前" },
	{ title: "发布前检查", meta: "上周" },
];

const ATTACHMENTS = ["品牌规范.md", "产品截图.png", "竞品调研.pdf"];

const LEDGE = ["内容创作", "浏览器操作", "图表渲染", "图像生成"];

const TODOS: [string, string][] = [
	["读取 3 份材料，提取品牌与产品信息", "2 个工具"],
	["写 4 个文件，先搭出首页骨架", "写 4 个文件"],
	["补齐响应式与深浅主题样式", "写 2 个文件"],
	["跑一遍构建与检查，确认可以交付", "4 项检查"],
];

/** 工具名走产品里的别名表：read / write / bash 的中文显示 */
const CALLS: [string, string, string][] = [
	["读取", "materials/brand.md", "18 行"],
	["读取", "materials/product.md", "12 行"],
	["写入", "site/index.html", "+86 行"],
	["执行命令", "npm run build", "通过"],
];

const FILES = [
	{ ext: "html", name: "site/index.html", meta: "4.2 KB" },
	{ ext: "css", name: "site/style.css", meta: "6.8 KB" },
	{ ext: "ts", name: "site/main.ts", meta: "1.4 KB" },
	{ ext: "md", name: "site/README.md", meta: "0.9 KB" },
];

const ENTRIES = [
	{ tag: "网站", title: "首页结构与文案", from: "来自 site/index.html" },
	{ tag: "样式", title: "响应式与暗色主题", from: "来自 site/style.css" },
	{ tag: "交互", title: "导航与表单行为", from: "来自 site/main.ts" },
	{ tag: "说明", title: "交付说明与后续步骤", from: "来自 site/README.md" },
];

/* ---------- 窗口外壳 ---------- */

function AppShell({ step, children }: { step: JourneyStep; children: React.ReactNode }) {
	const t = useTr();

	return (
		<div className="appwin">
			<div className="appwin__bar">
				<span className="appwin__dots" aria-hidden="true">
					<i />
					<i />
					<i />
				</span>
				<span className="appwin__brand">Astravia</span>
				<span className="appwin__crumb">{t("官网改版")}</span>
				<span className="appwin__tag">{t(step.chipLabel)}</span>
			</div>

			<div className="appwin__grid">
				<aside className="appwin__side">
					<span className="appwin__proj">
						<Glyph icon={FolderOpen} size={13} />
						<span className="appwin__proj-name">{t("官网改版")}</span>
						<Glyph icon={ChevronDown} size={12} className="appwin__caret" />
					</span>

					<span className="appwin__new">
						<Glyph icon={Plus} size={12} />
						<span>{t("新会话")}</span>
					</span>

					<p className="appwin__side-label">{t("会话")}</p>
					<ul className="appwin__sessions">
						{SESSIONS.map((item, at) => (
							<li className={at === 0 ? "appwin__session is-on" : "appwin__session"} key={item.title}>
								<span className="appwin__session-title">{t(item.title)}</span>
								<span className="appwin__session-meta">{t(item.meta)}</span>
							</li>
						))}
					</ul>

					<ul className="appwin__side-foot">
						<li className="is-on">
							<Glyph icon={BookOpen} size={13} />
							<span>{t("知识库")}</span>
							<em>4</em>
						</li>
						<li>
							<Glyph icon={Settings} size={13} />
							<span>{t("设置")}</span>
						</li>
					</ul>
				</aside>

				<div className="appwin__main">
					<header className="appwin__head">
						<h3 className="appwin__view">{t(step.view)}</h3>
						<span className="appwin__tools" aria-hidden="true">
							<span className="appwin__tool">
								<Glyph icon={Search} size={13} />
							</span>
							<span className="appwin__tool">
								<Glyph icon={LayoutGrid} size={13} />
							</span>
							<span className="appwin__tool">
								<Glyph icon={Maximize2} size={12} />
							</span>
						</span>
					</header>

					<div className="appwin__body" key={step.id}>
						{children}
					</div>

					<div className="appwin__composer">
						<span className="appwin__composer-pill">
							<Glyph icon={Command} size={11} />
							<span className="appwin__composer-text">
								{t("向 Astravia 提问，使用 / 唤出技能，@ 引用文件")}
							</span>
							<span className="appwin__composer-send" aria-hidden="true">
								<Glyph icon={ArrowUp} size={10} />
							</span>
						</span>
					</div>

					{/* 应用窗口的状态栏，不是页面页脚：用 div，免得和收尾区块的 footer 契约混在一起 */}
					<div className="appwin__status">
						<span className="appwin__status-item">
							<Glyph icon={ShieldCheck} size={11} />
							{t("沙盒受限")}
						</span>
						<span className="appwin__status-item">
							{t("工作")} · Kimi K2
						</span>
						<span className="appwin__status-item appwin__status-num">1.2k tokens · 12.4s</span>
					</div>
				</div>
			</div>
		</div>
	);
}

/* ---------- 01 新会话 ---------- */

function NewSessionPanel() {
	const t = useTr();

	return (
		<div className="ns">
			<div className="ns__hero">
				{/* 头像用字母牌画出来：这一段是代码模拟的应用界面，不该再插位图 */}
				<span className="ns__avatars" aria-hidden="true">
					<span className="ns__avatar ns__avatar--a">A</span>
					<span className="ns__avatar ns__avatar--b">M</span>
					<span className="ns__avatar ns__avatar--c">K</span>
					<span className="ns__more">+2</span>
				</span>
				<p className="ns__greet">{t("你好，毛毛虫")}</p>
				<p className="ns__sub">{t("我可以帮助你处理工作，有什么我可以帮你的吗？")}</p>
			</div>

			<div className="ns__options">
				<span className="ns__seg">
					<span className="ns__seg-item is-on">
						<Glyph icon={Sparkles} size={12} />
						{t("工作")}
					</span>
					<span className="ns__seg-item">
						<Glyph icon={Command} size={12} />
					</span>
				</span>
				<span className="ns__chip">
					<Glyph icon={FolderOpen} size={12} />
					{t("官网改版")}
				</span>
				<span className="ns__chip">
					<Glyph icon={ShieldCheck} size={12} />
					{t("沙盒受限")}
				</span>
			</div>

			<div className="ns__composer">
				{/* 演示的第一步：光标在输入框里把这句话打出来，随后材料逐个挂上 */}
				<p className="ns__placeholder">
					<span className="ns__typed">{t("向 Astravia 提问，使用 / 唤出技能，@ 引用文件")}</span>
				</p>
				<ul className="ns__files">
					{ATTACHMENTS.map((name, index) => (
						<li key={name} style={{ "--i": index } as React.CSSProperties}>
							<Glyph icon={FileText} size={11} />
							<span>{t(name)}</span>
							<Glyph icon={X} size={10} />
						</li>
					))}
				</ul>
				<div className="ns__toolbar">
					<span className="ns__tools">
						<span className="ns__icon-btn">
							<Glyph icon={Plus} size={12} />
						</span>
						<span className="ns__icon-btn">
							<Glyph icon={Paperclip} size={12} />
						</span>
						<span className="ns__model">
							Kimi K2
							<Glyph icon={ChevronDown} size={10} />
						</span>
					</span>
					<span className="ns__send">
						<Glyph icon={ArrowUp} size={13} />
					</span>
				</div>
			</div>

			<ul className="ns__ledge">
				{LEDGE.map((name, index) => (
					<li className={index === 0 ? "is-on" : undefined} key={name}>
						<Glyph icon={Sparkles} size={11} />
						{t(name)}
					</li>
				))}
			</ul>
		</div>
	);
}

/* ---------- 02 执行 ---------- */

function RunPanel() {
	const t = useTr();

	return (
		<div className="run">
			<div className="run__todo">
				<div className="run__todo-head">
					<Glyph icon={ListChecks} size={12} />
					<span>{t("待办")}</span>
					<span className="run__todo-count">4 / 4</span>
				</div>
				<div className="run__bar">
					<i />
				</div>
				<ol className="run__steps">
					{TODOS.map(([text, meta], index) => (
						<li className="run__step" key={text} style={{ "--i": index } as React.CSSProperties}>
							<span className="run__tick">
								<Glyph icon={Check} size={9} />
							</span>
							<span className="run__step-text">{t(text)}</span>
							<span className="run__step-meta">{t(meta)}</span>
						</li>
					))}
				</ol>
			</div>

			<div className="run__calls">
				<p className="run__label">{t("工具调用")}</p>
				{CALLS.map(([name, arg, meta], index) => (
					<div className="run__call" key={arg} style={{ "--i": index } as React.CSSProperties}>
						<span className="run__call-ico">
							<Glyph icon={index < 3 ? Check : Eye} size={10} />
						</span>
						<span className="run__call-name">{t(name)}</span>
						<span className="run__call-arg">{arg}</span>
						<span className="run__call-meta">{t(meta)}</span>
					</div>
				))}
			</div>
		</div>
	);
}

/* ---------- 03 交付 ---------- */

function PreviewPanel() {
	const t = useTr();

	return (
		<div className="pv">
			<div className="pv__bar">
				<span className="pv__tab is-on">{t("预览")}</span>
				<span className="pv__url">
					<Glyph icon={ShieldCheck} size={10} />
					localhost:5173
				</span>
				<span className="pv__open">
					<Glyph icon={Eye} size={11} />
					{t("在浏览器中打开")}
				</span>
			</div>

			{/* 预览的是刚写出来的网页：深色配色跟应用面板一致，浅色主题下也不出现白底 */}
			<div className="pv__frame">
				<div className="pv__site">
					<div className="pv__nav">
						<span className="pv__logo" />
						<span className="pv__brand">{t("山雾")}</span>
						<span className="pv__links">
							<span>{t("产品")}</span>
							<span>{t("方案")}</span>
							<span>{t("文档")}</span>
						</span>
						<span className="pv__cta">{t("开始使用")}</span>
					</div>

					<p className="pv__title">{t("小团队的项目工作台")}</p>
					<p className="pv__sub">{t("进度、文件与沟通收在同一处，不用再翻五个标签页。")}</p>
					<span className="pv__btn">{t("免费开始")}</span>

					<div className="pv__cards">
						{[
							["计划", "把本周要做的事排进同一条时间线。"],
							["文档", "文件、结论与截图都留在项目里。"],
							["回顾", "每周自动汇总进度与未完成项。"],
						].map(([title, body]) => (
							<div className="pv__card" key={title}>
								<b>{t(title)}</b>
								{t(body)}
							</div>
						))}
					</div>
				</div>
			</div>

			<ul className="pv__checks">
				<li>
					<Glyph icon={Check} size={10} />
					{t("4 个文件已写入")}
				</li>
				<li>
					<Glyph icon={Check} size={10} />
					{t("4 项检查通过")}
				</li>
				<li>
					<Glyph icon={Check} size={10} />
					{t("深浅主题 · 响应式")}
				</li>
			</ul>
		</div>
	);
}

/* ---------- 04 沉淀 ---------- */

function FilesPanel() {
	const t = useTr();

	return (
		<div className="ff">
			<div className="ff__head">
				<Glyph icon={FolderOpen} size={11} />
				<span>site/</span>
				<span className="ff__badge">{t("已加入知识库")}</span>
			</div>

			<ul className="ff__list">
				{FILES.map((file, index) => (
					<li className="ff__row" key={file.name} style={{ "--i": index } as React.CSSProperties}>
						<span className="ff__check">
							<Glyph icon={Check} size={9} />
						</span>
						<span className={`ff__ext ff__ext--${file.ext}`}>{file.ext}</span>
						<span className="ff__name">{file.name}</span>
						<span className="ff__meta">{file.meta}</span>
					</li>
				))}
			</ul>

			<div className="ff__menu">
				<span className="ff__menu-item">
					<Glyph icon={Eye} size={11} />
					{t("打开")}
				</span>
				<span className="ff__menu-item">
					<Glyph icon={FolderOpen} size={11} />
					{t("在文件管理器中显示")}
				</span>
				<span className="ff__menu-item is-on">
					<Glyph icon={BookOpen} size={11} />
					{t("添加到知识库")}
				</span>
			</div>
		</div>
	);
}

/* ---------- 05 知识 ---------- */

function KnowledgePanel() {
	const t = useTr();

	return (
		<div className="kbp">
			<div className="kbp__top">
				<span className="kbp__search">
					<Glyph icon={Search} size={11} />
					{t("搜索知识库")}
				</span>
				<span className="kbp__spin">
					<Glyph icon={Loader} size={11} />
					{t("加工中")}
				</span>
			</div>

			<ul className="kbp__list">
				{ENTRIES.map((entry, index) => (
					<li className="kbp__row" key={entry.title} style={{ "--i": index } as React.CSSProperties}>
						<span className="kbp__tag">{t(entry.tag)}</span>
						<span>
							<span className="kbp__title">{t(entry.title)}</span>
							<span className="kbp__from">{t(entry.from)}</span>
						</span>
					</li>
				))}
			</ul>

			<p className="kbp__note">{t("这些条目已进入索引，下一次任务可以直接检索。")}</p>
		</div>
	);
}

/* ---------- 面板路由 ---------- */

const PANELS: Record<string, () => React.JSX.Element> = {
	执行: RunPanel,
	交付: PreviewPanel,
	沉淀: FilesPanel,
	知识: KnowledgePanel,
};

function JourneyPanel({ step }: { step: JourneyStep }) {
	const Body = PANELS[step.id] ?? NewSessionPanel;

	return (
		<AppShell step={step}>
			<Body />
		</AppShell>
	);
}

/* ---------- 章节 ---------- */

export function Journey() {
	const t = useTr();
	const [index, setIndex] = useState(0);
	// 初始值必须是静态的：服务端渲染与开启「减少动态效果」的浏览器得先拿到同一份 HTML
	const [auto, setAuto] = useState(true);
	const [paused, setPaused] = useState(false);
	const current = JOURNEY[index];

	useEffect(() => {
		if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) setAuto(false);
	}, []);

	// 自动演示：读的时候把鼠标挪到面板上就停住，点任意一步则彻底停下
	useEffect(() => {
		if (!auto || paused) return;
		const timer = window.setTimeout(() => {
			setIndex((value) => (value + 1) % JOURNEY.length);
		}, DWELL);
		return () => window.clearTimeout(timer);
	}, [auto, paused, index]);

	return (
		<section className="band" data-section="journey">
			<div className="journey-glow" aria-hidden="true" />
			<div className="wrap journey">
				<div className="journey__rail">
					<p className="eyebrow">{t("在 Astravia 中完成一个真实任务")}</p>
					<h2 className="display display--md journey__title">
						{t("看见工作如何在")}
						<br />
						{t("Astravia 中向前推进")}
					</h2>

					<ol className="journey__steps" role="tablist" aria-orientation="vertical" aria-label={t("任务步骤")}>
						{JOURNEY.map((step, at) => {
							const on = at === index;
							const state = on ? " is-active" : at < index ? " is-done" : "";
							return (
								<li className={`journey__item${state}`} key={step.id}>
									<span className="journey__dot" aria-hidden="true" />
									{at < JOURNEY.length - 1 ? <span className="journey__seg" aria-hidden="true" /> : null}
									<button
										className={on ? "step-card is-active" : "step-card"}
										type="button"
										role="tab"
										aria-selected={on}
										aria-controls="journey-panel"
										id={`journey-tab-${at}`}
										onClick={() => {
											setIndex(at);
											setAuto(false);
										}}
									>
										<span className="step-card__num">{t(step.num)}</span>
										<span className="step-card__title">{t(step.title)}</span>
										<span className="step-card__desc">{t(step.desc)}</span>
										<span className="step-card__chip">
											<em>{t(step.chipLabel)}</em>
											<span>
												<Glyph icon={Check} size={12} />
												{t(step.chipText)}
											</span>
										</span>
									</button>
								</li>
							);
						})}
					</ol>
				</div>

				<div
					className="journey__stage"
					onMouseEnter={() => setPaused(true)}
					onMouseLeave={() => setPaused(false)}
					onFocusCapture={() => setPaused(true)}
					onBlurCapture={() => setPaused(false)}
				>
					<div className="journey__stage-glow" aria-hidden="true" />

					<div className="journey__stagebar">
						<button
							className={auto ? "journey__auto is-on" : "journey__auto"}
							type="button"
							aria-pressed={auto}
							onClick={() => setAuto((value) => !value)}
						>
							<Glyph icon={auto ? Pause : Play} size={10} />
							<span>{auto ? t("自动演示中") : t("已暂停")}</span>
						</button>
					</div>

					<div
						className="stage-panel"
						key={current.id}
						id="journey-panel"
						role="tabpanel"
						aria-labelledby={`journey-tab-${index}`}
					>
						<JourneyPanel step={current} />
					</div>
				</div>
			</div>
		</section>
	);
}

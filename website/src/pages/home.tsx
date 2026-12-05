import type { CSSProperties, KeyboardEvent, RefObject } from "react";
import { useEffect, useRef, useState } from "react";
import { pauseHandlers, useAutoRotate } from "../app/auto-rotate";
import { Icon, Link, ExternalLink } from "../app/ui";
import { ArrowUp } from "lucide-react";
import {
	APPSHOT_FACT_ICONS,
	Glyph,
	HERO_META_ICONS,
	HUB_NODE_ICONS,
	KB_CHIP_ICONS,
	TOOL_STACK_ICONS,
	TRUST_ICONS,
} from "../app/icons";
import { useTr } from "../app/i18n";
import { SiteFooter } from "../app/layout";
import { AsciiNoise } from "../app/fx/AsciiNoise";
import { PixelSnow } from "../app/fx/PixelSnow";
import { Journey } from "./home-journey";

/* ---------- 数据 ---------- */

const PROVIDERS = [
	{ src: "/download/openai.webp", alt: "OpenAI" },
	{ src: "/download/ollama.webp", alt: "Ollama" },
	{ src: "/download/kimi.webp", alt: "Kimi" },
	{ src: "/download/grok.webp", alt: "Grok" },
	{ src: "/download/mistral.webp", alt: "Mistral" },
	{ src: "/download/doubao.webp", alt: "豆包" },
	{ src: "/download/minimax.webp", alt: "MiniMax" },
	{ src: "/download/zai.webp", alt: "Z.ai" },
];

const PROMISES = [
	{
		title: "数据安全",
		desc: "离线运行，或部署在你自己的基础设施中。",
		icon: (
			<>
				<rect x="4" y="10" width="16" height="11" rx="2.4" />
				<path d="M8 10V7a4 4 0 0 1 8 0v3" />
			</>
		),
	},
	{
		title: "模型自由",
		desc: "使用自己的密钥、模型与端点。",
		icon: (
			<>
				<path d="m12 2 9 5-9 5-9-5 9-5Z" />
				<path d="m3 12 9 5 9-5" />
				<path d="m3 17 9 5 9-5" />
			</>
		),
	},
	{
		title: "可扩展平台",
		desc: "插件、技能与 API，面向规模扩展。",
		icon: (
			<>
				<rect x="3" y="3" width="7" height="7" rx="1.6" />
				<rect x="14" y="3" width="7" height="7" rx="1.6" />
				<rect x="3" y="14" width="7" height="7" rx="1.6" />
				<rect x="14" y="14" width="7" height="7" rx="1.6" />
			</>
		),
	},
];

const PLUGINS = [
	{ src: "/plugins/astravia-ui-design.png", alt: "Astravia UI Design" },
	{ src: "/plugins/content-creation.png", alt: "内容创作" },
	{ src: "/plugins/browser.png", alt: "浏览器操作" },
	{ src: "/plugins/chart-renderer.png", alt: "图表渲染" },
	{ src: "/plugins/image-gen.png", alt: "图像生成" },
	{ src: "/plugins/office-viewer.png", alt: "Office 查看器" },
	{ src: "/plugins/media-viewer.png", alt: "媒体查看器" },
	{ src: "/plugins/svg-viewer.png", alt: "SVG Viewer" },
	{ src: "/plugins/git.png", alt: "Git" },
	{ src: "/plugins/plugin-workbench.png", alt: "制作插件" },
	{ src: "/plugins/astravia-actions.png", alt: "Astravia Actions" },
];

const SKILL_LINES = [
	"---",
	"name: market-analyst",
	"description: >",
	"  Analyze market trends and",
	"  summarize insights for the team.",
	"---",
	"",
	"# Market Analyst",
	"",
	"## When to use",
	"- Research competitors",
	"- Summarize pricing signals",
	"- Compare release notes",
	"",
	"## Steps",
	"1. Gather sources",
	"2. Extract key metrics",
	"3. Cluster themes",
	"4. Write a short brief",
	"5. Share with the team",
];

const KB_STEPS = [
	{ id: "put", label: "放入" },
	{ id: "tidy", label: "整理" },
	{ id: "find", label: "找到" },
	{ id: "answer", label: "回答" },
];

/** 六张文件卡：纸页、折角、类型条都是代码画的，不拉位图；倾斜角各不相同，摆得随意才有层次。
 *  lines 是正文每一行的宽度百分比——六张的折行位置各不相同，才像真的写了东西。 */
const DROP_TILES = [
	{ kind: "doc", ext: "DOC", name: "产品规范", tilt: "-6deg", lines: [100, 92, 97, 74, 88, 56] },
	{ kind: "note", ext: "TXT", name: "会议笔记", tilt: "4.5deg", lines: [86, 100, 94, 68, 90] },
	{ kind: "xls", ext: "XLS", name: "价格表", tilt: "-3.5deg", lines: [] },
	{ kind: "csv", ext: "CSV", name: "客户反馈导出", tilt: "7deg", lines: [] },
	{ kind: "pdf", ext: "PDF", name: "研究报告", tilt: "-5deg", lines: [100, 88, 96, 90, 52] },
	{ kind: "md", ext: "MD", name: "支持文档", tilt: "3deg", lines: [64, 100, 92, 100, 70] },
];

/* 回答上方展示的三步：真实会话里工具是一条条落的，这里只留名称与耗时 */
const TRACE = ["检索知识库", "读取文档", "汇总回答"];
const TRACE_TIME = ["0.4s", "0.3s", "1.1s"];

const FAQ = [
	{
		key: "what",
		q: "什么是星轨 Astravia？",
		hint: "产品与品牌形象",
		a: "一套开源、本地优先的 AI Agent 桌面应用：对话、编码、文档、数据库、批量任务、定时任务与设计画布都在同一个工作区里，模型与密钥由你自己配置。",
	},
	{
		key: "open",
		q: "星轨是开源的吗？",
		hint: "可查看、可自用、可参与",
		a: "是。Apache-2.0 许可，客户端与服务端的可开源部分都在 GitHub 上，可查看、可自托管、可二次开发。",
	},
	{
		key: "extend",
		q: "星轨能扩展哪些能力？",
		hint: "官方与社区，都能装、也能自己写",
		a: "插件与技能能给应用加面板、加工具，MCP 能接外部服务；三者都能自己写，也能从能力市场装。官方与社区并行，装不装由你决定。",
	},
	{
		key: "privacy",
		q: "我的数据安全吗？",
		hint: "开源可查，数据在本地",
		a: "会话、工作区、知识库与数据库连接默认都在本机 ~/.astravia，密钥存系统钥匙串；没有遥测、没有崩溃上报，出站请求只发生在你配置的服务商与插件上。",
	},
	{
		key: "plugin",
		q: "插件能做什么？",
		hint: "扩展应用本身，而不只是多一个工具",
		a: "扩展应用本身，而不只是多一个工具：新增侧栏面板、活动区标签页与命令，接入数据库、外部 API 或内部系统，并把结果留在同一份工作区记录里。",
	},
];

/** 收尾拼贴：同一只毛毛虫的几种日常。 */
const COLLAGE = [
	{ src: "/mascot/laptop.webp", slot: "a" },
	{ src: "/mascot/headphones.webp", slot: "b" },
	{ src: "/mascot/tea.webp", slot: "c" },
	{ src: "/mascot/dumbbell.webp", slot: "d" },
	{ src: "/mascot/sleep.webp", slot: "e" },
];

/* ---------- 首屏 ---------- */

function Hero() {
	const t = useTr();
	return (
		<section className="hero stage">
			{/* 参考站叠法：位图插图（背景图，深浅各一张）→ 像素飘雪 → 内容 → 角色 */}
			<div className="scene" aria-hidden="true" />
			<PixelSnow />
			<div className="wrap hero__inner stage__content">
				<div className="hero__copy">
					<h1 className="hero__title">
						<span className="hero__line">
							{t("硬核")}{" "}
							<span className="hero__sel">
								{t("Harness")}
								<span className="hero__sel-box" aria-hidden="true" />
								<span className="hero__sel-handle hero__sel-handle--tl" aria-hidden="true" />
								<span className="hero__sel-handle hero__sel-handle--tr" aria-hidden="true" />
								<span className="hero__sel-handle hero__sel-handle--bl" aria-hidden="true" />
								<span className="hero__sel-handle hero__sel-handle--br" aria-hidden="true" />
							</span>{" "}
							{t("平台，")}
						</span>
						<span className="hero__line">{t("顺手到不想关。")}</span>
					</h1>
					<p className="hero__sub">
						{t("开源，跑在你自己的电脑上。指给它一个文件夹，说你想要什么，然后去泡杯咖啡。")}
					</p>
					<div className="hero__actions">
						<Link to="/download" className="btn btn--solid btn--lg">
							<Icon.Download />
							<span>{t("下载客户端")}</span>
						</Link>
						<ExternalLink href="https://github.com/maomaochong-ai/open-astravia" className="link-arrow">
							{t("在 GitHub 上探索")}
							<span>
								<Icon.GitHub size={14} />
							</span>
						</ExternalLink>
					</div>
					{/* 卖点行与图标条是 Astravia 自己的内容（参考站首屏只有标题 + 副标题 + 两个按钮），
					    贴着「下载客户端」下方这一条，落在插图的地平线过渡带上 */}
					<ul className="hero__meta">
						{["开源", "隐私优先", "私有化部署", "跨平台"].map((label) => (
							<li key={label}>
								<Glyph icon={HERO_META_ICONS[label]} size={13} />
								{t(label)}
							</li>
						))}
					</ul>
					<div className="hero__providers">
						<div className="hero__marquee" role="group" aria-label={t("支持的模型服务商")}>
							<div className="hero__marquee-track">
								<ul className="provider-strip">
									{PROVIDERS.map((p) => (
										<li key={p.alt}>
											<img src={p.src} width="26" height="26" alt={p.alt} loading="lazy" />
										</li>
									))}
								</ul>
								<ul className="provider-strip" aria-hidden="true">
									{PROVIDERS.map((p) => (
										<li key={`${p.alt}-dup`}>
											<img src={p.src} width="26" height="26" alt="" loading="lazy" />
										</li>
									))}
								</ul>
							</div>
						</div>
					</div>
				</div>
			</div>

			<figure className="hero__mascot">
				<div className="hero__mascot-spot" aria-hidden="true" />
				<img
					src="/mascot/hero.webp"
					width="560"
					height="560"
					alt={t("Astravia 的伙伴毛毛虫：红色绒毛、米白围领、奶油色球鞋，双手交叠站在你面前")}
					decoding="async"
				/>
			</figure>
		</section>
	);
}

/* ---------- 隐私承诺 ---------- */

function Privacy() {
	const t = useTr();
	// 信号区：整段包成橙色 + ASCII 噪点，做法同参考站「跑一下午」那一段
	// （整块 signal 底 + 字符噪点 + 上下遮罩淡出）。文字在橙底上改成近黑。
	return (
		<section className="signal-band">
			<AsciiNoise className="signal-band__noise" fill={0.4} opacity={0.42} />
			<div className="band band--tight signal-band__inner">
				<div className="wrap privacy">
					<div className="privacy__intro reveal">
						<p className="eyebrow">{t("为掌控而设计")}</p>
						<h2 className="display display--md">
							{t("你的数据。")}
							<br />
							{t("你的隐私。")}
						</h2>
						<p className="lede">{t("Astravia 跑在你指定的环境。连接自己的模型、工具与数据——始终由你掌控。")}</p>
					</div>
					<ul className="promises">
						{PROMISES.map((item, index) => (
							<li className="promise reveal" key={t(item.title)} style={{ "--i": index } as CSSProperties}>
								<span className="promise__ico" aria-hidden="true">
									<svg
										width="18"
										height="18"
										viewBox="0 0 24 24"
										fill="none"
										stroke="currentColor"
										strokeWidth="1.5"
										strokeLinecap="round"
										strokeLinejoin="round"
									>
										{item.icon}
									</svg>
								</span>
								<h3 className="promise__title">{t(item.title)}</h3>
								<p className="promise__desc">{t(item.desc)}</p>
							</li>
						))}
					</ul>
				</div>
			</div>
		</section>
	);
}

/* ---------- 技能与插件生态 ---------- */

const SKILL_NODES = [
	["research", "研究", "网页检索、分析与摘要"],
	["data", "数据智能", "查询、可视化与洞察提取"],
	["auto", "自动化", "工作流、调度与动作执行"],
];

const PLUGIN_NODES = [
	["official", "官方插件", "由 Astravia 构建并维护"],
	["community", "社区插件", "来自社区的开源扩展"],
	["custom", "自定义插件", "用 SDK 构建你自己的扩展"],
];

type HubView = { w: number; h: number; paths: string[] };

/** 六条连线的兜底：左三接技能、右三接插件，顺序与左右节点一一对应。
 *  只在拿到实测几何之前用——挂载后会由 `measureHub` 按真实盒模型重算。 */
const HUB_LINKS = [
	"M214 118C340 118 372 210 380 262",
	"M214 268C310 268 350 268 380 268",
	"M214 418C340 418 372 326 380 274",
	"M546 118C420 118 388 210 380 262",
	"M546 268C450 268 410 268 380 268",
	"M546 418C420 418 388 326 380 274",
];

const HUB_FALLBACK: HubView = { w: 760, h: 560, paths: HUB_LINKS };


const round1 = (value: number) => Math.round(value * 10) / 10;

/** 用真实盒模型算六条三次贝塞尔：从节点靠中心的那条边出发，水平切进中心圆环。
 *  写死坐标对不上卡片边缘——`preserveAspectRatio="none"` 会把 760×560 的
 *  viewBox 非等比拉伸到实际宽度，横向偏移随视口变化，任何常数都会错开。 */
function measureHub(host: HTMLElement): HubView | null {
	const ring = host.querySelector<HTMLElement>(".hub-core__ring");
	const nodes = [...host.querySelectorAll<HTMLElement>(".hub-node")];
	if (!ring || nodes.length !== HUB_LINKS.length) return null;
	const box = host.getBoundingClientRect();
	if (box.width < 2 || box.height < 2) return null;
	const core = ring.getBoundingClientRect();
	const cx = core.left - box.left + core.width / 2;
	const cy = core.top - box.top + core.height / 2;
	const radius = Math.min(core.width, core.height) / 2;
	const paths = nodes.map((node) => {
		const rect = node.getBoundingClientRect();
		const right = rect.left - box.left + rect.width;
		const fromLeft = right <= cx;
		const x0 = fromLeft ? right : rect.left - box.left;
		const y0 = rect.top - box.top + rect.height / 2;
		const x1 = cx + (fromLeft ? -radius : radius);
		const y1 = cy;
		const bend = (x1 - x0) * 0.52;
		return `M${round1(x0)} ${round1(y0)}C${round1(x0 + bend)} ${round1(y0)} ${round1(x1 - bend)} ${round1(y1)} ${round1(x1)} ${round1(y1)}`;
	});
	return { w: round1(box.width), h: round1(box.height), paths };
}

/** 几何跟着容器走：字体回流、窗口缩放、侧边栏收放都会让节点换位置。 */
function useHubView(hostRef: RefObject<HTMLDivElement | null>): HubView {
	const [view, setView] = useState<HubView>(HUB_FALLBACK);
	useEffect(() => {
		const host = hostRef.current;
		if (!host) return;
		const sync = () => {
			const next = measureHub(host);
			if (next) setView(next);
		};
		sync();
		if (typeof ResizeObserver === "undefined") return;
		const observer = new ResizeObserver(sync);
		observer.observe(host);
		for (const el of host.querySelectorAll(".hub-node, .hub-core__ring")) observer.observe(el);
		return () => observer.disconnect();
	}, [hostRef]);
	return view;
}

export function Ecosystem() {
	const t = useTr();
	// 六个节点轮流亮起：连线跟着通电，静态的「接线图」才看得出「可扩展」在发生
	const hub = useAutoRotate(HUB_LINKS.length, 2400);
	const live = hub.index;
	const hubRef = useRef<HTMLDivElement>(null);
	const view = useHubView(hubRef);

	return (
		<section className="band" data-section="ecosystem">
			<div className="wrap">
				<div className="eco">
					<div className="eco__intro reveal">
						<p className="eyebrow">{t("技能与插件生态")}</p>
						<h2 className="display display--md eco__title">
							{t("天生可扩展。")}
							<br />
							{t("边界由你定义。")}
						</h2>
						<p className="lede">{t("Astravia 与你一起成长。构建自定义技能，用插件扩展能力，并连接你依赖的工具。")}</p>
					</div>

					<div className="eco__hub reveal" ref={hubRef} aria-hidden="true" {...pauseHandlers(hub)}>
						<svg
							className="orbit__links"
							viewBox={`0 0 ${view.w} ${view.h}`}
							preserveAspectRatio="none"
						>
							{view.paths.map((d, index) => (
								<g className={index === live ? "orbit__link is-live" : "orbit__link"} key={index}>
									<path className="orbit__wire" d={d} pathLength={100} />
									<path className="orbit__spark" d={d} pathLength={100} />
								</g>
							))}
						</svg>

						<ul className="hub-col hub-col--left">
							{SKILL_NODES.map(([kind, name, desc], index) => (
								<li
									className={index === live ? `hub-node hub-node--${kind} is-live` : `hub-node hub-node--${kind}`}
									key={name}
								>
									<span className="hub-node__ico">
										<Glyph icon={HUB_NODE_ICONS[kind]} size={14} />
									</span>
									<span className="hub-node__text">
										<span className="hub-node__name">{t(name)}</span>
										<span className="hub-node__desc">{t(desc)}</span>
									</span>
								</li>
							))}
						</ul>

						<div className="hub-core">
							<span className="hub-core__ring">
								<img src="/mascot/icon.webp" width="132" height="132" alt="" />
							</span>
							<span className="hub-core__note">{t("安全 · 私有 · 属于你")}</span>
						</div>

						<ul className="hub-col hub-col--right">
							{PLUGIN_NODES.map(([kind, name, desc], index) => (
								<li
									className={
										index + SKILL_NODES.length === live
											? `hub-node hub-node--${kind} is-live`
											: `hub-node hub-node--${kind}`
									}
									key={name}
								>
									<span className="hub-node__ico">
										<Glyph icon={HUB_NODE_ICONS[kind]} size={14} />
									</span>
									<span className="hub-node__text">
										<span className="hub-node__name">{t(name)}</span>
										<span className="hub-node__desc">{t(desc)}</span>
									</span>
								</li>
							))}
						</ul>
					</div>
				</div>

				<div className="eco-tools reveal">
					<p className="eco-tools__label">{t("连接工具")}</p>
					<ul className="eco-tools__list">
						{PLUGINS.map((plugin) => (
							<li key={plugin.alt}>
								<img src={plugin.src} width="22" height="22" alt={plugin.alt} loading="lazy" />
							</li>
						))}
					</ul>
				</div>

				<div className="eco-rail reveal">
					<article className="rail-panel">
						<div className="rail-panel__head">
							<span className="rail-panel__ico" aria-hidden="true">
								<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
									<rect x="3" y="3" width="18" height="18" rx="4" />
									<path d="M8 12h8" />
									<path d="M12 8v8" />
								</svg>
							</span>
							<span className="rail-panel__num">01</span>
						</div>
						<h3 className="rail-panel__title">{t("构建技能")}</h3>
						<p className="rail-panel__desc">{t("按业务领域打造定制能力。")}</p>
						<div className="rail-scene">
							<div className="rail-scene__bar">
								<span className="window__dots">
									<i />
									<i />
									<i />
								</span>
								<span className="rail-scene__file">SKILL.md</span>
								<span className="rail-scene__chip">{t("已加载")}</span>
							</div>
							<ol className="code-lines">
								{SKILL_LINES.slice(0, 4).map((line, index) => (
									<li key={line} style={{ "--i": index } as CSSProperties}>
										{line}
									</li>
								))}
							</ol>
						</div>
					</article>

					<article className="rail-panel">
						<div className="rail-panel__head">
							<span className="rail-panel__ico" aria-hidden="true">
								<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
									<rect x="3" y="3" width="7.5" height="7.5" rx="2" />
									<rect x="13.5" y="3" width="7.5" height="7.5" rx="2" />
									<rect x="3" y="13.5" width="7.5" height="7.5" rx="2" />
									<rect x="13.5" y="13.5" width="7.5" height="7.5" rx="2" />
								</svg>
							</span>
							<span className="rail-panel__num">02</span>
						</div>
						<h3 className="rail-panel__title">{t("用插件扩展")}</h3>
						<p className="rail-panel__desc">{t("即刻安装生态中的开源插件。")}</p>
						<div className="rail-scene">
							<ul className="rail-install" aria-hidden="true">
								{["Git", "浏览器", "图表"].map((label, index) => (
									<li key={label} style={{ "--i": index } as CSSProperties}>
										<span className="rail-install__ico">
											<Glyph icon={TOOL_STACK_ICONS[label]} size={11} />
										</span>
										<span className="rail-install__name">{t(label)}</span>
										<span className="rail-install__btn">
											<span className="rail-install__fill" />
											<span className="rail-install__label">{t("安装")}</span>
											<span className="rail-install__done">{t("已安装")}</span>
										</span>
									</li>
								))}
							</ul>
						</div>
					</article>

					<article className="rail-panel">
						<div className="rail-panel__head">
							<span className="rail-panel__ico" aria-hidden="true">
								<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
									<circle cx="12" cy="12" r="9" />
									<path d="M3 12h18" />
									<path d="M12 3a15 15 0 0 1 0 18a15 15 0 0 1 0-18" />
								</svg>
							</span>
							<span className="rail-panel__num">03</span>
						</div>
						<h3 className="rail-panel__title">{t("连接工具")}</h3>
						<p className="rail-panel__desc">{t("把数据、应用与服务汇入同一工作区。")}</p>
						<div className="rail-scene">
							{/* 走线用 DOM 画：主干 flex:1 撑满，母线居中，三根短柱与胶囊共用三列网格，
							    横坐标由网格保证；SVG 非等比拉伸时支路会整根消失。 */}
							<div className="rail-graph" aria-hidden="true">
								<span className="rail-graph__hub">
									<img src="/mascot/icon.webp" width="22" height="22" alt="" />
								</span>
								<span className="rail-graph__trunk">
									<span className="rail-graph__spark" />
								</span>
								<span className="rail-graph__bus" />
								<span className="rail-graph__drops">
									{[0, 1, 2].map((index) => (
										<span className="rail-graph__drop" key={index}>
											<span
												className="rail-graph__spark"
												style={{ "--i": index + 1 } as CSSProperties}
											/>
										</span>
									))}
								</span>
								<ul className="rail-graph__chips">
									{["MCP", "数据库", "内部系统"].map((label) => (
										<li key={label}>
											<Glyph icon={TOOL_STACK_ICONS[label]} size={10} />
											{t(label)}
										</li>
									))}
								</ul>
							</div>
						</div>
					</article>
				</div>

				<ul className="trust-strip reveal">
					{["默认隐私，数据与扩展由你掌控。", "开放标准，设计灵活。", "为规模而建。"].map((text, index) => (
						<li key={text}>
							<Glyph icon={TRUST_ICONS[index]} size={14} />
							{t(text)}
						</li>
					))}
				</ul>
			</div>
		</section>
	);
}

/* ---------- 知识库 ---------- */

function KnowledgePanel({ id }: { id: string }) {
	const t = useTr();
	if (id === "put") {
		return (
			<>
				<div className="kb-panel__head">
					<span className="kb-panel__num">01</span>
					<span className="kb-panel__title">{t("放入")}</span>
					<p className="kb-panel__desc">{t("PDF、笔记、表格、导出文件都可以原样加入，不必先整理好文件夹。")}</p>
				</div>
				<div className="drop-zone">
					<p className="drop-zone__label">{t("你的文件")}</p>
					<div className="drop-grid">
						{DROP_TILES.map(({ kind, ext, name, tilt, lines }) => (
							<span
								className={`drop-tile drop-tile--${kind}`}
								key={kind}
								style={{ "--tilt": tilt } as CSSProperties}
							>
								<span className="drop-tile__sheet" aria-hidden="true">
									<span className="drop-tile__ext">{ext}</span>
									{kind === "xls" || kind === "csv" ? (
										<span className="drop-tile__table">
											{Array.from({ length: 5 }, (_, row) => (
												<span className="drop-tile__tr" key={row}>
													{Array.from({ length: 3 }, (__, col) => (
														<span className="drop-tile__td" key={col} />
													))}
												</span>
											))}
										</span>
									) : (
										<span className="drop-tile__text">
											<span className="drop-tile__heading" />
											{lines.map((width, i) => (
												<span className="drop-tile__line" key={i} style={{ width: `${width}%` }} />
											))}
										</span>
									)}
								</span>
								<span className="drop-tile__name">{t(name)}</span>
							</span>
						))}
					</div>
					<p className="drop-zone__hint">{t("… 你平时收集的都可以")}</p>
				</div>
			</>
		);
	}

	if (id === "tidy") {
		return (
			<>
				<div className="kb-panel__head">
					<span className="kb-panel__num">02</span>
					<span className="kb-panel__title">{t("整理")}</span>
					<p className="kb-panel__desc">{t("Astravia 读懂每一份材料，写成一篇篇好读的笔记——有标题、有主题，以后随时能打开。")}</p>
				</div>
				<div className="note-list">
					{[
						["数据留存策略", "制度"],
						["架构总览", "架构"],
						["安全常见问题", "安全"],
						["发布流程与检查项", "流程"],
					].map(([title, tag], index) => (
						<div className="note-row" key={title} style={{ "--i": index } as CSSProperties}>
							<span className="note-row__title">{t(title)}</span>
							<span className="note-row__tag">{tag}</span>
						</div>
					))}
				</div>
			</>
		);
	}

	if (id === "find") {
		return (
			<>
				<div className="kb-panel__head">
					<span className="kb-panel__num">03</span>
					<span className="kb-panel__title">{t("找到")}</span>
					<p className="kb-panel__desc">{t("按标签、按索引，或顺着相关笔记进入——该看的上下文就在手边。")}</p>
				</div>
				<div className="search-mock">
					<span className="search-mock__input">{t("查找留存与安全相关的笔记")}</span>
					<div className="search-mock__meta">
						<span>{t("标签 · 数据留存策略")}</span>
						<span>{t("索引 · 架构总览")}</span>
						<span>{t("相关 · 安全常见问题")}</span>
					</div>
				</div>
			</>
		);
	}

	return (
		<>
			<div className="kb-panel__head">
				<span className="kb-panel__num">04</span>
				<span className="kb-panel__title">{t("回答")}</span>
				<p className="kb-panel__desc">{t("智能体基于整理好的笔记作答——并附上你能打开核对的来源。")}</p>
			</div>
			<div className="answer-mock">
				<div className="answer-mock__who">
					<img src="/mascot/icon.webp" width="18" height="18" alt="" />
					<span>Astravia</span>
				</div>
				<p className="answer-mock__text">
					{t("根据你的知识库：数据默认保留 30 天，生产日志有更严格的规则。访问遵循安全常见问题中的约定——不会超出你设定的策略边界。")}
				</p>
				<div className="answer-mock__sources">
					<span className="answer-mock__label">{t("参考来源")}</span>
					<span>{t("数据留存策略")}</span>
					<span>{t("架构总览")}</span>
					<span>{t("安全常见问题")}</span>
				</div>
			</div>
		</>
	);
}

const KB_FILES = [
	["PDF", "产品简版.pdf", "PDF · 3.2 MB"],
	["DOC", "工程笔记", "Word · 12 页"],
	["CSV", "客户反馈.csv", "CSV · 8.4 MB"],
	["MD", "支持文档", "Markdown · 自建"],
	["PDF", "研究报告.pdf", "PDF · 11 MB"],
];

export function Knowledge() {
	const t = useTr();
	// 四个步骤自己往下走：静态截图看不出「放进去→自己整理好」是一条链
	const tabs = useAutoRotate(KB_STEPS.length, 5200);
	const current = KB_STEPS[tabs.index] ?? KB_STEPS[0];


	return (
		<section className="band" data-section="knowledge">
			<div className="wrap">
				<div className="kb__head">
					<div className="reveal">
						<p className="eyebrow">{t("Astravia 知识库")}</p>
						<h2 className="display display--md kb__title">
							{t("你已有的资料，")}
							<br />
							{t("变成可长期")}
							<br />
							{t("使用的知识。")}
						</h2>
						<p className="lede">
							{t("把文档原样放进来即可。Astravia 会整理成条理清楚、互相关联的知识库，智能体真正用得上——你加得越多，它越得力。")}
						</p>
						<ul className="kb__chips">
							{["资料在你这边", "来源可追溯", "越用越厚"].map((label) => (
								<li key={label}>
									<Glyph icon={KB_CHIP_ICONS[label]} size={12} />
								{t(label)}
								</li>
							))}
						</ul>
					</div>
					<div className="kb__aside reveal">
						<div className="kb-card" aria-hidden="true">
							<p className="kb-card__label">{t("你手头的文件")}</p>
							<ul className="kb-card__list">
								{KB_FILES.map(([kind, name, meta]) => (
									<li className="kb-card__row" key={name}>
										<span className={`kb-card__ico kb-card__ico--${kind.toLowerCase()}`}>{kind}</span>
										<span className="kb-card__text">
											<span className="kb-card__name">{t(name)}</span>
											<span className="kb-card__meta">{t(meta)}</span>
										</span>
									</li>
								))}
							</ul>
						</div>
						<figure className="kb__mascot">
							<img src="/mascot/laptop.webp" width="560" height="560" alt="" loading="lazy" decoding="async" />
						</figure>
					</div>
				</div>

				<div className="kb__body">
					<div className="kb-tabs" role="tablist" aria-label={t("知识库流程")} {...pauseHandlers(tabs)}>
						{KB_STEPS.map((step, index) => (
							<button
								key={step.id}
								id={`kb-tab-${step.id}`}
								className={index === tabs.index ? "kb-tab is-active" : "kb-tab"}
								type="button"
								role="tab"
								aria-selected={index === tabs.index}
								aria-controls="kb-panel"
								onClick={() => tabs.setIndex(index)}
							>
								<span className="kb-tab__num">{`0${index + 1}`}</span>
								<span className="kb-tab__label">{t(step.label)}</span>
								{index === tabs.index && tabs.playing ? (
									<span
										className="kb-tab__bar"
										key={`${step.id}-${tabs.index}`}
										aria-hidden="true"
										style={{ animationDuration: `${tabs.dwell}ms` }}
									/>
								) : null}
							</button>
						))}
					</div>

					<div
						className="kb-panels"
						id="kb-panel"
						role="tabpanel"
						aria-labelledby={`kb-tab-${current.id}`}
					>
						<div className="kb-panel is-active" key={current.id}>
							<KnowledgePanel id={current.id} />
						</div>
					</div>
				</div>

				<p className="kb__note reveal">
					{t("知识始终在你这边")}
					<span aria-hidden="true">·</span>
					{t("永不用于训练模型")}
					<span aria-hidden="true">·</span>
					{t("整理过程你随时能看见")}
				</p>
			</div>
		</section>
	);
}

/* ---------- FAQ ---------- */

export function Faq() {
	const t = useTr();
	// 左侧问题自己轮：当作「有人在陆续提问」，右侧回答跟着换
	const qa = useAutoRotate(FAQ.length, 5600);
	const current = FAQ[qa.index] ?? FAQ[0];

	// 名单是 listbox：方向键在选项间走，焦点跟着走，自动轮播此时暂停
	const onListKey = (event: KeyboardEvent<HTMLDivElement>) => {
		const keys = ["ArrowDown", "ArrowUp", "Home", "End"];
		if (!keys.includes(event.key)) return;
		event.preventDefault();
		const next =
			event.key === "Home"
				? 0
				: event.key === "End"
					? FAQ.length - 1
					: (qa.index + (event.key === "ArrowDown" ? 1 : FAQ.length - 1)) % FAQ.length;
		qa.setIndex(next);
		event.currentTarget.querySelectorAll<HTMLButtonElement>("button")[next]?.focus();
	};

	return (
		<section className="band" data-section="faq">
			<div className="wrap">
				<header className="section-head section-head--center reveal">
					<p className="eyebrow">{t("问问 Astravia")}</p>
					<h2 className="display display--md">{t("开始使用前，人们最关心什么？")}</h2>
					<p className="lede">{t("关于开源、隐私、能力与插件的真实问题，用产品本身来回答。")}</p>
				</header>

				<div className="faq-layout">
					<div
						className="faq-list"
						id="faqList"
						role="listbox"
						aria-label={t("产品常见问题")}
						onKeyDown={onListKey}
						{...pauseHandlers(qa)}
					>
						{FAQ.map((item, index) => (
							<button
								key={item.key}
								id={`faq-${item.key}`}
								className={index === qa.index ? "faq-q is-active" : "faq-q"}
								type="button"
								role="option"
								aria-selected={index === qa.index}
								onClick={() => qa.setIndex(index)}
							>
								<span className="faq-q__ask">
									<span className="faq-q__num">{`0${index + 1}`}</span>
									<span className="faq-q__text">{t(item.q)}</span>
								</span>
								<em>{t(item.hint)}</em>
								{index === qa.index && qa.playing ? (
									<span
										className="faq-q__bar"
										key={`${item.key}-${qa.index}`}
										aria-hidden="true"
										style={{ animationDuration: `${qa.dwell}ms` }}
									/>
								) : null}
							</button>
						))}
					</div>

					<div className="chat" aria-live="polite">
						<div className="chat__bar">
							<span className="window__dots">
								<i />
								<i />
								<i />
							</span>
							<span className="chat__title">{t("认识 Astravia")}</span>
							<em className="chat__sub">{t("Astravia · 问答会话")}</em>
						</div>
						{/* key 换成问题就重挂一次，CSS 才能把「提问 → 思考 → 回答」重放一遍 */}
						<div className="chat__body" key={current.key}>
							<p className="chat__q">{t(current.q)}</p>
							<div className="chat__typing" aria-hidden="true">
								<i />
								<i />
								<i />
							</div>
							<div className="chat__answer">
								<div className="chat__who">
									<img src="/mascot/icon.webp" width="20" height="20" alt="" />
									<span>ASTRAVIA</span>
								</div>
								<ol className="chat__trace" aria-hidden="true">
									{TRACE.map((name, index) => (
										<li key={name} style={{ "--i": index } as CSSProperties}>
											<span className="chat__trace-dot" />
											<span>{t(name)}</span>
											<span className="chat__trace-time">{TRACE_TIME[index]}</span>
										</li>
									))}
								</ol>
								<p className="chat__text">{t(current.a)}</p>
								<div className="chat__srcs" aria-hidden="true">
									<span className="chat__srcs-label">{t("依据")}</span>
									<span>{t(current.hint)}</span>
								</div>
							</div>
						</div>
						<div className="chat__input">
							<span>{t("问 Astravia…")}</span>
							<span className="chat__send" aria-hidden="true">
								<Glyph icon={ArrowUp} size={12} />
							</span>
						</div>
					</div>
				</div>
			</div>
		</section>
	);
}

/* ---------- 收尾 ---------- */

function Closing() {
	const t = useTr();
	return (
		<section className="close-band close-band--art stage" data-section="closing">
			<div className="scene scene--fade-top" aria-hidden="true" />
			<div className="wrap close-band__inner close-band__inner--split stage__content">
				<div className="close-copy reveal">
					<h2 className="display display--md">{t("你好，我叫毛毛虫。")}</h2>
					<p className="lede">
						{t("我是住在你电脑里的 AI 伙伴。在你自己的机器上开始——把想法、资料与目标，一步步变成真正可交付的结果。")}
					</p>
					<div className="close-actions">
						<Link to="/download" className="btn btn--solid btn--lg">
							<Icon.Download />
							<span>{t("下载客户端")}</span>
						</Link>
						<ExternalLink href="https://github.com/maomaochong-ai/open-astravia" className="link-arrow">
							{t("在 GitHub 上探索")}
							<span>
								<Icon.GitHub size={14} />
							</span>
						</ExternalLink>
					</div>
				</div>

				<ul className="collage" aria-hidden="true">
					{COLLAGE.map((frame) => (
						<li className={`collage__frame collage__frame--${frame.slot}`} key={frame.slot}>
							<img src={frame.src} width="520" height="520" alt="" decoding="async" />
						</li>
					))}
				</ul>
			</div>

			<SiteFooter />
		</section>
	);
}

/* ---------- 应用截图（一等公民） ----------
   真实界面在首屏之后立刻出场：深浅主题共用同一张。 */
function AppShot() {
	const t = useTr();
	// 深浅主题共用一张截图
	const shot = "/app/app-dark.webp";

	return (
		<section className="appshot" data-section="app">
			<div className="appshot__glow" aria-hidden="true" />
			<div className="wrap">
				<header className="appshot__head reveal">
					<p className="eyebrow">{t("真实界面")}</p>
					<h2 className="display display--md">{t("左边是会话，右边是你正在做的事")}</h2>
					<p className="lede">
						{t("不是渲染图：下载客户端看到的就是这个样子。会话、任务、文件与工具面板在同一个窗口里，深浅两套主题都自带。")}
					</p>
				</header>

				<figure className="appshot__frame reveal">
					<img
						className="appshot__img"
						src={shot}
						width="2400"
						height="1502"
						alt={t("Astravia 桌面应用真实界面：左侧会话与项目导航，右侧工作区与工具面板")}
						decoding="async"
					/>
				</figure>

				<ul className="appshot__facts reveal">
					{["同一个窗口：会话 / 文件 / 任务 / 面板", "深浅主题随系统切换", "全部在本机运行"].map((label) => (
						<li key={label}>
							<Glyph icon={APPSHOT_FACT_ICONS[label]} size={13} />
							{t(label)}
						</li>
					))}
				</ul>
			</div>
		</section>
	);
}

export function HomePage() {
	return (
		<>
			<Hero />
			<AppShot />
			<Privacy />
			<Journey />
			<Ecosystem />
			<Knowledge />
			<Faq />
			<Closing />
		</>
	);
}

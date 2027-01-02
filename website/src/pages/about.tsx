import { Icon, Link, ExternalLink } from "../app/ui";
import { type LocalizedText, useLang } from "../app/lang";

/** 关于页：参考站的排版是「标题段 + 四个编号长文段 + 收尾 CTA」，全文字，不放插图。 */
type Section = {
	num: string;
	title: LocalizedText;
	paras: LocalizedText[];
	quote?: LocalizedText;
};

const SECTIONS: Section[] = [
	{
		num: "01",
		title: { zh: "Astravia 从哪里开始", en: "Where Astravia started" },
		paras: [
			{
				zh: "Astravia 的第一个可用版本诞生于 2026 年初，起点是一线团队的真实需求：在企业私有化环境里，模型和算力都在本地，任务却复杂、连续、难以标准化。",
				en: "The first usable version of Astravia shipped in early 2026, starting from a real need inside product teams: models and compute already lived on-premise, but the work itself was complex, continuous and hard to standardise.",
			},
			{
				zh: "只靠一次问答或一段脚本解决不了这类问题。团队把注意力放在 Agent Loop 上——工具调用、上下文管理、长任务持续运行、过程可观测、失败可回滚，这些才是让智能体真正干完活的部件。",
				en: "A single prompt or a one-off script could not carry that. So we focused on the agent loop itself — tool calls, context management, long-running tasks, observable progress, reversible failures. Those are the parts that let an agent actually finish the work.",
			},
			{
				zh: "这些能力后来被整理成一套桌面工作台，也就是你现在看到的 Astravia。",
				en: "Those pieces were later assembled into a desktop workbench: the Astravia you see today.",
			},
		],
		quote: {
			zh: "智能体的价值不在于展示它能回答什么，而在于真正完成工作中的复杂问题，并稳定地交付结果。",
			en: "An agent is worth what it finishes, not what it can talk about.",
		},
	},
	{
		num: "02",
		title: { zh: "Astravia 是什么", en: "What Astravia is" },
		paras: [
			{
				zh: "Astravia 是一个为真实工作而生的开源 AI Agent。它面向工作与编程场景，帮助个人与企业构建可定制、可扩展、可掌控的智能体。",
				en: "Astravia is an open-source AI agent built for real work. It targets everyday tasks and programming, and helps individuals and companies build agents they can customise, extend and control.",
			},
			{
				zh: "处理文档、分析数据、写代码、搭工作流，或者连接企业内部的模型、工具与知识——这些事都发生在同一个窗口里，会话、文件与产出留在同一份工作区记录中。",
				en: "Working through documents, analysing data, writing code, building workflows, or connecting internal models, tools and knowledge — all of it happens in one window, with sessions, files and outputs kept in a single workspace record.",
			},
			{
				zh: "它可以跑在你指定的环境：连接自己的模型与端点，也可以离线运行。数据默认留在本机，没有遥测，也没有账号体系。",
				en: "It runs where you point it: your own models and endpoints, or fully offline. Data stays on your machine by default — no telemetry, no account system.",
			},
		],
		quote: { zh: "你的数据，属于你。你的隐私，由你掌控。", en: "Your data belongs to you. Your privacy stays in your hands." },
	},
	{
		num: "03",
		title: { zh: "为什么选择开源", en: "Why open source" },
		paras: [
			{
				zh: "我们选择开源，因为 AI 的工作方式不该由少数人单独定义。",
				en: "We chose open source because the way AI does work should not be defined by a handful of vendors.",
			},
			{
				zh: "Astravia 希望成为一个由开发者、创作者与真实用户共同建设的平台：贡献代码、编写技能、接入新的模型与工具、改进产品体验，或者只是把你在真实场景里的用法讲出来。",
				en: "Astravia is meant to be built together by developers, makers and everyday users: contribute code, write skills, wire up new models and tools, improve the experience — or simply tell us how you use it in a real setting.",
			},
			{
				zh: "真正有生命力的 AI 产品应当是开放的、可扩展的，并且能随着社区与真实需求持续成长。Apache-2.0 许可是这个承诺的一部分。",
				en: "AI products that last are open, extensible, and grow with their community and with real needs. The Apache-2.0 licence is part of that promise.",
			},
		],
	},
	{
		num: "04",
		title: { zh: "我们要去的地方", en: "Where we are going" },
		paras: [
			{
				zh: "AI 正在改变每个人和每家企业的工作方式，但通用助手离「懂你的工作」还有距离。",
				en: "AI is changing how people and companies work, but general-purpose assistants are still far from understanding your specific work.",
			},
			{
				zh: "Astravia 想缩短这段距离：让每个用户、每家企业都能更快拥有贴合自身需求的 Agent——它理解你的工作方式，连接你的数据与工具，并始终运行在你可以掌控的边界之内。",
				en: "Astravia closes that gap: every user and every company should get an agent that fits their own work sooner — one that understands how you operate, connects your data and tools, and stays inside boundaries you control.",
			},
			{
				zh: "千人千个 Agent。这条路我们想和用户、开发者与企业一起走完。",
				en: "A thousand people, a thousand agents. We want to walk that road with users, developers and companies together.",
			},
		],
	},
];

export function AboutPage() {
	const { lang } = useLang();
	const zh = lang === "zh";
	const t = (text: LocalizedText) => (zh ? text.zh : text.en);

	return (
		<>
			<section className="about-hero">
				<div className="hero__grid" aria-hidden="true" />
				<div className="page-hero__glow" aria-hidden="true" />
				<div className="wrap about-hero__inner">
					<p className="eyebrow reveal">{zh ? "关于 Astravia" : "About Astravia"}</p>
					<h1 className="display about-hero__title reveal">{zh ? "大家好，我叫毛毛虫。" : "Hi, I'm the caterpillar."}</h1>
					<p className="about-hero__sub reveal">
						{zh
							? "我是住在你电脑里的 AI 伙伴。Astravia 是一个为真实工作而生的开源 AI Agent——我陪你完成各类真实任务，把想法、资料与目标，一步步变成真正可交付的结果。"
							: "I'm the AI companion living on your computer. Astravia is an open-source AI agent built for real work — I help you turn ideas, material and goals into results you can actually hand over."}
					</p>
					<div className="about-hero__actions reveal">
						<Link to="/download" className="btn btn--solid btn--lg">
							<Icon.Download />
							<span>{zh ? "下载客户端" : "Download"}</span>
						</Link>
						<ExternalLink href="https://github.com/maomaochong-ai/open-astravia" className="link-arrow">
							<Icon.GitHub size={16} />
							<span>{zh ? "在 GitHub 上探索" : "Explore on GitHub"}</span>
						</ExternalLink>
					</div>
				</div>
			</section>

			<section className="about-story">
				<div className="wrap">
					{SECTIONS.map((section, index) => (
						<article className="story-block reveal" key={section.num} style={{ "--i": index } as React.CSSProperties}>
							<span className="story-block__num">{section.num}</span>
							<div className="story-block__body">
								<h2 className="story-block__title">{t(section.title)}</h2>
								{section.paras.map((para) => (
									<p className="story-block__para" key={para.zh.slice(0, 12)}>
										{t(para)}
									</p>
								))}
								{section.quote ? <p className="story-quote">{t(section.quote)}</p> : null}
							</div>
						</article>
					))}
				</div>
			</section>

			<section className="about-vision">
				<div className="wrap">
					<h2 className="display display--md about-vision__title reveal">{zh ? "千人千个 Agent。" : "A thousand people, a thousand agents."}</h2>
					<p className="lede reveal">
						{zh
							? "在这条通向 AI 未来的道路上，Astravia 希望与每一位用户、每一位开发者和每一家企业共同创造，也共同见证新的工作方式如何发生。"
							: "On the road to that future, Astravia wants to build with every user, every developer and every company — and to see new ways of working take shape together."}
					</p>
				</div>
			</section>

			<section className="close-band">
				<div className="closer__glow" aria-hidden="true" />
				<div className="wrap close-band__inner">
					<h2 className="display display--md reveal">{zh ? "从真实工作开始。" : "Start from real work."}</h2>
					<p className="lede reveal">
						{zh
							? "下载客户端，在自己的环境里体验 Astravia；或直接与我们联系，聊聊你的场景。"
							: "Download the client and try Astravia in your own environment — or get in touch and tell us about your case."}
					</p>
					<div className="close-band__actions reveal">
						<Link to="/download" className="btn btn--solid btn--lg">
							<Icon.Download />
							<span>{zh ? "下载客户端" : "Download"}</span>
						</Link>
						<ExternalLink href="https://github.com/maomaochong-ai/astravia/issues/new" className="link-arrow">
							{zh ? "联系我们" : "Contact us"}
							<span>
								<Icon.Arrow />
							</span>
						</ExternalLink>
					</div>
				</div>
			</section>
		</>
	);
}

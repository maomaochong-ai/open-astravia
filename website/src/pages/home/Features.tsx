import { pauseHandlers, useAutoRotate } from "../../app/auto-rotate";
import { useTr } from "../../app/i18n";
import { ExternalLink } from "../../app/ui";
import "./features.css";

/* ---------- 数据 ---------- */

const FEATURES = [
	{
		label: "自动化",
		caption: "到点自动开工，例行检查不用你每天手动点一遍。",
		href: "https://docs.astravia.dev/product/automation/",
	},
	{
		label: "批量任务",
		caption: "勾上一批文件夹，一句话一次发下去，没成的可以只补跑那几个。",
		href: "https://docs.astravia.dev/product/batch-tasks/",
	},
	{
		label: "知识库",
		caption: "把资料收进库里，开新对话也能直接引用里面的内容。",
		href: "https://docs.astravia.dev/product/knowledge-base/",
	},
	{
		label: "技能与 MCP",
		caption: "常用流程存成技能，外部系统通过 MCP 接进来，它按你的章法做事。",
		href: "https://docs.astravia.dev/product/abilities/",
	},
	{
		label: "自带模型",
		caption: "填上自己的密钥，随便挑推理服务，接本地跑的模型也行。",
		href: "https://docs.astravia.dev/product/models/",
	},
	{
		label: "聊天软件",
		caption: "离开工位以后，用手机上的聊天窗口继续派活和追进度。",
		href: "https://docs.astravia.dev/product/im/",
	},
	{
		label: "本地优先",
		caption: "代码、对话记录、配置全留在本机磁盘，不依赖我们的云。",
		href: "https://docs.astravia.dev/reference/security-and-data/",
	},
];

const DWELL = 3600;

/* ---------- 组件 ---------- */

export function HomeFeatures() {
	const t = useTr();
	const rotate = useAutoRotate(FEATURES.length, DWELL);
	const active = FEATURES[rotate.index] ?? FEATURES[0];

	return (
		<section id="features" data-section="features" className="feat-band" aria-labelledby="feat-title">
			<div className="wrap">
				<h2 id="feat-title" className="display feat-title">
					{t("除此之外，这些也已经就位")}
				</h2>
				<ul className="feat-wall" {...pauseHandlers(rotate)}>
					{FEATURES.map((feature, index) => {
						const isActive = index === rotate.index;
						return (
							<li
								key={feature.label}
								className={isActive ? "feat-item is-active" : "feat-item"}
								onMouseEnter={() => rotate.setIndex(index)}
								onFocus={() => rotate.setIndex(index)}
								onClick={() => rotate.setIndex(index)}
							>
								<ExternalLink href={feature.href} className="feat-word">
									{t(feature.label)}
								</ExternalLink>
								{index < FEATURES.length - 1 ? (
									<span className="feat-slash" aria-hidden="true">
										/
									</span>
								) : null}
							</li>
						);
					})}
				</ul>
				<div className="feat-foot">
					<p key={rotate.index} className="feat-caption">
						{t(active.caption)}
					</p>
					<ExternalLink href={active.href} className="feat-link">
						<span>{t("查看完整能力文档")}</span>
						<span aria-hidden="true">↗</span>
					</ExternalLink>
				</div>
			</div>
		</section>
	);
}

import { useTr } from "../../app/i18n";
import { AsciiNoise } from "../../app/fx/AsciiNoise";
import "./performance.css";

/* ---------- 数据 ---------- */

const POINTS = [
	{
		title: "长对话翻多久都跟手",
		desc: "翻回几个小时前的记录，滚动和输入都不掉帧。",
	},
	{
		title: "大改动点开不等待",
		desc: "一次改掉上百个文件，diff 打开也不用转圈。",
	},
	{
		title: "切到后台就安静",
		desc: "窗口切走就停掉重绘和动画，风扇不会莫名提速。",
	},
];

type ChatLine = { role: "user" | "bot"; text: string };

/** 一段示意对话：首尾相接滚动，第二份加 aria-hidden 避免读屏重复。 */
const DIALOGUE: ChatLine[] = [
	{ role: "user", text: "把这个项目的文档全加进知识库，上次失败的那批也补上。" },
	{ role: "bot", text: "扫到一千多份文档，有几份之前因为编码问题没进索引。" },
	{ role: "bot", text: "已经重新解析并写入，现在用关键词就能搜到。" },
	{ role: "user", text: "搜一下发布脚本放在哪。" },
	{ role: "bot", text: "找到 docs/deploy/release.md 第三节，还有两个引用它的脚本。" },
	{ role: "user", text: "把这次修复记到变更记录里。" },
	{ role: "bot", text: "写好了，放在「修复」小节第一条。" },
	{ role: "bot", text: "下次只扫改过的文件，增量更新会快很多。" },
];

/* ---------- 组件 ---------- */

function Dialogue({ hidden }: { hidden?: boolean }) {
	const t = useTr();
	return (
		<div className="perf-seq" aria-hidden={hidden ? true : undefined}>
			{DIALOGUE.map((line, index) => (
				<div key={index} className={`perf-msg perf-msg--${line.role}`}>
					<span className={line.role === "user" ? "perf-bubble" : "perf-reply"}>{t(line.text)}</span>
				</div>
			))}
		</div>
	);
}

export function HomePerformance() {
	const t = useTr();

	return (
		<section id="performance" data-section="performance" className="perf-band" aria-labelledby="perf-title">
			<AsciiNoise className="perf-noise" fill={0.4} opacity={0.42} />
			<div className="wrap perf-inner">
				<div className="perf-copy">
					<h2 id="perf-title" className="display perf-title">
						{t("用上一整天，窗口始终跟手")}
					</h2>
					<p className="perf-lede">{t("会话再长、改动再多，界面响应一直留在手边。")}</p>
					<div className="perf-points">
						{POINTS.map((point) => (
							<div key={point.title} className="perf-point">
								<h3 className="perf-point__title">{t(point.title)}</h3>
								<p className="perf-point__desc">{t(point.desc)}</p>
							</div>
						))}
					</div>
				</div>
				<div className="perf-panel" aria-hidden="true">
					<div className="perf-fade">
						<div className="perf-scroll">
							<Dialogue />
							<Dialogue hidden />
						</div>
					</div>
				</div>
			</div>
		</section>
	);
}

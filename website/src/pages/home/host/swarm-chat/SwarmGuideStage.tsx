import { useEffect, useState } from "react";
import { ArrowRight } from "lucide-react";
import { useTr } from "../../../../app/i18n";
import { SWARM_COORDINATOR_COLOR, swarmWorkerColor } from "../swarm/pixel-bee-data";
import { PixelBee, type BeeState } from "../swarm/PixelBee";
import "./swarm-chat.css";

/** 讲解的五步，顺序即播放顺序。 */
export const SWARM_GUIDE_STEPS = ["plan", "work", "merge", "report", "fit"] as const;
export type SwarmGuideStep = (typeof SWARM_GUIDE_STEPS)[number];

export interface SwarmGuideStageProps {
	readonly onClose: () => void;
	/** 文档站「蜂巢协作」地址，可覆盖。 */
	readonly docsUrl?: string;
	readonly className?: string;
}

const SWARM_DOCS_URL = "https://docs.astravia.dev/product/swarm/";

const STEP_COPY: Record<SwarmGuideStep, { readonly title: string; readonly body: string }> = {
	plan: {
		title: "说一句话，蜂后拆任务",
		body: "蜂后把目标拆成几块，分给不同的工蜂，每只工蜂只盯一块。",
	},
	work: {
		title: "工蜂在隔离副本里并行推进",
		body: "它们在各自副本里改文件、在留言板同步，不会互相踩到。",
	},
	merge: {
		title: "逐个文件合回项目",
		body: "点「合并」把工蜂副本里的文件合回项目；合错了还能点「撤销」。",
	},
	report: {
		title: "蜂后汇报结果",
		body: "全部合回后由蜂后汇报结果，并打开蜂巢面板查看记录。",
	},
	fit: {
		title: "判断这件事该不该用蜂巢",
		body: "点一个例子，看看该用单个 Agent 还是交给蜂巢。",
	},
};

type GuideTaskStatus = "done" | "doing" | "todo";

const GUIDE_TASKS: readonly { readonly label: string; readonly status: GuideTaskStatus }[] = [
	{ label: "盘点同类订阅流程", status: "done" },
	{ label: "编写订阅表单组件", status: "done" },
	{ label: "接入提交接口", status: "doing" },
	{ label: "校对中英文案", status: "todo" },
];

function statusText(t: (zh: string) => string, status: GuideTaskStatus): string {
	if (status === "done") return t("已完成");
	if (status === "doing") return t("进行中");
	return t("未开始");
}

function beeStateOf(status: GuideTaskStatus): BeeState {
	if (status === "done") return "idle";
	if (status === "doing") return "working";
	return "queued";
}

function TaskCardScene({
	step,
	onShowWork,
}: {
	readonly step: "plan" | "report";
	readonly onShowWork: () => void;
}) {
	const t = useTr();
	const prompt = step === "plan" ? t("给官网加订阅入口") : t("做到哪一步了？");
	const done = step === "plan" ? 1 : 3;
	return (
		<div className="host-swarm-guide__scene host-swarm-guide__task-scene">
			<p className="host-swarm-guide__bubble">{prompt}</p>
			<button className="host-swarm-guide__task-card" type="button" onClick={onShowWork}>
				<span className="host-swarm-guide__task-head">
					<PixelBee kind="queen" color={SWARM_COORDINATOR_COLOR} state="working" size={22} />
					<span className="host-swarm-guide__task-goal">{t("给官网加订阅入口")}</span>
					<span className="host-swarm-guide__task-count">{`${done}/${GUIDE_TASKS.length}`}</span>
				</span>
				<span className="host-swarm-guide__task-list">
					{GUIDE_TASKS.map((task) => (
						<span className="host-swarm-guide__task-row" key={task.label}>
							<span
								className={
									task.status === "done"
										? "host-swarm-guide__task-dot is-done"
										: task.status === "doing"
											? "host-swarm-guide__task-dot is-doing"
											: "host-swarm-guide__task-dot"
								}
								aria-hidden="true"
							/>
							<span className="host-swarm-guide__task-label">{t(task.label)}</span>
							<span className="host-swarm-guide__task-status">{statusText(t, task.status)}</span>
						</span>
					))}
				</span>
				<span className="host-swarm-guide__task-cta">
					{t("打开蜂巢")}
					<ArrowRight size={12} aria-hidden="true" />
				</span>
			</button>
		</div>
	);
}

const HIVE_WORKERS: readonly {
	readonly name: string;
	readonly task: string;
	readonly status: GuideTaskStatus;
}[] = [
	{ name: "research", task: "盘点同类订阅流程", status: "done" },
	{ name: "page", task: "编写订阅表单组件", status: "doing" },
	{ name: "server", task: "接入提交接口", status: "doing" },
	{ name: "checker", task: "校对中英文案", status: "todo" },
];

function HiveScene() {
	const t = useTr();
	const [selected, setSelected] = useState<string>("page");
	const active = HIVE_WORKERS.find((worker) => worker.name === selected) ?? HIVE_WORKERS[0];
	return (
		<div className="host-swarm-guide__scene host-swarm-guide__hive-scene">
			<div className="host-swarm-guide__hive">
				<div className="host-swarm-guide__queen">
					<PixelBee kind="queen" color={SWARM_COORDINATOR_COLOR} state="working" size={30} />
					<span>{t("蜂后")}</span>
				</div>
				<div className="host-swarm-guide__workers">
					{HIVE_WORKERS.map((worker, index) => {
						const picked = worker.name === selected;
						return (
							<button
								key={worker.name}
								className={
									picked
										? "host-swarm-guide__worker is-picked"
										: "host-swarm-guide__worker"
								}
								type="button"
								aria-pressed={picked}
								onClick={() => setSelected(worker.name)}
							>
								<PixelBee
									kind="worker"
									color={swarmWorkerColor(index)}
									state={beeStateOf(worker.status)}
									size={24}
								/>
								<span className="host-swarm-guide__worker-name">{`@${worker.name}`}</span>
							</button>
						);
					})}
				</div>
			</div>
			<p className="host-swarm-guide__status" role="status">
				<strong>{`@${active.name}`}</strong>
				<span>{` · ${t(active.task)} · ${statusText(t, active.status)}`}</span>
			</p>
			<ul className="host-swarm-guide__posts">
				<li className="host-swarm-guide__post">{t("同类周报的订阅入口都放在首页顶部。")}</li>
				<li className="host-swarm-guide__post">{t("封面结构已搭好，等窗口组件合入。")}</li>
			</ul>
		</div>
	);
}

const SWARM_GUIDE_COPIES: readonly {
	readonly worker: string;
	readonly colorIndex: number;
	readonly files: readonly string[];
}[] = [
	{ worker: "page", colorIndex: 1, files: ["SubscribeForm.tsx", "subscribe.css"] },
	{ worker: "server", colorIndex: 2, files: ["subscribe.ts", "email.ts"] },
];

function MergeScene() {
	const t = useTr();
	const [landed, setLanded] = useState<readonly string[]>([]);
	const toggle = (worker: string): void =>
		setLanded((current) =>
			current.includes(worker) ? current.filter((name) => name !== worker) : [...current, worker],
		);
	const landedCopies = SWARM_GUIDE_COPIES.filter((copy) => landed.includes(copy.worker));
	const landedFiles = landedCopies.reduce((sum, copy) => sum + copy.files.length, 0);
	const totalFiles = SWARM_GUIDE_COPIES.reduce((sum, copy) => sum + copy.files.length, 0);
	const summary =
		landed.length === 0
			? t("还没有文件合进项目")
			: landed.length === SWARM_GUIDE_COPIES.length
				? t("全部文件都已合回项目")
				: t("已把 {n} 个文件合进项目").replace("{n}", String(landedFiles));
	return (
		<div className="host-swarm-guide__scene host-swarm-guide__merge">
			<div className="host-swarm-guide__copies">
				{SWARM_GUIDE_COPIES.map((copy) => {
					const color = swarmWorkerColor(copy.colorIndex);
					const done = landed.includes(copy.worker);
					return (
						<section className="host-swarm-guide__copy" key={copy.worker}>
							<h3 className="host-swarm-guide__copy-head" style={{ color }}>
								<PixelBee kind="worker" color={color} state={done ? "idle" : "working"} size={24} />
								<span>{`@${copy.worker}`}</span>
							</h3>
							<ul className={done ? "host-swarm-guide__files is-landed" : "host-swarm-guide__files"}>
								{copy.files.map((file) => (
									<li className="host-swarm-guide__file" key={file}>
										<i style={{ background: color }} aria-hidden="true" />
										<span>{file}</span>
									</li>
								))}
							</ul>
							<button
								className="host-swarm-guide__merge-btn"
								type="button"
								aria-label={`${done ? t("撤销") : t("合并")} @${copy.worker}`}
								onClick={() => toggle(copy.worker)}
							>
								{done ? t("撤销") : t("合并")}
							</button>
						</section>
					);
				})}
			</div>
			<section className="host-swarm-guide__project" aria-label={t("项目文件")}>
				<h3 className="host-swarm-guide__project-head">{t("项目文件")}</h3>
				<ul className="host-swarm-guide__files">
					<li className="host-swarm-guide__file">
						<i style={{ background: "var(--host-muted)" }} aria-hidden="true" />
						<span>index.html</span>
					</li>
					{landedCopies.flatMap((copy) =>
						copy.files.map((file) => (
							<li className="host-swarm-guide__file" key={file}>
								<i style={{ background: swarmWorkerColor(copy.colorIndex) }} aria-hidden="true" />
								<span>{file}</span>
							</li>
						)),
					)}
				</ul>
				<p className="host-swarm-guide__status" role="status">
					{summary}
					{landed.length > 0 ? ` · ${landedFiles}/${totalFiles}` : ""}
				</p>
			</section>
		</div>
	);
}

const SWARM_GUIDE_EXAMPLES: readonly {
	readonly key: string;
	readonly swarm: boolean;
	readonly task: string;
	readonly why: string;
}[] = [
	{
		key: "typo",
		swarm: false,
		task: "把下载按钮的一个错别字改掉",
		why: "一处小改动，直接让单个 Agent 改完就好。",
	},
	{
		key: "compare",
		swarm: true,
		task: "对比三个同类产品的定价页",
		why: "三条线索互不依赖，分给不同工蜂同时查更快。",
	},
	{
		key: "pages",
		swarm: true,
		task: "同时重做官网首页和下载页",
		why: "两个页面可以各自推进，最后合回同一个项目。",
	},
	{
		key: "chain",
		swarm: false,
		task: "先写接口再改前端表单",
		why: "后一步依赖前一步的结果，串行做更稳。",
	},
];

function FitScene() {
	const t = useTr();
	const [picked, setPicked] = useState<string | null>(null);
	const example = SWARM_GUIDE_EXAMPLES.find((item) => item.key === picked);
	return (
		<div className="host-swarm-guide__scene host-swarm-guide__fit">
			<div className="host-swarm-guide__examples">
				{SWARM_GUIDE_EXAMPLES.map((item) => {
					const active = item.key === picked;
					return (
						<button
							key={item.key}
							className={
								active ? "host-swarm-guide__example is-picked" : "host-swarm-guide__example"
							}
							type="button"
							aria-pressed={active}
							onClick={() => setPicked(item.key)}
						>
							{t(item.task)}
						</button>
					);
				})}
			</div>
			<div className="host-swarm-guide__fit-result" role="status">
				<div className="host-swarm-guide__bees" aria-hidden="true">
					<PixelBee kind="queen" color={SWARM_COORDINATOR_COLOR} state="idle" size={40} />
					{example?.swarm
						? [0, 1, 2].map((index) => (
								<PixelBee
									key={index}
									kind="worker"
									color={swarmWorkerColor(index)}
									state="working"
									size={32}
								/>
							))
						: null}
				</div>
				{example ? (
					<>
						<p className="host-swarm-guide__verdict">
							{example.swarm ? t("交给蜂巢并行处理") : t("单个 Agent 就够了")}
						</p>
						<p className="host-swarm-guide__why">{t(example.why)}</p>
					</>
				) : (
					<p className="host-swarm-guide__why">
						{t("点一个例子，看看该用单个 Agent 还是交给蜂巢。")}
					</p>
				)}
			</div>
		</div>
	);
}

function Scene({
	step,
	onShowWork,
}: {
	readonly step: SwarmGuideStep;
	readonly onShowWork: () => void;
}) {
	if (step === "plan" || step === "report") {
		return <TaskCardScene key={step} step={step} onShowWork={onShowWork} />;
	}
	if (step === "work") return <HiveScene />;
	if (step === "merge") return <MergeScene />;
	return <FitScene />;
}

/**
 * 「了解蜂巢模式」五步引导弹层：左边是能动手的演示，右边是步骤讲解，
 * 支持上一步 / 下一步、点击步骤切换，最后通向文档站。
 */
export function SwarmGuideStage({ onClose, docsUrl = SWARM_DOCS_URL, className }: SwarmGuideStageProps) {
	const t = useTr();
	const [index, setIndex] = useState(0);
	const step = SWARM_GUIDE_STEPS[index] ?? "plan";
	const last = index === SWARM_GUIDE_STEPS.length - 1;

	useEffect(() => {
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key === "Escape") onClose();
		};
		window.addEventListener("keydown", onKeyDown, true);
		return () => window.removeEventListener("keydown", onKeyDown, true);
	}, [onClose]);

	return (
		<div
			className={className ? `host-swarm-guide ${className}` : "host-swarm-guide"}
			role="dialog"
			aria-modal="true"
			aria-label={t("了解蜂巢模式")}
		>
			<div className="host-swarm-guide__backdrop" aria-hidden="true" onClick={onClose} />
			<div className="host-swarm-guide__panel">
				<div className="host-swarm-guide__art">
					<Scene step={step} onShowWork={() => setIndex(SWARM_GUIDE_STEPS.indexOf("work"))} />
				</div>
				<div className="host-swarm-guide__body">
					<button
						className="host-swarm-guide__close"
						type="button"
						aria-label={t("关闭")}
						onClick={onClose}
					>
						×
					</button>
					<h2 className="host-swarm-guide__title">{t("了解蜂巢模式")}</h2>
					<p className="host-swarm-guide__desc">
						{t("五个步骤看懂蜂巢协作：拆解、并行、合回、汇报，最后知道什么时候该用它。")}
					</p>
					<ol className="host-swarm-guide__steps">
						{SWARM_GUIDE_STEPS.map((item, position) => {
							const current = position === index;
							return (
								<li key={item}>
									<button
										className={
											current
												? "host-swarm-guide__step is-current"
												: "host-swarm-guide__step"
										}
										type="button"
										aria-current={current ? "step" : undefined}
										onClick={() => setIndex(position)}
									>
										<span className="host-swarm-guide__step-num">{position + 1}</span>
										<span>{t(STEP_COPY[item].title)}</span>
									</button>
									{current ? (
										<p className="host-swarm-guide__step-body">{t(STEP_COPY[item].body)}</p>
									) : null}
								</li>
							);
						})}
					</ol>
					<div className="host-swarm-guide__actions">
						<button
							className="host-swarm-guide__btn"
							type="button"
							disabled={index === 0}
							onClick={() => setIndex((current) => Math.max(0, current - 1))}
						>
							{t("上一步")}
						</button>
						<button
							className="host-swarm-guide__btn host-swarm-guide__btn--primary"
							type="button"
							onClick={() => {
								if (last) onClose();
								else setIndex(index + 1);
							}}
						>
							{t(last ? "完成" : "下一步")}
						</button>
						<a
							className="host-swarm-guide__docs"
							href={docsUrl}
							target="_blank"
							rel="noopener noreferrer"
						>
							{t("蜂巢文档")}
							<ArrowRight size={12} aria-hidden="true" />
						</a>
					</div>
				</div>
			</div>
		</div>
	);
}

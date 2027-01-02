import type { ReactNode } from "react";
import { type CSSProperties, useEffect, useRef, useState } from "react";
import { ChevronDown, Folder, Fullscreen, GitBranch, Palette, Plus } from "lucide-react";
import { HiveIcon } from "../../../app/icons";
import { useTr } from "../../../app/i18n";
import { ActivityTabs, type ActivityTabItem } from "./ActivityTabs";
import { HostButtonGroup } from "./HostButtonGroup";
import { Icon } from "../../../app/ui";
import { HiveBoardView } from "./hive/BoardView";
import { HiveGraphView } from "./hive/GraphView";
import { HiveLandingsView } from "./hive/LandingsView";
import { HiveOverviewView } from "./hive/OverviewView";
import { formatHiveCost, hiveTotalCost } from "./hive/hive-data";
import {
	SwarmGuideStage,
	SwarmRestartStage,
	SwarmSwitcher,
	type SwarmRestartWorker,
} from "./swarm-chat";
import { GitHubPanel } from "./github/GitHubPanel";
import { GitPanelMock } from "./git/GitPanelMock";
import { HiveFilesView } from "./files/FilesView";
import {
	DEFAULT_PHONE_FRAME,
	FRAME_GAP_LOGICAL,
	expandedHeight,
	fitScale,
	panToReveal,
	placeNewFrame,
	previewShellFor,
} from "./design-layout";
import { PixelBee } from "./swarm/PixelBee";
import { ownerColor } from "./TaskList";
import type { HostPanelTab, HostSession } from "./data";

export type PanelTab = HostPanelTab;
type HiveMode = "overview" | "board" | "graph" | "landings";

type DesignMode = "design" | "interact";
type CanvasTool = "select" | "hand" | "frame" | "note";

const SNOW_BARS = [28, 42, 58, 82, 94, 70, 46, 32];

/** 画布工具与角落动作图标：直接沿用上游 astravia-ui-design 插件 ControlBar / CanvasCornerActions 的 SVG 几何。 */
function CanvasGlyph({ name }: { name: string }) {
	const common = {
		viewBox: "0 0 24 24",
		fill: "none",
		stroke: "currentColor",
		strokeWidth: 2,
		"aria-hidden": true,
	} as const;
	switch (name) {
		case "select":
			return (
				<svg {...common}>
					<path d="M4 3l7 17 2.5-7.5L21 10 4 3z" strokeLinejoin="round" />
				</svg>
			);
		case "hand":
			return (
				<svg {...common}>
					<path
						d="M8 12V6.5a1.5 1.5 0 013 0V11m0-5.5v-1a1.5 1.5 0 013 0V11m0-4.5a1.5 1.5 0 013 0V13m-9-1.5v-1a1.5 1.5 0 00-3 0V15a6 6 0 006 6h1a6 6 0 006-6v-2"
						strokeLinecap="round"
						strokeLinejoin="round"
					/>
				</svg>
			);
		case "frame":
			return (
				<svg {...common}>
					<path d="M6 2v20M18 2v20M2 6h20M2 18h20" strokeLinecap="round" />
				</svg>
			);
		case "note":
			return (
				<svg {...common}>
					<path
						d="M21 11.5a8.5 8.5 0 01-8.5 8.5H4l1.6-3.2A8.5 8.5 0 1121 11.5z"
						strokeLinecap="round"
						strokeLinejoin="round"
					/>
				</svg>
			);
		case "eye":
			return (
				<svg {...common}>
					<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" strokeLinejoin="round" />
					<circle cx="12" cy="12" r="2.75" />
				</svg>
			);
		case "eyeOff":
			return (
				<svg {...common}>
					<path
						d="M9.9 5.8A8.6 8.6 0 0112 5.5c6 0 9.5 6.5 9.5 6.5a17 17 0 01-2.7 3.4M6.3 7.3A16.4 16.4 0 002.5 12S6 18.5 12 18.5a9 9 0 004.4-1.2M10 10a2.75 2.75 0 003.9 3.9M4 4l16 16"
						strokeLinecap="round"
						strokeLinejoin="round"
					/>
				</svg>
			);
		case "swatches":
			return (
				<svg {...common}>
					<path d="M7 3h4v14a2 2 0 11-4 0V3z" strokeLinejoin="round" />
					<path d="M11 8l3.5-3.5a1 1 0 011.4 0l2.1 2.1a1 1 0 010 1.4L11 15" strokeLinejoin="round" />
					<path d="M13 21h7a1 1 0 001-1v-3a1 1 0 00-1-1h-3" strokeLinejoin="round" />
					<circle cx="9" cy="17" r="0.5" fill="currentColor" />
				</svg>
			);
		case "undo":
			return (
				<svg {...common}>
					<path d="M9 14L4 9l5-5" strokeLinecap="round" strokeLinejoin="round" />
					<path d="M4 9h10.5a5.5 5.5 0 010 11H11" strokeLinecap="round" strokeLinejoin="round" />
				</svg>
			);
		case "redo":
			return (
				<svg {...common}>
					<path d="M15 14l5-5-5-5" strokeLinecap="round" strokeLinejoin="round" />
					<path d="M20 9H9.5a5.5 5.5 0 000 11H13" strokeLinecap="round" strokeLinejoin="round" />
				</svg>
			);
		case "history":
			return (
				<svg {...common} strokeWidth={1.8}>
					<path d="M3 12a9 9 0 1 0 3-6.7L3 8" strokeLinecap="round" strokeLinejoin="round" />
					<path d="M3 4v4h4" strokeLinecap="round" strokeLinejoin="round" />
					<path d="M12 7.5V12l3 2" strokeLinecap="round" strokeLinejoin="round" />
				</svg>
			);
		case "download":
			return (
				<svg {...common} strokeWidth={1.8}>
					<path d="M12 3v12" strokeLinecap="round" />
					<path d="M7.5 10.5 12 15l4.5-4.5" strokeLinecap="round" strokeLinejoin="round" />
					<path d="M4 19h16" strokeLinecap="round" />
				</svg>
			);
		case "minus":
			return (
				<svg {...common}>
					<path d="M5 12h14" strokeLinecap="round" />
				</svg>
			);
		case "back":
			return (
				<svg {...common}>
					<path d="M15 18l-6-6 6-6" strokeLinecap="round" strokeLinejoin="round" />
				</svg>
			);
		case "forward":
			return (
				<svg {...common}>
					<path d="M9 18l6-6-6-6" strokeLinecap="round" strokeLinejoin="round" />
				</svg>
			);
		case "reload":
			return (
				<svg {...common}>
					<path d="M20 11a8 8 0 10-2.3 5.7M20 5v6h-6" strokeLinecap="round" strokeLinejoin="round" />
				</svg>
			);
		case "home":
			return (
				<svg {...common}>
					<path d="M4 11l8-7 8 7v8a1 1 0 01-1 1h-4v-6h-6v6H5a1 1 0 01-1-1v-8z" strokeLinecap="round" strokeLinejoin="round" />
				</svg>
			);
		case "external":
			return (
				<svg {...common}>
					<path d="M14 4h6v6" strokeLinecap="round" strokeLinejoin="round" />
					<path d="M20 4l-9 9" strokeLinecap="round" />
					<path d="M18 14v5a1 1 0 01-1 1H5a1 1 0 01-1-1V7a1 1 0 011-1h5" strokeLinecap="round" strokeLinejoin="round" />
				</svg>
			);
		case "check":
			return (
				<svg {...common}>
					<path d="M5 12.5l4.2 4.2L19 7" strokeLinecap="round" strokeLinejoin="round" />
				</svg>
			);
		case "rename":
			return (
				<svg {...common}>
					<path d="M4 20h16M5.5 15.5L15 6a2.1 2.1 0 013 3l-9.5 9.5-4 1 1-4z" strokeLinecap="round" strokeLinejoin="round" />
				</svg>
			);
		case "copy":
			return (
				<svg {...common}>
					<rect x="9" y="9" width="12" height="12" rx="2" />
					<path d="M15 5H5a2 2 0 00-2 2v10" strokeLinecap="round" />
				</svg>
			);
		case "copyFull":
			return (
				<svg {...common}>
					<rect x="6" y="2" width="12" height="20" rx="2" />
					<path d="M12 7v10M9.5 14.5L12 17l2.5-2.5" strokeLinecap="round" strokeLinejoin="round" />
				</svg>
			);
		case "mockup":
			return (
				<svg {...common}>
					<rect x="4" y="2" width="7" height="20" rx="2" />
					<rect x="14" y="6" width="7" height="16" rx="2" />
				</svg>
			);
		case "trash":
			return (
				<svg {...common}>
					<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" strokeLinecap="round" strokeLinejoin="round" />
				</svg>
			);
		case "expand":
			return (
				<svg {...common}>
					<path d="m7 15 5 5 5-5M7 9l5-5 5 5" strokeLinecap="round" strokeLinejoin="round" />
				</svg>
			);
		case "collapse":
			return (
				<svg {...common}>
					<path d="m7 20 5-5 5 5M7 4l5 5 5-5" strokeLinecap="round" strokeLinejoin="round" />
				</svg>
			);
		case "device-mobile":
			return (
				<svg {...common}>
					<rect x="7" y="2.5" width="10" height="19" rx="2.5" />
					<path d="M11 18.5h2" strokeLinecap="round" />
				</svg>
			);
		case "device-desktop":
			return (
				<svg {...common}>
					<rect x="3" y="4" width="18" height="12" rx="2" />
					<path d="M9 20h6M12 16v4" strokeLinecap="round" />
				</svg>
			);
		default:
			return (
				<svg {...common}>
					<path d="M12 5v14M5 12h14" strokeLinecap="round" />
				</svg>
			);
	}
}

const LATEST_SWARM_ID = "open-astravia-swarm-latest";
const PREVIOUS_SWARM_ID = "open-astravia-swarm-previous";
const LATEST_SWARM_STARTED_AT = new Date(2026, 11, 18, 17, 31).getTime();
const PREVIOUS_SWARM_STARTED_AT = new Date(2026, 11, 18, 9, 12).getTime();

function HiveView({ session }: { session: HostSession }) {
	const t = useTr();
	const [mode, setMode] = useState<HiveMode>("overview");
	const [paused, setPaused] = useState(false);
	const [ended, setEnded] = useState(false);
	const [endStageOpen, setEndStageOpen] = useState(false);
	const [guideOpen, setGuideOpen] = useState(false);
	const [restartStageOpen, setRestartStageOpen] = useState(false);
	const [selectedSwarmId, setSelectedSwarmId] = useState<string | null>(null);
	const [landingBulk, setLandingBulk] = useState<"landed" | "discarded" | null>(null);
	const [notice, setNotice] = useState<string | null>(null);
	const owners = [...new Set(session.tasks.map((task) => task.owner))];
	const busy = session.tasks.filter((task) => task.status === "doing").length;
	const viewingEarlier = selectedSwarmId !== null;
	const effectiveEnded = ended || viewingEarlier;
	const effectivePaused = !effectiveEnded && paused;
	const totalCost = hiveTotalCost(session, effectivePaused, effectiveEnded);
	const modes: { id: HiveMode; label: string }[] = [
		{ id: "overview", label: t("概览") },
		{ id: "board", label: t("留言板") },
		{ id: "graph", label: t("蜂巢图") },
		{ id: "landings", label: t("落地记录") },
	];

	const stageWorkers = owners.flatMap((owner, index) => {
		const own = session.tasks.filter((task) => task.owner === owner);
		const unlanded = own.filter((task) => task.status !== "done");
		if (unlanded.length === 0) return [];
		return [
			{
				id: owner,
				name: owner,
				index,
				unlanded: unlanded.length,
				task: unlanded[0]?.label,
			},
		];
	});
	const totalUnlanded = stageWorkers.reduce((sum, worker) => sum + worker.unlanded, 0);
	const restartWorkers: SwarmRestartWorker[] = owners
		.map((owner, index): SwarmRestartWorker | null => {
			const pending = session.tasks.filter(
				(task) => task.owner === owner && task.status !== "done",
			);
			const next = pending.find((task) => task.status === "doing") ?? pending[0];
			return next ? { id: owner, name: owner, dispatchIndex: index, task: next.label } : null;
		})
		.filter((worker): worker is SwarmRestartWorker => worker !== null);

	const summary = effectiveEnded
		? viewingEarlier
			? t("已结束 · 正在查看更早的蜂巢")
			: t("已结束")
		: paused
			? t("已暂停 · 改动都还在")
			: t("{n} 只工蜂 · {busy} 个在忙 · {cost}")
					.replace("{n}", String(owners.length))
					.replace("{busy}", String(busy))
					.replace("{cost}", formatHiveCost(totalCost));

	return (
		<div
			className={[
				"host-hive",
				effectiveEnded ? "is-ended" : effectivePaused ? "is-paused" : "",
				effectivePaused || effectiveEnded ? "swarm-motion-paused" : "",
			]
				.filter(Boolean)
				.join(" ")}
		>
			<HostButtonGroup
				items={modes.map((item) => ({
					key: item.id,
					label: item.label,
					active: item.id === mode,
					onClick: () => setMode(item.id),
				}))}
				ariaLabel={t("蜂巢视图")}
				className="host-hive__modes"
				itemClassName="host-hive__mode"
			/>

			{mode === "overview" ? (
				<>
					<HiveOverviewView session={session} paused={effectivePaused} ended={effectiveEnded} />
					<SwarmSwitcher
						className="host-hive__switcher"
						latestId={LATEST_SWARM_ID}
						latestStartedAt={LATEST_SWARM_STARTED_AT}
						earlier={[{ swarmId: PREVIOUS_SWARM_ID, startedAt: PREVIOUS_SWARM_STARTED_AT }]}
						value={selectedSwarmId}
						onChange={(next) => {
							setSelectedSwarmId(next);
							setNotice(null);
						}}
					/>
				</>
			) : null}
			{mode === "board" ? <HiveBoardView session={session} /> : null}
			{mode === "graph" ? (
				<HiveGraphView session={session} paused={effectivePaused} ended={effectiveEnded} />
			) : null}
			{mode === "landings" ? (
				<HiveLandingsView session={session} bulkDecision={landingBulk} />
			) : null}

			<div className="host-hive__aux">
				<button
					className="host-hive__control"
					type="button"
					aria-haspopup="dialog"
					onClick={() => setGuideOpen(true)}
				>
					{t("了解蜂巢模式")}
				</button>
				{effectiveEnded ? null : (
					<button
						className="host-hive__control"
						type="button"
						aria-haspopup="dialog"
						onClick={() => {
							setNotice(null);
							setRestartStageOpen(true);
						}}
					>
						{t("模拟应用重启")}
					</button>
				)}
			</div>
			{notice ? (
				<p className="host-hive__notice" role="status">
					{t(notice)}
				</p>
			) : null}
			<div className="host-hive__footer">
				<span className="host-hive__summary">{summary}</span>
				<div className="host-hive__controls">
					{effectiveEnded ? null : (
						<button
							className="host-hive__control"
							type="button"
							aria-pressed={paused}
							onClick={() => {
								setPaused((value) => !value);
								setNotice(null);
							}}
						>
							{paused ? t("继续") : t("暂停")}
						</button>
					)}
					{effectiveEnded ? null : (
						<button
							className="host-hive__control"
							type="button"
							aria-haspopup="dialog"
							onClick={() => {
								setNotice(null);
								if (stageWorkers.length === 0) {
									setEnded(true);
									setPaused(false);
									setNotice("蜂巢已结束");
									return;
								}
								setEndStageOpen(true);
							}}
						>
							{t("结束蜂巢")}
						</button>
					)}
				</div>
			</div>

			{endStageOpen && stageWorkers.length > 0 ? (
				<div className="host-swarm-stage" role="dialog" aria-modal="true" aria-label={t("结束蜂巢")}>
					<div className="host-swarm-stage__backdrop" aria-hidden="true" />
					<div className="host-swarm-stage__panel">
						<div className="host-swarm-stage__art">
							<div className="host-swarm-stage__bees" aria-hidden="true">
								<PixelBee kind="queen" color="#F5B82E" state="paused" size={38} />
								{stageWorkers.slice(0, 7).map((worker) => (
									<PixelBee
										key={worker.id}
										kind="worker"
										color={ownerColor(worker.id)}
										state="paused"
										size={30}
									/>
								))}
							</div>
							<span className="host-swarm-stage__tag">{t("结束蜂巢")}</span>
							<strong className="host-swarm-stage__title">
								{t("还有 {n} 个工蜂的改动没落地").replace("{n}", String(stageWorkers.length))}
							</strong>
						</div>
						<dl className="host-swarm-stage__rows">
							{stageWorkers.map((worker) => (
								<div key={worker.id}>
									<dt>
										<PixelBee kind="worker" color={ownerColor(worker.id)} size={20} />
										<span>{`@${worker.name}`}</span>
									</dt>
									<dd>{t("共 {n} 个文件").replace("{n}", String(worker.unlanded))}</dd>
								</div>
							))}
						</dl>
						<div className="host-swarm-stage__body">
							<span className="host-swarm-stage__eyebrow">{t("结束蜂巢")}</span>
							<h3>{t("还有改动没合回项目").replace("{n}", String(totalUnlanded))}</h3>
							<p>{t("蜂后会把改动合回项目，或者先看每个工蜂改了什么。")}</p>
						</div>
						<div className="host-swarm-stage__actions">
							<button
								className="host-swarm-stage__btn host-swarm-stage__btn--primary"
								type="button"
								onClick={() => {
									setEndStageOpen(false);
									setEnded(true);
									setPaused(false);
									setLandingBulk("landed");
									setNotice("全部改动已落地");
								}}
							>
								{t("全部落地")}
							</button>
							<button
								className="host-swarm-stage__btn"
								type="button"
								onClick={() => {
									setEndStageOpen(false);
									setNotice(null);
									setMode("landings");
								}}
							>
								{t("逐个查看")}
							</button>
							<button
								className="host-swarm-stage__btn host-swarm-stage__btn--ghost"
								type="button"
								onClick={() => {
									setEndStageOpen(false);
									setEnded(true);
									setPaused(false);
									setLandingBulk("discarded");
									setNotice("全部改动已丢弃");
								}}
							>
								{t("全部丢弃")}
							</button>
							<button
								className="host-swarm-stage__btn host-swarm-stage__btn--quiet"
								type="button"
								onClick={() => {
									setEndStageOpen(false);
									setNotice(null);
								}}
							>
								{t("继续运行")}
							</button>
							<button
								className="host-swarm-stage__close"
								type="button"
								aria-label={t("关闭")}
								onClick={() => {
									setEndStageOpen(false);
									setNotice(null);
								}}
							>
								×
							</button>
						</div>
					</div>
				</div>
			) : null}

			{restartStageOpen ? (
				<SwarmRestartStage
					unfinished={restartWorkers}
					onContinue={() => {
						setRestartStageOpen(false);
						setPaused(false);
						setEnded(false);
						setNotice("已继续运行中断的蜂巢");
					}}
					onEnd={() => {
						setRestartStageOpen(false);
						setPaused(false);
						setNotice("已结束被中断的蜂巢，请选择如何处理未落地的改动");
						setEndStageOpen(true);
					}}
					onClose={() => {
						setRestartStageOpen(false);
						setEnded(false);
						setPaused(true);
						setNotice("已暂不处理，蜂巢保持暂停");
					}}
				/>
			) : null}

			{guideOpen ? <SwarmGuideStage onClose={() => setGuideOpen(false)} /> : null}
		</div>
	);
}

function FirnPeaks({ tone = "today" }: { tone?: "today" | "home" }) {
	return (
		<svg
			className={tone === "home" ? "firn-peaks firn-peaks--home" : "firn-peaks firn-peaks--today"}
			viewBox="0 0 200 64"
			preserveAspectRatio="none"
			aria-hidden="true"
		>
			<polygon className="firn-peaks__back" points="0,64 40,18 66,40 102,6 140,44 164,24 200,64" />
			<polygon className="firn-peaks__mid" points="0,64 28,40 58,52 88,20 120,48 152,32 200,64" />
			<polygon className="firn-peaks__snow" points="40,18 31,32 40,27 48,34" />
			<polygon className="firn-peaks__snow" points="102,6 91,26 102,19 113,29" />
			<polygon className="firn-peaks__snow" points="164,24 156,36 164,31 172,37" />
		</svg>
	);
}

/** 雪道画框的缆车雪道图：蓝色主道 + 红色支线 + 站点圆点。 */
function FirnRunMap() {
	return (
		<svg className="firn-runs__map" viewBox="0 0 180 96" preserveAspectRatio="none" aria-hidden="true">
			<path className="firn-runs__trail firn-runs__trail--main" d="M34 86 C30 66 42 54 58 44 S88 30 98 12" />
			<path className="firn-runs__trail firn-runs__trail--alt" d="M96 84 C104 66 92 54 108 42 S132 26 140 10" />
			<path className="firn-runs__trail firn-runs__trail--red" d="M112 84 C126 68 124 54 142 42 S154 24 148 12" />
			<path className="firn-runs__trail firn-runs__trail--lift" d="M48 90 L138 22" />
			<circle className="firn-runs__node" cx="34" cy="86" r="3.2" />
			<circle className="firn-runs__node" cx="98" cy="12" r="3.2" />
			<circle className="firn-runs__node firn-runs__node--red" cx="112" cy="84" r="3.2" />
			<circle className="firn-runs__node firn-runs__node--red" cx="148" cy="12" r="3.2" />
			<circle className="firn-runs__node" cx="140" cy="10" r="2.6" />
		</svg>
	);
}

function FirnTodayFrame({ onCta }: { onCta: () => void }) {
	const t = useTr();
	return (
		<div className="firn-screen firn-screen--today">
			<div className="firn-screen__status">
				<span>16:42</span>
				<i aria-hidden="true">
					<b />
					<b />
					<b />
				</i>
			</div>
			<div className="firn-today__head">
				<div>
					<strong>Nordkamm</strong>
					<span className="firn-today__label">{t("过去 24 小时新雪")}</span>
				</div>
				<span className="firn-today__temp">−8°</span>
			</div>
			<div className="firn-today__metric">
				<strong>42</strong>
				<span>cm</span>
				<i aria-hidden="true">
					<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3">
						<path d="M5 12.5l4.2 4.2L19 7" strokeLinecap="round" strokeLinejoin="round" />
					</svg>
				</i>
			</div>
			<p className="firn-today__verdict">{t("干粉雪，上午最好")}</p>
			<FirnPeaks tone="today" />
			<div className="firn-chart">
				<span>{t("每小时降雪")}</span>
				<div className="firn-chart__bars">
					{SNOW_BARS.map((height, index) => (
						<i
							key={index}
							className={index === 4 ? "is-peak" : undefined}
							style={{ height: `${height}%` }}
						/>
					))}
				</div>
				<div className="firn-chart__axis" aria-hidden="true">
					<span>04</span>
					<span>08</span>
					<span>12</span>
					<span>16</span>
				</div>
			</div>
			<div className="firn-stats">
				<div>
					<strong>12km/h</strong>
					<span>{t("风速")}</span>
				</div>
				<div>
					<strong>8km</strong>
					<span>{t("能见度")}</span>
				</div>
				<div>
					<strong>186cm</strong>
					<span>{t("积雪")}</span>
				</div>
			</div>
			<button
				className="firn-cta"
				type="button"
				onClick={(event) => {
					event.stopPropagation();
					onCta();
				}}
			>
				{t("看今天开放的雪道")}
			</button>
		</div>
	);
}

function FirnRunsFrame({
	pickedRun,
	onPickRun,
}: {
	pickedRun: string | null;
	onPickRun: (name: string) => void;
}) {
	const t = useTr();
	const runs = [
		{ name: "Lerche", meta: "2.4 km", state: "main", color: "#2f80ed" },
		{ name: "Morgenrot", meta: "3.1 km", state: "alt", color: "#eb5757" },
		{ name: "Steinbock", meta: "1.8 km", state: "ungroomed", color: "#f2994a" },
		{ name: "Gratweg", meta: "2.2 km", state: "closed", color: "#9aa7b8" },
	] as const;
	return (
		<div className="firn-screen firn-screen--runs">
			<div className="firn-screen__status">
				<span>16:42</span>
				<i aria-hidden="true">
					<b />
					<b />
					<b />
				</i>
			</div>
			<div className="firn-runs__head">
				<span className="firn-runs__brand">{t("雪道")}</span>
				<FirnRunMap />
			</div>
			<div className="firn-runs__summary">
				<span>{t("开放 18 / 24 条")}</span>
				<i aria-hidden="true">
					<b />
					<b />
					<b />
					<b />
					<b />
				</i>
			</div>
			<ul className="firn-runs">
				{runs.map((run) => (
					<li
						key={run.name}
						className={[
							run.state === "closed" ? "is-closed" : "",
							pickedRun === run.name ? "is-picked" : "",
						]
							.filter(Boolean)
							.join(" ") || undefined}
						onClick={(event) => {
							event.stopPropagation();
							onPickRun(run.name);
						}}
					>
						<i className={`is-${run.state}`} style={{ background: run.color }} aria-hidden="true" />
						<span>
							<strong>{run.name}</strong>
							<small>{t("今早压过雪")}</small>
						</span>
						<b>{run.meta}</b>
					</li>
				))}
			</ul>
		</div>
	);
}

function FirnWatchFrame() {
	const t = useTr();
	return (
		<div className="firn-watch">
			<div className="firn-watch__face">
				<svg className="firn-watch__ring" viewBox="0 0 100 100" aria-hidden="true">
					<circle className="firn-watch__track" cx="50" cy="50" r="42" />
					<circle
						className="firn-watch__value"
						cx="50"
						cy="50"
						r="42"
						transform="rotate(-90 50 50)"
					/>
				</svg>
				<div className="firn-watch__center">
					<strong>58</strong>
					<span>km/h</span>
				</div>
				<span className="firn-watch__drop">{t("落差")} 1,240 m</span>
				<span className="firn-watch__brand">Firn</span>
			</div>
		</div>
	);
}

function FirnHomeFrame({ onAction }: { onAction: (label: string) => void }) {
	const t = useTr();
	const mountains = [
		{ name: "Nordkamm", snow: "42 cm", open: "18 / 24", wind: "12 km/h" },
		{ name: "Silberhorn", snow: "28 cm", open: "31 / 36", wind: "9 km/h" },
		{ name: "Alte Wand", snow: "11 cm", open: "9 / 17", wind: "38 km/h" },
	];
	return (
		<div className="firn-home">
			<header className="firn-home__nav">
				<strong>
					<i className="firn-home__mark" aria-hidden="true" />
					Firn
				</strong>
				{(["今日雪况", "雪道", "手表"] as const).map((item) => (
					<button
						key={item}
						className="firn-home__nav-link"
						type="button"
						onClick={(event) => {
							event.stopPropagation();
							onAction(t(item));
						}}
					>
						{t(item)}
					</button>
				))}
				<button
					className="firn-home__nav-btn"
					type="button"
					onClick={(event) => {
						event.stopPropagation();
						onAction(t("下载 Firn"));
					}}
				>
					{t("下载 Firn")}
				</button>
			</header>
			<div className="firn-home__hero">
				<FirnPeaks tone="home" />
				<div className="firn-home__copy">
					<span className="firn-home__eyebrow">FIRN · 2026</span>
					<h4>{t("先看雪，再出门。")}</h4>
					<p>{t("每座山头的新雪、风和开放雪道，每十分钟更新一次。")}</p>
					<div className="firn-home__actions">
						<button
							className="firn-home__cta"
							type="button"
							onClick={(event) => {
								event.stopPropagation();
								onAction(t("下载 Firn"));
							}}
						>
							{t("下载 Firn")}
						</button>
						<button
							className="firn-home__link"
							type="button"
							onClick={(event) => {
								event.stopPropagation();
								onAction(t("今天去哪座山"));
							}}
						>
							{t("今天去哪座山")} →
						</button>
					</div>
				</div>
			</div>
			<div className="firn-home__cards">
				{mountains.map((mountain) => (
					<div key={mountain.name}>
						<strong>{mountain.name}</strong>
						<span>{mountain.snow}</span>
						<small>
							{mountain.open} · {mountain.wind}
						</small>
					</div>
				))}
			</div>
		</div>
	);
}

type CanvasFrameKind = "today" | "runs" | "watch" | "home" | "blank";
type CanvasFrame = {
	id: string;
	kind: CanvasFrameKind;
	title: string;
	x: number;
	y: number;
	width: number;
	height: number;
	/** 展开显示完整内容（对应宿主 manifest 的 expanded）：只改展示高度。 */
	expanded?: boolean;
	/** 展开前的标准高度，收起时恢复。 */
	baseHeight?: number;
};

type NoteAuthor = "user" | "agent";
type NoteMessage = { author: NoteAuthor; text: string };
type CanvasNote = { id: string; x: number; y: number; messages: NoteMessage[] };
type NoteDraft = { x: number; y: number };

type EditorDoc = { frames: CanvasFrame[]; notes: CanvasNote[] };

type ResizeEdge = "nw" | "ne" | "sw" | "se" | "e" | "s";

/** 画布默认视图：对应插件里的 42% 缩放，所有画框坐标为世界坐标。 */
const BASE_ZOOM = 42;

const INITIAL_FRAMES: CanvasFrame[] = [
	{ id: "today", kind: "today", title: "今日雪况", x: 12, y: 72, width: 180, height: 302 },
	{ id: "runs", kind: "runs", title: "雪道", x: 206, y: 72, width: 180, height: 302 },
	{ id: "watch", kind: "watch", title: "手表", x: 400, y: 72, width: 108, height: 140 },
	{ id: "home", kind: "home", title: "官网首页", x: 12, y: 409, width: 500, height: 252 },
];

const INITIAL_DOC: EditorDoc = { frames: INITIAL_FRAMES, notes: [] };

const MIN_SIZE: Record<CanvasFrameKind, { width: number; height: number }> = {
	today: { width: 140, height: 220 },
	runs: { width: 140, height: 220 },
	watch: { width: 84, height: 96 },
	home: { width: 280, height: 170 },
	blank: { width: 110, height: 140 },
};

const PALETTES = [
	{ name: "Firn Dusk", colors: ["#203b61", "#e05a2d", "#f2a273"] },
	{ name: "Powder", colors: ["#2b4c6f", "#8fb3d9", "#f4efe6"] },
	{ name: "Alpine", colors: ["#143d3b", "#2f9e6e", "#d9efe4"] },
	{ name: "Ember", colors: ["#2c1c16", "#eb5757", "#f2b35d"] },
] as const;

const RESIZE_HANDLES: readonly ResizeEdge[] = ["nw", "ne", "sw", "se", "e", "s"];

const FRAME_SIZE_PRESETS = [
	{ label: "393 × 852", width: 393, height: 852 },
	{ label: "360 × 800", width: 360, height: 800 },
	{ label: "820 × 1180", width: 820, height: 1180 },
	{ label: "1440 × 1024", width: 1440, height: 1024 },
	{ label: "208 × 248", width: 208, height: 248 },
] as const;

const LOGICAL_PER_WORLD = BASE_ZOOM / 100;
/** 新建 Frame 的默认尺寸：宿主默认手机画框按官网世界坐标缩放（393×852 → 165×358）。 */
const DEFAULT_FRAME_SIZE = {
	width: Math.round(DEFAULT_PHONE_FRAME.width * LOGICAL_PER_WORLD),
	height: Math.round(DEFAULT_PHONE_FRAME.height * LOGICAL_PER_WORLD),
};
const FRAME_GAP_WORLD = Math.round(FRAME_GAP_LOGICAL * LOGICAL_PER_WORLD);

let canvasIdSeq = 0;
/** 同一毫秒内连续新建也不会撞 id。 */
function nextCanvasId(prefix: "extra" | "note"): string {
	canvasIdSeq += 1;
	return `${prefix}-${Date.now()}-${canvasIdSeq}`;
}

function formatFrameSize(frame: Pick<CanvasFrame, "width" | "height">): string {
	return `${Math.round(frame.width / LOGICAL_PER_WORLD)} × ${Math.round(frame.height / LOGICAL_PER_WORLD)}`;
}

function sparkIcon() {
	return (
		<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
			<path d="M5 3v4M3 5h4M6 17v4M4 19h4M13 3l2.5 6.5L22 12l-6.5 2.5L13 21l-2.5-6.5L4 12l6.5-2.5L13 3z" strokeLinecap="round" strokeLinejoin="round" />
		</svg>
	);
}

function playIcon() {
	return (
		<svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor" aria-hidden="true">
			<path d="M7 4.5v15l12-7.5z" />
		</svg>
	);
}

function sizeGlyph() {
	return (
		<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
			<path d="M4 9V4h5M20 15v5h-5M4 4l6 6M20 20l-6-6" />
		</svg>
	);
}


function NoteComposer({
	placeholder,
	submitLabel,
	onSubmit,
	onCancel,
}: {
	placeholder: string;
	submitLabel: string;
	onSubmit: (text: string) => void;
	onCancel: () => void;
}) {
	const [text, setText] = useState("");
	const textareaRef = useRef<HTMLTextAreaElement>(null);
	useEffect(() => {
		textareaRef.current?.focus();
	}, []);
	const submit = () => {
		const trimmed = text.trim();
		if (!trimmed) {
			onCancel();
			return;
		}
		onSubmit(trimmed);
		setText("");
	};
	return (
		<form
			className="firn-note-composer"
			onSubmit={(event) => {
				event.preventDefault();
				submit();
			}}
			onClick={(event) => event.stopPropagation()}
			onPointerDown={(event) => event.stopPropagation()}
		>
			<textarea
				ref={textareaRef}
				value={text}
				rows={2}
				placeholder={placeholder}
				onChange={(event) => setText(event.target.value)}
				onKeyDown={(event) => {
					if (event.key === "Escape") {
						event.preventDefault();
						onCancel();
					}
					if (event.key === "Enter" && !event.shiftKey) {
						event.preventDefault();
						submit();
					}
				}}
			/>
			<div className="firn-note-composer__foot">
				<button type="submit" disabled={text.trim().length === 0}>
					{submitLabel}
				</button>
			</div>
		</form>
	);
}

function DesignView() {
	const t = useTr();
	const [doc, setDoc] = useState<EditorDoc>(INITIAL_DOC);
	const [selectedId, setSelectedId] = useState<string | null>("today");
	const [renamingId, setRenamingId] = useState<string | null>(null);
	const [renameValue, setRenameValue] = useState("");
	const [mode, setMode] = useState<DesignMode>("design");
	const [tool, setTool] = useState<CanvasTool>("select");
	const [notesVisible, setNotesVisible] = useState(true);
	const [zoom, setZoom] = useState(BASE_ZOOM);
	const [pan, setPan] = useState({ x: 0, y: 0 });
	const [palette, setPalette] = useState<(typeof PALETTES)[number]["name"]>("Firn Dusk");
	const [swatchesOpen, setSwatchesOpen] = useState(false);
	const [historyOpen, setHistoryOpen] = useState(false);
	const [toast, setToast] = useState<string | null>(null);
	const [pickedRun, setPickedRun] = useState<string | null>(null);
	const [undoStack, setUndoStack] = useState<EditorDoc[]>([]);
	const [redoStack, setRedoStack] = useState<EditorDoc[]>([]);
	const [dragging, setDragging] = useState(false);
	const [noteDraft, setNoteDraft] = useState<NoteDraft | null>(null);
	const [openNoteId, setOpenNoteId] = useState<string | null>(null);
	const [processingNoteId, setProcessingNoteId] = useState<string | null>(null);
	const [celebratingNoteId, setCelebratingNoteId] = useState<string | null>(null);
	const [newFrameId, setNewFrameId] = useState<string | null>(null);
	const [frameMenuId, setFrameMenuId] = useState<string | null>(null);
	const [frameAskId, setFrameAskId] = useState<string | null>(null);
	const [sizeMenuId, setSizeMenuId] = useState<string | null>(null);
	const [pagesOpen, setPagesOpen] = useState(false);
	const [contextMenu, setContextMenu] = useState<{ frameId: string; x: number; y: number } | null>(null);
	const [interactFrame, setInteractFrame] = useState("today");
	const [interactStageSize, setInteractStageSize] = useState({ width: 0, height: 0 });
	const [interactNav, setInteractNav] = useState<{ stack: string[]; index: number; reload: number }>({
		stack: ["today"],
		index: 0,
		reload: 0,
	});
	const rootRef = useRef<HTMLDivElement>(null);
	const stageRef = useRef<HTMLDivElement>(null);
	const pagesRef = useRef<HTMLDivElement>(null);
	const pagesButtonRef = useRef<HTMLButtonElement>(null);
	const pagesMenuRef = useRef<HTMLDivElement>(null);
	const interactStageRef = useRef<HTMLDivElement>(null);
	const contextMenuRef = useRef<HTMLDivElement>(null);
	const replyTimersRef = useRef<Record<string, number[]>>({});
	const docRef = useRef(doc);
	docRef.current = doc;
	const zoomRef = useRef(zoom);
	zoomRef.current = zoom;
	const panRef = useRef(pan);
	panRef.current = pan;

	useEffect(() => {
		if (!toast) return;
		const timer = window.setTimeout(() => setToast(null), 1800);
		return () => window.clearTimeout(timer);
	}, [toast]);

	useEffect(() => {
		return () => {
			for (const timers of Object.values(replyTimersRef.current)) {
				for (const timer of timers) window.clearTimeout(timer);
			}
		};
	}, []);

	useEffect(() => {
		if (!pagesOpen) return;
		const onDown = (event: PointerEvent) => {
			if (!pagesRef.current?.contains(event.target as Node)) setPagesOpen(false);
		};
		const onKey = (event: KeyboardEvent) => {
			if (event.key === "Escape") {
				setPagesOpen(false);
				pagesButtonRef.current?.focus();
			}
		};
		window.addEventListener("pointerdown", onDown, true);
		window.addEventListener("keydown", onKey, true);
		const menu = pagesMenuRef.current;
		const options = menu ? Array.from(menu.querySelectorAll<HTMLButtonElement>(".host-interact__page-option")) : [];
		const active = options.find((option) => option.getAttribute("aria-selected") === "true") ?? options[0];
		active?.focus();
		return () => {
			window.removeEventListener("pointerdown", onDown, true);
			window.removeEventListener("keydown", onKey, true);
		};
	}, [pagesOpen]);

	useEffect(() => {
		if (!contextMenu) return;
		const onDown = (event: PointerEvent) => {
			if (!contextMenuRef.current?.contains(event.target as Node)) setContextMenu(null);
		};
		const onKey = (event: KeyboardEvent) => {
			if (event.key === "Escape") setContextMenu(null);
		};
		const onWheel = () => setContextMenu(null);
		window.addEventListener("pointerdown", onDown, true);
		window.addEventListener("keydown", onKey, true);
		window.addEventListener("wheel", onWheel, true);
		return () => {
			window.removeEventListener("pointerdown", onDown, true);
			window.removeEventListener("keydown", onKey, true);
			window.removeEventListener("wheel", onWheel, true);
		};
	}, [contextMenu]);

	useEffect(() => {
		if (mode !== "interact") return;
		const element = interactStageRef.current;
		if (!element) return;
		const measure = () => setInteractStageSize({ width: element.clientWidth, height: element.clientHeight });
		measure();
		if (typeof ResizeObserver === "undefined") return;
		const observer = new ResizeObserver(measure);
		observer.observe(element);
		return () => observer.disconnect();
	}, [mode]);

	const showToast = (message: string) => setToast(t(message));

	const commit = (next: EditorDoc): void => {
		setUndoStack((stack) => [...stack.slice(-29), docRef.current]);
		setRedoStack([]);
		setDoc(next);
	};

	const scale = zoom / BASE_ZOOM;

	const toWorld = (clientX: number, clientY: number): { x: number; y: number } => {
		const rect = stageRef.current?.getBoundingClientRect();
		if (!rect) return { x: 60, y: 90 };
		return {
			x: Math.round((clientX - rect.left - pan.x) / scale),
			y: Math.round((clientY - rect.top - pan.y) / scale),
		};
	};

	const changeZoom = (nextZoom: number): void => {
		const clamped = Math.min(84, Math.max(24, nextZoom));
		const stage = stageRef.current;
		const prev = zoomRef.current;
		if (stage && clamped !== prev) {
			const rect = stage.getBoundingClientRect();
			const ratio = clamped / prev;
			const currentPan = panRef.current;
			setPan({
				x: rect.width / 2 - (rect.width / 2 - currentPan.x) * ratio,
				y: rect.height / 2 - (rect.height / 2 - currentPan.y) * ratio,
			});
		}
		setZoom(clamped);
	};

	const frameAt = (point: { x: number; y: number }): CanvasFrame | null => {
		return (
			[...docRef.current.frames]
				.reverse()
				.find(
					(frame) =>
						point.x >= frame.x &&
						point.x <= frame.x + frame.width &&
						point.y >= frame.y &&
						point.y <= frame.y + frame.height,
				) ?? null
		);
	};

	const addDraft = (clientX: number, clientY: number): void => {
		const position = toWorld(clientX, clientY);
		setNoteDraft(position);
		setOpenNoteId(null);
	};

	const startAgentReply = (id: string, delay = 450): void => {
		const existing = replyTimersRef.current[id];
		if (existing) for (const timer of existing) window.clearTimeout(timer);
		const enterTimer = window.setTimeout(() => {
			setProcessingNoteId(id);
			const replyTimer = window.setTimeout(() => {
				const snapshot = docRef.current;
				const reply = t("已按备注调整：新雪数字放大到 176px，单位缩到右上角。");
				setUndoStack((stack) => [...stack.slice(-29), snapshot]);
				setRedoStack([]);
				setDoc((prev) => ({
					...prev,
					notes: prev.notes.map((note) =>
						note.id === id
							? { ...note, messages: [...note.messages, { author: "agent", text: reply }] }
							: note,
					),
				}));
				setProcessingNoteId(null);
				setCelebratingNoteId(id);
				window.setTimeout(() => setCelebratingNoteId(null), 900);
				showToast("Astravia 已完成这条备注");
			}, 950);
			replyTimersRef.current[id] = [replyTimer];
		}, delay);
		replyTimersRef.current[id] = [enterTimer];
	};

	const createNote = (text: string): void => {
		if (!noteDraft) return;
		const id = nextCanvasId("note");
		const note: CanvasNote = {
			id,
			x: noteDraft.x,
			y: noteDraft.y,
			messages: [{ author: "user", text }],
		};
		commit({ ...docRef.current, notes: [...docRef.current.notes, note] });
		setNoteDraft(null);
		setOpenNoteId(id);
		showToast("备注卡片已生成");
		startAgentReply(id);
	};

	const createNoteFromDrawer = (text: string): void => {
		const id = nextCanvasId("note");
		const firstFrame = docRef.current.frames[0];
		const rect = stageRef.current?.getBoundingClientRect();
		const currentScale = zoomRef.current / BASE_ZOOM;
		const currentPan = panRef.current;
		const viewLeft = rect ? -currentPan.x / currentScale : 0;
		const viewTop = rect ? -currentPan.y / currentScale : 0;
		const viewWidth = rect ? rect.width / currentScale : 560;
		const viewHeight = rect ? rect.height / currentScale : 600;
		const anchoredX = firstFrame ? firstFrame.x + firstFrame.width - 24 : viewLeft + viewWidth * 0.35;
		const anchoredY = firstFrame ? firstFrame.y + 24 : viewTop + viewHeight * 0.25;
		const note: CanvasNote = {
			id,
			x: Math.round(Math.max(viewLeft + 20, Math.min(anchoredX, viewLeft + viewWidth - 24))),
			y: Math.round(Math.max(viewTop + 30, Math.min(anchoredY, viewTop + viewHeight - 40))),
			messages: [{ author: "user", text }],
		};
		commit({ ...docRef.current, notes: [...docRef.current.notes, note] });
		setNotesVisible(true);
		setOpenNoteId(id);
		setTool("select");
		showToast("备注卡片已生成");
		startAgentReply(id);
	};

	const appendNoteMessage = (id: string, text: string): void => {
		commit({
			...docRef.current,
			notes: docRef.current.notes.map((note) =>
				note.id === id ? { ...note, messages: [...note.messages, { author: "user", text }] } : note,
			),
		});
		startAgentReply(id);
	};

	const removeNote = (id: string): void => {
		const timers = replyTimersRef.current[id];
		if (timers) for (const timer of timers) window.clearTimeout(timer);
		commit({ ...docRef.current, notes: docRef.current.notes.filter((note) => note.id !== id) });
		if (openNoteId === id) setOpenNoteId(null);
	};

	const handoffNote = (id: string): void => {
		if (processingNoteId) return;
		startAgentReply(id, 0);
	};

	const addFrameAt = (desiredCenter?: { x: number; y: number }): void => {
		const id = nextCanvasId("extra");
		const rect = stageRef.current?.getBoundingClientRect();
		const currentScale = zoomRef.current / BASE_ZOOM;
		const currentPan = panRef.current;
		const center =
			desiredCenter ??
			(rect
				? {
						x: (rect.width / 2 - currentPan.x) / currentScale,
						y: (rect.height / 2 - currentPan.y) / currentScale,
					}
				: { x: 60, y: 90 });
		const size = DEFAULT_FRAME_SIZE;
		const at = placeNewFrame(size, center, docRef.current.frames, FRAME_GAP_WORLD);
		const frame: CanvasFrame = {
			id,
			kind: "blank",
			title: "新画框",
			x: at.x,
			y: at.y,
			width: size.width,
			height: size.height,
		};
		commit({ ...docRef.current, frames: [...docRef.current.frames, frame] });
		setSelectedId(id);
		setFrameMenuId(id);
		setContextMenu(null);
		setTool("select");
		setNoteDraft(null);
		setNewFrameId(id);
		const stage = stageRef.current;
		if (stage && stage.clientWidth > 0 && stage.clientHeight > 0) {
			setPan(
				panToReveal(
					currentPan,
					frame,
					{ width: stage.clientWidth, height: stage.clientHeight },
					currentScale,
					{ top: 44, right: 14, bottom: 62, left: 14 },
				),
			);
		}
		window.setTimeout(() => setNewFrameId((current) => (current === id ? null : current)), 1300);
		showToast("已新建画框");
	};

	const addFrame = (clientX?: number, clientY?: number): void => {
		addFrameAt(
			clientX === undefined || clientY === undefined ? undefined : toWorld(clientX, clientY),
		);
	};

	const selectFrame = (id: string): void => {
		setSelectedId(id);
		setFrameMenuId(id);
		setFrameAskId(null);
		setSizeMenuId(null);
		setContextMenu(null);
	};

	const addDemoFrame = (): void => {
		addFrameAt();
	};

	const createFrameNote = (frame: CanvasFrame, text: string): void => {
		const id = nextCanvasId("note");
		const note: CanvasNote = {
			id,
			x: Math.round(frame.x + frame.width - 24),
			y: Math.round(frame.y + 24),
			messages: [{ author: "user", text }],
		};
		commit({ ...docRef.current, notes: [...docRef.current.notes, note] });
		setNotesVisible(true);
		setOpenNoteId(id);
		setFrameAskId(null);
		showToast("备注卡片已生成");
		startAgentReply(id);
	};

	const applyFrameSize = (frame: CanvasFrame, logicalWidth: number, logicalHeight: number): void => {
		commit({
			...docRef.current,
			frames: docRef.current.frames.map((item) =>
				item.id === frame.id
					? {
							...item,
							width: Math.round(logicalWidth * LOGICAL_PER_WORLD),
							height: Math.round(logicalHeight * LOGICAL_PER_WORLD),
							expanded: false,
							baseHeight: undefined,
						}
					: item,
			),
		});
	};

	const toggleExpanded = (frame: CanvasFrame): void => {
		const nextFrames = docRef.current.frames.map((item) => {
			if (item.id !== frame.id) return item;
			if (item.expanded) {
				const restored = item.baseHeight ?? Math.round(item.height / 1.5);
				return { ...item, height: restored, expanded: false, baseHeight: undefined };
			}
			return {
				...item,
				baseHeight: item.height,
				height: expandedHeight(item.height),
				expanded: true,
			};
		});
		commit({ ...docRef.current, frames: nextFrames });
		setFrameAskId(null);
		setSizeMenuId(null);
		showToast(frame.expanded ? "已收起画框" : "已展开画框");
	};

	const removeFrame = (id: string): void => {
		const frames = docRef.current.frames;
		const index = frames.findIndex((frame) => frame.id === id);
		if (index < 0) return;
		const next = frames.filter((frame) => frame.id !== id);
		commit({ ...docRef.current, frames: next });
		setSelectedId((current) => {
			if (current !== id) return current;
			return (next[index] ?? next[index - 1])?.id ?? null;
		});
		setFrameMenuId(null);
		setFrameAskId(null);
		setSizeMenuId(null);
		setContextMenu(null);
		showToast("已删除画框");
	};

	const openContextMenu = (event: React.MouseEvent<HTMLElement>, frame: CanvasFrame): void => {
		event.preventDefault();
		event.stopPropagation();
		if (mode === "interact") return;
		const rect = rootRef.current?.getBoundingClientRect();
		const rawX = event.clientX - (rect?.left ?? 0);
		const rawY = event.clientY - (rect?.top ?? 0);
		const maxX = Math.max(8, (rect?.width ?? 0) - 196);
		const maxY = Math.max(8, (rect?.height ?? 0) - 248);
		setContextMenu({
			frameId: frame.id,
			x: Math.max(8, Math.min(Math.round(rawX), maxX)),
			y: Math.max(8, Math.min(Math.round(rawY), maxY)),
		});
		setSelectedId(frame.id);
		setFrameMenuId(null);
		setFrameAskId(null);
		setSizeMenuId(null);
		setNoteDraft(null);
	};

	const undo = (): void => {
		const prev = undoStack[undoStack.length - 1];
		if (!prev) return;
		setRedoStack((stack) => [...stack, docRef.current]);
		setUndoStack((stack) => stack.slice(0, -1));
		setDoc(prev);
		setSelectedId((current) =>
			current && !prev.frames.some((frame) => frame.id === current) ? (prev.frames[0]?.id ?? null) : current,
		);
		setOpenNoteId((current) => (current && !prev.notes.some((note) => note.id === current) ? null : current));
		showToast("已撤销");
	};

	const redo = (): void => {
		const next = redoStack[redoStack.length - 1];
		if (!next) return;
		setUndoStack((stack) => [...stack, docRef.current]);
		setRedoStack((stack) => stack.slice(0, -1));
		setDoc(next);
		showToast("已重做");
	};

	const startMove = (event: React.PointerEvent<HTMLElement>, frame: CanvasFrame): void => {
		if (mode === "interact" || tool !== "select" || renamingId) return;
		const target = event.target as HTMLElement;
		if (target.closest(".firn-frame__handle, .host-design__frame, .firn-note")) return;
		if (event.button !== 0) return;
		event.stopPropagation();
		setSelectedId(frame.id);
		const origin = docRef.current;
		const startX = event.clientX;
		const startY = event.clientY;
		const currentScale = zoomRef.current / BASE_ZOOM;
		let moved = false;
		setDragging(true);
		const onMove = (moveEvent: PointerEvent) => {
			const dx = (moveEvent.clientX - startX) / currentScale;
			const dy = (moveEvent.clientY - startY) / currentScale;
			if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) moved = true;
			setDoc((prev) => ({
				...prev,
				frames: prev.frames.map((item) =>
					item.id === frame.id
						? { ...item, x: Math.round(frame.x + dx), y: Math.round(frame.y + dy) }
						: item,
				),
			}));
		};
		const onUp = () => {
			window.removeEventListener("pointermove", onMove);
			window.removeEventListener("pointerup", onUp);
			setDragging(false);
			if (moved) {
				setUndoStack((stack) => [...stack.slice(-29), origin]);
				setRedoStack([]);
			}
		};
		window.addEventListener("pointermove", onMove);
		window.addEventListener("pointerup", onUp);
	};

	const startResize = (event: React.PointerEvent<HTMLElement>, frame: CanvasFrame, edge: ResizeEdge): void => {
		if (mode === "interact" || tool !== "select") return;
		event.stopPropagation();
		event.preventDefault();
		setSelectedId(frame.id);
		const origin = docRef.current;
		const startX = event.clientX;
		const startY = event.clientY;
		const currentScale = zoomRef.current / BASE_ZOOM;
		const min = MIN_SIZE[frame.kind];
		let moved = false;
		setDragging(true);
		const onMove = (moveEvent: PointerEvent) => {
			const dx = (moveEvent.clientX - startX) / currentScale;
			const dy = (moveEvent.clientY - startY) / currentScale;
			if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) moved = true;
			let { x, y, width, height } = frame;
			if (edge.includes("e")) width = Math.max(min.width, frame.width + dx);
			if (edge.includes("w")) {
				width = Math.max(min.width, frame.width - dx);
				x = frame.x + (frame.width - width);
			}
			if (edge.includes("s")) height = Math.max(min.height, frame.height + dy);
			if (edge.includes("n")) {
				height = Math.max(min.height, frame.height - dy);
				y = frame.y + (frame.height - height);
			}
			setDoc((prev) => ({
				...prev,
				frames: prev.frames.map((item) =>
					item.id === frame.id
						? { ...item, x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height) }
						: item,
				),
			}));
		};
		const onUp = () => {
			window.removeEventListener("pointermove", onMove);
			window.removeEventListener("pointerup", onUp);
			setDragging(false);
			if (moved) {
				setUndoStack((stack) => [...stack.slice(-29), origin]);
				setRedoStack([]);
			}
		};
		window.addEventListener("pointermove", onMove);
		window.addEventListener("pointerup", onUp);
	};

	const startPan = (event: React.PointerEvent<HTMLDivElement>): void => {
		if (tool !== "hand") return;
		if ((event.target as HTMLElement).closest(".host-design__toolbar, .firn-note-panel, .firn-note-pin")) return;
		const startX = event.clientX;
		const startY = event.clientY;
		const origin = { ...panRef.current };
		setDragging(true);
		const onMove = (moveEvent: PointerEvent) => {
			setPan({
				x: origin.x + (moveEvent.clientX - startX),
				y: origin.y + (moveEvent.clientY - startY),
			});
		};
		const onUp = () => {
			window.removeEventListener("pointermove", onMove);
			window.removeEventListener("pointerup", onUp);
			setDragging(false);
		};
		window.addEventListener("pointermove", onMove);
		window.addEventListener("pointerup", onUp);
	};

	const handleStageClick = (event: React.MouseEvent<HTMLDivElement>): void => {
		const target = event.target as HTMLElement;
		if (target.closest(".host-design__toolbar, .host-design__popover, .firn-note-panel, .firn-context-menu")) return;
		setContextMenu(null);
		if (noteDraft) {
			setNoteDraft(null);
			return;
		}
		if (tool === "frame") {
			addFrame(event.clientX, event.clientY);
			return;
		}
		if (target.closest(".firn-frame, .firn-note-pin, .firn-frame-menu")) return;
		setFrameMenuId(null);
		setFrameAskId(null);
		setSizeMenuId(null);
		if (tool === "note") {
			addDraft(event.clientX, event.clientY);
		}
	};

	const beginRename = (frame: CanvasFrame): void => {
		setRenamingId(frame.id);
		setRenameValue(frame.title);
	};

	const commitRename = (): void => {
		if (!renamingId) return;
		const value = renameValue.trim();
		const target = docRef.current.frames.find((frame) => frame.id === renamingId);
		if (target && value && value !== target.title) {
			commit({
				...docRef.current,
				frames: docRef.current.frames.map((frame) =>
					frame.id === renamingId ? { ...frame, title: value } : frame,
				),
			});
		}
		setRenamingId(null);
	};

	const pathOf = (id: string): string => {
		if (id === "home") return "/";
		if (id === "today") return "/today";
		if (id === "runs") return "/runs";
		if (id === "watch") return "/watch";
		if (id.startsWith("extra-")) return "/new-frame";
		return `/${id}`;
	};

	const enterInteraction = (id?: string): void => {
		const target = id ?? selectedId ?? "home";
		setFrameMenuId(null);
		setFrameAskId(null);
		setSizeMenuId(null);
		setMode("interact");
		setInteractFrame(target);
		setInteractNav({ stack: [target], index: 0, reload: 0 });
		showToast("已切到交互模式");
	};

	const navigateInteraction = (id: string): void => {
		setInteractFrame(id);
		setInteractNav((prev) => {
			const stack = [...prev.stack.slice(0, prev.index + 1), id];
			return { stack, index: stack.length - 1, reload: prev.reload };
		});
	};

	const moveInteraction = (delta: number): void => {
		setInteractNav((prev) => {
			const index = Math.min(prev.stack.length - 1, Math.max(0, prev.index + delta));
			if (index === prev.index) return prev;
			setInteractFrame(prev.stack[index]);
			return { ...prev, index };
		});
	};

	const reloadInteraction = (): void => {
		setInteractNav((prev) => ({ ...prev, reload: prev.reload + 1 }));
		showToast("已刷新交互预览");
	};

	const interactAction = (label: string): void => {
		if (label === t("今日雪况")) {
			navigateInteraction("today");
			return;
		}
		if (label === t("雪道")) {
			navigateInteraction("runs");
			return;
		}
		if (label === t("手表")) {
			navigateInteraction("watch");
			return;
		}
		if (label === t("今天去哪座山")) {
			navigateInteraction("today");
			return;
		}
		showToast(`${t("交互预览")} · ${label}`);
	};

	const pickRun = (name: string): void => {
		setPickedRun(name);
		setSelectedId("runs");
		if (mode === "interact") showToast(t("已选择 {name}").replace("{name}", name));
	};

	const paletteColors = PALETTES.find((item) => item.name === palette)?.colors ?? PALETTES[0].colors;
	const frameStyle = {
		"--firn-hot": paletteColors[1],
		"--firn-sky": paletteColors[0],
	} as CSSProperties;

	const renderFrameBody = (frame: CanvasFrame) => {
		if (frame.kind === "today") {
			return (
				<FirnTodayFrame
					onCta={() => {
						if (mode === "interact") navigateInteraction("runs");
						else setSelectedId("today");
					}}
				/>
			);
		}
		if (frame.kind === "runs") return <FirnRunsFrame pickedRun={pickedRun} onPickRun={pickRun} />;
		if (frame.kind === "watch") return <FirnWatchFrame />;
		if (frame.kind === "home") {
			return (
				<FirnHomeFrame
					onAction={(label) => {
						if (mode === "interact") interactAction(label);
						else setSelectedId("home");
					}}
				/>
			);
		}
		return (
			<div className="firn-blank" aria-label={t("新画框")}>
				<span>{t("新画框")}</span>
			</div>
		);
	};

	const activeFrame = doc.frames.find((frame) => frame.id === interactFrame) ?? doc.frames.find((frame) => frame.id === "home") ?? doc.frames[0];
	const interactDevice =
		activeFrame?.kind === "today" || activeFrame?.kind === "runs"
			? "mobile"
			: activeFrame?.kind === "watch"
				? "watch"
				: activeFrame?.kind === "blank"
					? activeFrame.width <= activeFrame.height
						? "mobile"
						: "desktop"
					: "desktop";
	const activeShell = activeFrame ? previewShellFor(interactDevice, activeFrame) : null;
	const interactFit =
		activeShell && interactStageSize.width > 0 && interactStageSize.height > 0
			? fitScale(interactStageSize, activeShell.outer, 24)
			: 1;

	const modeToggle = (
		<HostButtonGroup
			ariaLabel={t("设计模式")}
			className="host-design__modes"
			itemClassName="host-design__mode"
			items={[
				{
					key: "design",
					label: t("设计"),
					active: mode === "design",
					onClick: () => setMode("design"),
				},
				{
					key: "interact",
					label: t("交互"),
					active: mode === "interact",
					onClick: () => enterInteraction(),
				},
			]}
		/>
	);

	const pendingNotes = doc.notes.filter(
		(note) => note.messages[note.messages.length - 1]?.author !== "agent",
	);

	const openNote = openNoteId ? doc.notes.find((note) => note.id === openNoteId) : undefined;
	const draftFrame = noteDraft ? frameAt(noteDraft) : null;
	const draftLabel = draftFrame ? t(draftFrame.title) : t("画布备注");

	return (
		<div
			ref={rootRef}
			className={[
				"host-design",
				mode === "interact" ? "is-interact" : "",
				dragging ? "is-dragging" : "",
			]
				.filter(Boolean)
				.join(" ")}
			style={frameStyle}
		>
			{mode === "interact" ? (
				<div className="host-interact">
					<div className="host-interact__bar">
						<div className="host-interact__route">
							<button
								className="host-design__tool"
								type="button"
								aria-label={t("后退")}
								disabled={interactNav.index <= 0}
								onClick={() => moveInteraction(-1)}
							>
								<CanvasGlyph name="back" />
							</button>
							<span className="host-interact__sep" aria-hidden="true" />
							<button
								className="host-design__tool"
								type="button"
								aria-label={t("前进")}
								disabled={interactNav.index >= interactNav.stack.length - 1}
								onClick={() => moveInteraction(1)}
							>
								<CanvasGlyph name="forward" />
							</button>
							<span className="host-interact__sep" aria-hidden="true" />
							<button className="host-design__tool" type="button" aria-label={t("刷新")} onClick={reloadInteraction}>
								<CanvasGlyph name="reload" />
							</button>
							<span className="host-interact__sep" aria-hidden="true" />
							<button
								className="host-design__tool"
								type="button"
								aria-label={t("首页")}
								onClick={() => navigateInteraction("home")}
							>
								<CanvasGlyph name="home" />
							</button>
							<span className="host-interact__sep" aria-hidden="true" />
							<span className="host-interact__path" title={pathOf(interactFrame)}>
								{pathOf(interactFrame)}
							</span>
							<div className="host-interact__pages-wrap" ref={pagesRef}>
								<button
									ref={pagesButtonRef}
									className="host-interact__pages"
									type="button"
									aria-haspopup="listbox"
									aria-expanded={pagesOpen}
									aria-label={t("页面")}
									onKeyDown={(event) => {
										if (event.key === "ArrowDown" || event.key === "ArrowUp") {
											event.preventDefault();
											setPagesOpen(true);
										}
									}}
									onClick={() => setPagesOpen((open) => !open)}
								>
									<span>{activeFrame ? t(activeFrame.title) : t("页面")}</span>
									<ChevronDown size={13} aria-hidden="true" />
								</button>
								{pagesOpen ? (
									<div
										ref={pagesMenuRef}
										className="host-interact__pages-menu"
										role="listbox"
										aria-label={t("页面")}
										onKeyDown={(event) => {
											const menu = pagesMenuRef.current;
											if (!menu) return;
											const options = Array.from(
												menu.querySelectorAll<HTMLButtonElement>(".host-interact__page-option"),
											);
											const current = options.indexOf(document.activeElement as HTMLButtonElement);
											let next: number | null = null;
											if (event.key === "ArrowDown") next = (current + 1) % options.length;
											else if (event.key === "ArrowUp") next = (current - 1 + options.length) % options.length;
											else if (event.key === "Home") next = 0;
											else if (event.key === "End") next = options.length - 1;
											if (next !== null) {
												event.preventDefault();
												options[next]?.focus();
											}
										}}
									>
										{doc.frames.map((frame) => {
											const active = frame.id === interactFrame;
											return (
												<button
													key={frame.id}
													className={
														active
															? "host-interact__page-option is-active"
															: "host-interact__page-option"
													}
													type="button"
													role="option"
													aria-selected={active}
													tabIndex={active ? 0 : -1}
													onClick={() => {
														navigateInteraction(frame.id);
														setPagesOpen(false);
														pagesButtonRef.current?.focus();
													}}
												>
													<span className="host-interact__page-label">{t(frame.title)}</span>
													{active ? (
														<span className="host-interact__page-check" aria-hidden="true">
															<CanvasGlyph name="check" />
														</span>
													) : null}
												</button>
											);
										})}
									</div>
								) : null}
							</div>
						</div>
						<div className="host-interact__actions">
							<div className="host-design__glass">
								<button
									className="host-design__tool-btn"
									type="button"
									aria-label={t("切换设备")}
									onClick={() => showToast("跟随设计稿设备")}
								>
									<CanvasGlyph name={interactDevice === "desktop" ? "device-desktop" : "device-mobile"} />
								</button>
								<button
									className="host-design__tool-btn"
									type="button"
									aria-label={t("在新窗口打开")}
									onClick={() => showToast("已在新窗口打开预览")}
								>
									<CanvasGlyph name="external" />
								</button>
							</div>
							{modeToggle}
						</div>
					</div>
					<div className="host-interact__stage" ref={interactStageRef}>
						<div
							className="host-interact__glow"
							style={{
								background: `radial-gradient(60% 70% at 50% 100%, color-mix(in srgb, ${paletteColors[1]} 32%, transparent), transparent 75%)`,
							}}
						/>
						{activeFrame && activeShell ? (
							<div
								className="host-interact__viewport"
								style={{
									width: activeShell.outer.width * interactFit,
									height: activeShell.outer.height * interactFit,
								}}
							>
								<div
									className="host-interact__scale"
									style={{
										width: activeShell.outer.width,
										height: activeShell.outer.height,
										transform: `scale(${interactFit.toFixed(4)})`,
									}}
								>
									<div
										key={`${interactFrame}-${interactNav.reload}`}
										className={`host-interact__device is-${interactDevice}`}
										style={{
											width: activeShell.outer.width,
											height: activeShell.outer.height,
											borderRadius: activeShell.outerRadius,
										}}
									>
										{interactDevice === "mobile" ? (
											<span className="host-interact__island" aria-hidden="true" />
										) : null}
										{interactDevice === "watch" ? (
											<span className="host-interact__crown" aria-hidden="true" />
										) : null}
										<div
											className="host-interact__screen"
											style={{
												width: activeShell.screen.width,
												height: activeShell.screen.height,
												borderRadius: activeShell.screenRadius,
											}}
										>
											<div
												className="host-interact__mock"
												style={{
													width: activeFrame.width,
													height: activeFrame.height,
													transform: `scale(${activeShell.contentScale.toFixed(4)})`,
												}}
											>
												<div className="host-interact__content" key={interactNav.reload}>
													{renderFrameBody(activeFrame)}
												</div>
											</div>
										</div>
									</div>
								</div>
							</div>
						) : null}
					</div>
					{toast ? (
						<div className="host-design__toast" role="status">
							{toast}
						</div>
					) : null}
				</div>
			) : (
				<>
					<div
						className="host-design__top"
						onPointerDown={() => {
							if (noteDraft) setNoteDraft(null);
						}}
					>
						<span className="host-design__file">
							firn.astd
							<ChevronDown size={11} aria-hidden="true" />
						</span>
						<div className="host-design__tools">
							<div className="host-design__glass">
								<button
									className={historyOpen ? "host-design__tool-btn is-active" : "host-design__tool-btn"}
									type="button"
									aria-label={t("版本历史")}
									aria-expanded={historyOpen}
									onClick={() => {
										setHistoryOpen((open) => !open);
										setSwatchesOpen(false);
									}}
								>
									<CanvasGlyph name="history" />
								</button>
								<button
									className="host-design__tool-btn"
									type="button"
									aria-label={t("导出")}
									onClick={() => showToast("已导出 firn.astd")}
								>
									<CanvasGlyph name="download" />
								</button>
							</div>
							{modeToggle}
						</div>
					</div>

					{historyOpen ? (
						<div className="host-design__popover host-design__popover--history" role="region" aria-label={t("版本历史")}>
							<strong>{t("版本历史")}</strong>
							<ul>
								<li>
									<i />
									<span>{t("调整今日雪况字号")}</span>
									<small>v3</small>
								</li>
								<li>
									<i />
									<span>{t("新建画框")}</span>
									<small>v2</small>
								</li>
								<li>
									<i />
									<span>{t("官网首页")}</span>
									<small>v1</small>
								</li>
							</ul>
						</div>
					) : null}

					{swatchesOpen ? (
						<div className="host-design__popover host-design__popover--swatches" role="region" aria-label={t("设计体系")}>
							<strong>{t("设计体系")}</strong>
							{PALETTES.map((item) => (
								<button
									key={item.name}
									className={palette === item.name ? "host-design__swatch is-active" : "host-design__swatch"}
									type="button"
									onClick={() => {
										setPalette(item.name);
										showToast(`${t("设计体系")} · ${item.name}`);
									}}
								>
									<span>
										{item.colors.map((color) => (
											<i key={color} style={{ background: color }} />
										))}
									</span>
									{item.name}
								</button>
							))}
						</div>
					) : null}

					<div
						className={`host-design__canvas is-${selectedId ?? "none"}`}
						data-tool={tool}
						onWheel={(event) => {
							if (!event.ctrlKey && !event.metaKey) return;
							event.preventDefault();
							changeZoom(zoomRef.current + (event.deltaY < 0 ? 10 : -10));
						}}
					>
						{tool === "note" && notesVisible ? (
							<aside
								className="firn-notes-drawer"
								aria-label={t("备注")}
								onClick={(event) => event.stopPropagation()}
								onPointerDown={(event) => event.stopPropagation()}
							>
								<header className="firn-notes-drawer__head">
									<strong>{t("备注")}</strong>
									{pendingNotes.length > 0 ? (
										<span className="firn-notes-drawer__count">{pendingNotes.length}</span>
									) : null}
									<span className="firn-notes-drawer__spacer" />
									<button
										className="firn-note-panel__icon"
										type="button"
										aria-label={t("关闭")}
										onClick={() => {
											setTool("select");
											setNoteDraft(null);
											setOpenNoteId(null);
										}}
									>
										×
									</button>
								</header>
								<div className="firn-notes-drawer__list">
									{doc.notes.length === 0 ? (
										<p className="firn-notes-drawer__empty">{t("点击画布或在这里输入备注")}</p>
									) : (
										doc.notes.map((note) => {
											const resolved = note.messages[note.messages.length - 1]?.author === "agent";
											const number = pendingNotes.findIndex((item) => item.id === note.id) + 1;
											return (
												<button
													key={note.id}
													className={
														openNoteId === note.id
															? "firn-notes-drawer__item is-active"
															: "firn-notes-drawer__item"
													}
													type="button"
													onClick={() => {
														setNotesVisible(true);
														setOpenNoteId(note.id);
													}}
												>
													<span
														className={
															resolved
																? "firn-notes-drawer__pin is-resolved"
																: "firn-notes-drawer__pin"
														}
													>
														{resolved ? "M" : number}
													</span>
													<span className="firn-notes-drawer__body">
														<span className="firn-notes-drawer__text">
															{t(note.messages[0]?.text ?? "")}
														</span>
														<span className="firn-notes-drawer__meta">
															{resolved ? t("已处理") : t("待处理")}
														</span>
													</span>
												</button>
											);
										})
									)}
								</div>
								<div className="firn-notes-drawer__composer">
									<NoteComposer
										placeholder={t("输入备注，例如：新雪数字再大一点")}
										submitLabel={t("发送")}
										onSubmit={createNoteFromDrawer}
										onCancel={() => {
											setTool("select");
											setNoteDraft(null);
										}}
									/>
								</div>
							</aside>
						) : null}

						<div
							ref={stageRef}
							className="host-design__stage"
							onClick={handleStageClick}
							onPointerDownCapture={(event) => {
								if (noteDraft && !(event.target as HTMLElement).closest(".firn-note-panel")) {
									setNoteDraft(null);
								}
							}}
							onPointerDown={startPan}
						>
							<div
								className="firn-canvas"
								style={{
									transform: `translate(${pan.x}px, ${pan.y}px) scale(${scale.toFixed(4)})`,
								}}
							>
								{doc.frames.map((frame) => {
									const selected = selectedId === frame.id;
									return (
										<div
											key={frame.id}
											className={[
												"firn-frame",
												`firn-frame--${frame.kind}`,
												frame.kind === "blank" ? "firn-frame--extra" : "",
												newFrameId === frame.id ? "is-new" : "",
												selected ? "is-selected" : "",
											]
												.filter(Boolean)
												.join(" ")}
											style={{
												left: frame.x,
												top: frame.y,
												width: frame.width,
												height: frame.height,
											}}
											onClick={() => selectFrame(frame.id)}
											onContextMenu={(event) => openContextMenu(event, frame)}
										>
											<div className="firn-frame__title">
												{renamingId === frame.id ? (
													<input
														className="firn-frame__title-input"
														value={renameValue}
														autoFocus
														aria-label={t("重命名画框")}
														onChange={(event) => setRenameValue(event.target.value)}
														onBlur={commitRename}
														onKeyDown={(event) => {
															if (event.key === "Enter") commitRename();
															if (event.key === "Escape") setRenamingId(null);
														}}
														onClick={(event) => event.stopPropagation()}
													/>
												) : (
													<button
														className="host-design__frame"
														type="button"
														aria-pressed={selected}
														onClick={() => selectFrame(frame.id)}
														onDoubleClick={(event) => {
															event.stopPropagation();
															beginRename(frame);
														}}
													>
														{t(frame.title)}
													</button>
												)}
											</div>
											<div
												className="firn-frame__body"
												onPointerDown={(event) => startMove(event, frame)}
											>
												{renderFrameBody(frame)}
											</div>
											{selected ? (
												<div className="firn-frame__handles">
													{RESIZE_HANDLES.map((edge) => (
														<button
															key={edge}
															className={`firn-frame__handle firn-frame__handle--${edge}`}
															type="button"
															aria-label={t("调整画框尺寸")}
															onPointerDown={(event) => startResize(event, frame, edge)}
														/>
													))}
												</div>
											) : null}
											{selected && frameMenuId === frame.id && !renamingId ? (
												<div
													className={
														frame.x < 200
															? "firn-frame-menu is-right"
															: "firn-frame-menu"
													}
													style={{
														transform: `scale(${(1 / scale).toFixed(4)}) translateX(${frame.x < 200 ? "8px" : "-8px"})`,
													}}
													data-frame-menu=""
													onPointerDown={(event) => event.stopPropagation()}
													onClick={(event) => event.stopPropagation()}
												>
													<button
														className={
															frameAskId === frame.id
																? "firn-frame-menu__hero is-active"
																: "firn-frame-menu__hero"
														}
														type="button"
														aria-expanded={frameAskId === frame.id}
														onClick={() => {
															setSizeMenuId(null);
															setFrameAskId((current) =>
																current === frame.id ? null : frame.id,
															);
														}}
													>
														<span className="firn-frame-menu__hero-icon">
															{sparkIcon()}
														</span>
														<span className="firn-frame-menu__hero-text">
															<strong>{t("让 Astravia 去做")}</strong>
															<small>{t("改「{name}」").replace("{name}", t(frame.title))}</small>
														</span>
													</button>
													<button
														className="firn-frame-menu__pill"
														type="button"
														onClick={() => {
															setFrameAskId(null);
															setSizeMenuId(null);
															setContextMenu(null);
															enterInteraction(frame.id);
														}}
													>
														{playIcon()}
														{t("运行交互")}
													</button>
													<button
														className={
															sizeMenuId === frame.id
																? "firn-frame-menu__pill is-active"
																: "firn-frame-menu__pill"
														}
														type="button"
														aria-expanded={sizeMenuId === frame.id}
														onClick={() => {
															setFrameAskId(null);
															setSizeMenuId((current) =>
																current === frame.id ? null : frame.id,
															);
														}}
													>
														{sizeGlyph()}
														{formatFrameSize(frame)}
													</button>
													{frame.kind !== "blank" ? (
														<button
															className="firn-frame-menu__pill"
															type="button"
															aria-pressed={Boolean(frame.expanded)}
															onClick={() => toggleExpanded(frame)}
														>
															<CanvasGlyph name={frame.expanded ? "collapse" : "expand"} />
															{frame.expanded ? t("收起画框") : t("展开画框")}
														</button>
													) : null}
													{frameAskId === frame.id ? (
														<div className="firn-frame-ask">
															<header className="firn-frame-ask__head">
																<span className="firn-frame-ask__spark">
																	{sparkIcon()}
																</span>
																<span>{t(frame.title)}</span>
															</header>
															<div className="firn-frame-ask__body">
																<NoteComposer
																	placeholder={t("想让 Astravia 改成什么样？")}
																	submitLabel={t("发送")}
																	onSubmit={(text) => createFrameNote(frame, text)}
																	onCancel={() => setFrameAskId(null)}
																/>
															</div>
														</div>
													) : null}
													{sizeMenuId === frame.id ? (
														<div className="firn-frame-menu__sizes" role="menu">
															{FRAME_SIZE_PRESETS.map((preset) => (
																<button
																	key={preset.label}
																	type="button"
																	role="menuitem"
																	className={
																		formatFrameSize(frame) === preset.label
																			? "is-active"
																			: undefined
																	}
																	onClick={() => {
																		applyFrameSize(frame, preset.width, preset.height);
																		setSizeMenuId(null);
																	}}
																>
																	{preset.label}
																</button>
															))}
														</div>
													) : null}
												</div>
											) : null}
										</div>
									);
								})}

								{/* 备注气泡层：世界坐标定位，按缩放反向补偿保持恒定视觉大小 */}
								{notesVisible
									? doc.notes.map((note) => {
											const resolved = note.messages[note.messages.length - 1]?.author === "agent";
											const number = pendingNotes.findIndex((item) => item.id === note.id) + 1;
											return (
												<button
													key={note.id}
													className={[
														"firn-note-pin",
														resolved ? "is-resolved" : "",
														openNoteId === note.id ? "is-open" : "",
														celebratingNoteId === note.id ? "is-celebrating" : "",
													]
														.filter(Boolean)
														.join(" ")}
													type="button"
													aria-label={resolved ? t("已处理备注") : t("待处理备注")}
													style={{
														left: note.x,
														top: note.y,
														transform: `translateY(-100%) scale(${(1 / scale).toFixed(4)})`,
													}}
													onClick={(event) => {
														event.stopPropagation();
														setOpenNoteId((current) => (current === note.id ? null : note.id));
													}}
													onPointerDown={(event) => event.stopPropagation()}
												>
													{resolved ? (
														<span className="firn-note-face" aria-hidden="true" />
													) : (
														<>
															<span className="firn-note-user-face" aria-hidden="true">
																<svg viewBox="0 0 24 24" fill="currentColor">
																	<circle cx="12" cy="8.2" r="3.6" />
																	<path d="M4.8 20.4a7.2 7.2 0 0114.4 0 1 1 0 01-1 1.1H5.8a1 1 0 01-1-1.1z" />
																</svg>
															</span>
															{number > 0 ? (
																<span className="firn-note-pin__number">{number}</span>
															) : null}
														</>
													)}
												</button>
											);
										})
									: null}

								{/* 放置中的备注草稿：与插件 NotePanel + NoteComposer 同一形态 */}
								{noteDraft ? (
									<div
										className="firn-note-panel firn-note-draft"
										style={{
											left: noteDraft.x,
											top: noteDraft.y,
											transform: `scale(${(1 / scale).toFixed(4)})`,
										}}
										onClick={(event) => event.stopPropagation()}
										onPointerDown={(event) => event.stopPropagation()}
									>
										<header className="firn-note-panel__header">
											<span className="firn-note-intent" aria-hidden="true">
												✦
											</span>
											<span>{draftLabel}</span>
										</header>
										<div className="firn-note-panel__body">
											<NoteComposer
												placeholder={t("想让 Astravia 改成什么样？")}
												submitLabel={t("发送")}
												onSubmit={createNote}
												onCancel={() => setNoteDraft(null)}
											/>
										</div>
									</div>
								) : null}
							</div>

							{/* 备注 thread 卡片：发送后生成，可补充、删除或让 Astravia 处理 */}
							{openNote && notesVisible ? (
								<div
									className="firn-note-panel firn-note-thread"
									style={{
										left: Math.min(openNote.x + 34, 240),
										top: openNote.y,
										transform: `scale(${(1 / scale).toFixed(4)})`,
									}}
									onClick={(event) => event.stopPropagation()}
									onPointerDown={(event) => event.stopPropagation()}
								>
									<header className="firn-note-panel__header">
										<span
											className={
												openNote.messages[openNote.messages.length - 1]?.author === "agent"
													? "firn-note-status is-resolved"
													: "firn-note-status is-pending"
											}
											aria-hidden="true"
										/>
										<span>
											{openNote.messages[openNote.messages.length - 1]?.author === "agent"
												? t("已处理")
												: t("待处理")}
										</span>
										<span className="firn-note-panel__spacer" />
										<button
											className="firn-note-panel__icon firn-note-panel__icon--danger"
											type="button"
											aria-label={t("删除备注")}
											onClick={() => removeNote(openNote.id)}
										>
											<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
												<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" strokeLinecap="round" strokeLinejoin="round" />
											</svg>
										</button>
										<button
											className="firn-note-panel__icon"
											type="button"
											aria-label={t("关闭")}
											onClick={() => setOpenNoteId(null)}
										>
											<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
												<path d="M6 6l12 12M18 6L6 18" strokeLinecap="round" />
											</svg>
										</button>
									</header>
									<div className="firn-note-thread__messages">
										{openNote.messages.map((message, index) => (
											<div key={index} className={`firn-note-msg is-${message.author}`}>
												<span className={`firn-note-avatar is-${message.author}`} aria-hidden="true">
													{message.author === "agent" ? (
														<span className="firn-note-face" />
													) : (
														<svg viewBox="0 0 24 24" fill="currentColor">
															<circle cx="12" cy="8.2" r="3.6" />
															<path d="M4.8 20.4a7.2 7.2 0 0114.4 0 1 1 0 01-1 1.1H5.8a1 1 0 01-1-1.1z" />
														</svg>
													)}
												</span>
												<div className="firn-note-msg__body">
													<span className="firn-note-msg__author">
														{message.author === "agent" ? "Astravia" : t("我")}
													</span>
													<p>{t(message.text)}</p>
												</div>
											</div>
										))}
										{processingNoteId === openNote.id ? (
											<div className="firn-note-thinking" role="status">
												<span className="firn-note-thinking__dots" aria-hidden="true">
													<i />
													<i />
													<i />
												</span>
												{t("Astravia 正在处理…")}
											</div>
										) : null}
									</div>
									{openNote.messages[openNote.messages.length - 1]?.author !== "agent" ? (
										<div className="firn-note-thread__handoff">
											<button
												type="button"
												disabled={processingNoteId === openNote.id}
												onClick={() => handoffNote(openNote.id)}
											>
												<span aria-hidden="true">✦</span>
												{t("让 Astravia 处理")}
											</button>
										</div>
									) : null}
									<div className="firn-note-thread__composer">
										<NoteComposer
											placeholder={
												openNote.messages[openNote.messages.length - 1]?.author === "agent"
													? t("重新打开并说明原因…")
													: t("补充说明…")
											}
											submitLabel={
												openNote.messages[openNote.messages.length - 1]?.author === "agent"
													? t("重新打开")
													: t("发送")
											}
											onSubmit={(text) => appendNoteMessage(openNote.id, text)}
											onCancel={() => setOpenNoteId(null)}
										/>
									</div>
								</div>
							) : null}

							{toast ? (
								<div className="host-design__toast" role="status">
									{toast}
								</div>
							) : null}
						</div>

						{/* 与内置插件 ControlBar 完全一致的 dock：撤销/重做 | 选择 抓手 画框 备注+显隐开关 设计体系 | 缩小 百分比 放大 */}
						<div
							className="host-design__toolbar"
							role="toolbar"
							aria-label={t("画布工具")}
							onPointerDown={() => {
								if (noteDraft) setNoteDraft(null);
							}}
						>
							<button
								className="host-design__tool"
								type="button"
								aria-label={t("撤销")}
								disabled={undoStack.length === 0}
								onClick={undo}
							>
								<CanvasGlyph name="undo" />
							</button>
							<button
								className="host-design__tool"
								type="button"
								aria-label={t("重做")}
								disabled={redoStack.length === 0}
								onClick={redo}
							>
								<CanvasGlyph name="redo" />
							</button>
							<span className="host-design__divider" aria-hidden="true" />
							{(["select", "hand", "frame"] as const).map((item) => (
								<button
									key={item}
									className={item === "frame" ? "host-design__tool host-design__tool--frame" : tool === item ? "host-design__tool is-active" : "host-design__tool"}
									type="button"
									aria-label={t(item === "select" ? "选择" : item === "hand" ? "抓手" : "新建 Frame")}
									title={t(item === "select" ? "选择" : item === "hand" ? "抓手" : "新建 Frame")}
									data-tip={item === "frame" ? t("新建 Frame") : undefined}
									aria-pressed={item === "frame" ? false : tool === item}
									onClick={() => {
										setNoteDraft(null);
										if (item === "frame") {
											addDemoFrame();
											return;
										}
										setTool(item);
										setFrameMenuId(null);
										setFrameAskId(null);
										setSizeMenuId(null);
									}}
								>
									<CanvasGlyph name={item} />
								</button>
							))}
							<div className={tool === "note" ? "host-design__note-group is-active" : "host-design__note-group"}>
								<button
									className={tool === "note" ? "host-design__tool host-design__tool--note is-active" : "host-design__tool host-design__tool--note"}
									type="button"
									aria-label={t("备注")}
									title={t("备注")}
									aria-pressed={tool === "note"}
									onClick={() => {
										const next = tool === "note" ? "select" : "note";
										setTool(next);
										setFrameMenuId(null);
										setFrameAskId(null);
										setSizeMenuId(null);
										if (next !== "note") {
											setNoteDraft(null);
											setOpenNoteId(null);
										} else {
											setSwatchesOpen(false);
											setHistoryOpen(false);
										}
									}}
								>
									<CanvasGlyph name="note" />
								</button>
								<button
									className="host-design__note-switch"
									type="button"
									role="switch"
									aria-checked={notesVisible}
									aria-label={t(notesVisible ? "隐藏备注" : "显示备注")}
									title={t(notesVisible ? "隐藏备注" : "显示备注")}
									onClick={() => {
										setNotesVisible((value) => {
											const next = !value;
											if (!next) {
												setNoteDraft(null);
												setOpenNoteId(null);
											}
											return next;
										});
									}}
								>
									<span className={notesVisible ? "host-design__note-track is-on" : "host-design__note-track"} aria-hidden="true">
										<span className="host-design__note-knob" />
									</span>
								</button>
							</div>
							<button
								className={swatchesOpen ? "host-design__tool is-active" : "host-design__tool"}
								type="button"
								aria-label={t("设计体系")}
								aria-expanded={swatchesOpen}
								onClick={() => {
									setSwatchesOpen((open) => !open);
									setHistoryOpen(false);
								}}
							>
								<CanvasGlyph name="swatches" />
							</button>
							<span className="host-design__divider" aria-hidden="true" />
							<button
								className="host-design__tool"
								type="button"
								aria-label={t("缩小")}
								onClick={() => changeZoom(zoomRef.current - 10)}
							>
								<CanvasGlyph name="minus" />
							</button>
							<button
								className="host-design__zoom-value"
								type="button"
								aria-label={t("重置缩放")}
								onClick={() => {
									setZoom(BASE_ZOOM);
									setPan({ x: 0, y: 0 });
								}}
							>
								{zoom}%
							</button>
							<button
								className="host-design__tool"
								type="button"
								aria-label={t("放大")}
								onClick={() => changeZoom(zoomRef.current + 10)}
							>
								<CanvasGlyph name="plus" />
							</button>
						</div>
					</div>
					{contextMenu
						? (() => {
								const frame = doc.frames.find((item) => item.id === contextMenu.frameId);
								if (!frame) return null;
								const canCopyFull =
									frame.kind === "today" || frame.kind === "runs" || frame.kind === "home";
								return (
									<div
										ref={contextMenuRef}
										className="firn-context-menu"
										role="menu"
										aria-label={t("画框操作")}
										style={{ left: contextMenu.x, top: contextMenu.y }}
										onClick={(event) => event.stopPropagation()}
										onPointerDown={(event) => event.stopPropagation()}
										onContextMenu={(event) => {
											event.preventDefault();
											event.stopPropagation();
										}}
									>
										<button
											className="firn-context-menu__item"
											type="button"
											role="menuitem"
											onClick={() => {
												setContextMenu(null);
												enterInteraction(frame.id);
											}}
										>
											{playIcon()}
											<span>{t("运行交互")}</span>
										</button>
										<button
											className="firn-context-menu__item"
											type="button"
											role="menuitem"
											onClick={() => {
												setContextMenu(null);
												beginRename(frame);
											}}
										>
											<CanvasGlyph name="rename" />
											<span>{t("重命名")}</span>
										</button>
										<button
											className="firn-context-menu__item"
											type="button"
											role="menuitem"
											onClick={() => {
												setContextMenu(null);
												showToast("已复制画框图片");
											}}
										>
											<CanvasGlyph name="copy" />
											<span>{t("复制图片")}</span>
										</button>
										{canCopyFull ? (
											<button
												className="firn-context-menu__item"
												type="button"
												role="menuitem"
												onClick={() => {
													setContextMenu(null);
													showToast("已复制完整长图");
												}}
											>
												<CanvasGlyph name="copyFull" />
												<span>{t("复制完整长图")}</span>
											</button>
										) : null}
										<button
											className="firn-context-menu__item"
											type="button"
											role="menuitem"
											onClick={() => {
												setContextMenu(null);
												showToast("已导出样机图");
											}}
										>
											<CanvasGlyph name="mockup" />
											<span>{t("导出样机图")}</span>
										</button>
										<span className="firn-context-menu__sep" role="separator" />
										<button
											className="firn-context-menu__item is-danger"
											type="button"
											role="menuitem"
											onClick={() => removeFrame(frame.id)}
										>
											<CanvasGlyph name="trash" />
											<span>{t("删除画框")}</span>
										</button>
									</div>
								);
							})()
						: null}
				</>
			)}
		</div>
	);
}

/** 右侧活动面板：按会话功能点显示对应标签与可交互内部视图。 */
export function TaskPanel({
	session,
	tab,
	onTabChange,
	hideTabs = false,
	onEnterStandalone,
}: {
	session: HostSession;
	tab?: HostPanelTab;
	onTabChange?: (next: HostPanelTab) => void;
	hideTabs?: boolean;
	onEnterStandalone?: (tab: HostPanelTab) => void;
}) {
	const t = useTr();
	const [innerTab, setInnerTab] = useState<HostPanelTab>(session.panel);
	const [visibleTabs, setVisibleTabs] = useState<HostPanelTab[]>(() => [...session.tabs]);
	const [overflowTabs, setOverflowTabs] = useState<HostPanelTab[]>([]);
	const [pickerOpen, setPickerOpen] = useState(false);
	const current = tab ?? innerTab;
	const setTab = (next: HostPanelTab) => {
		setInnerTab(next);
		onTabChange?.(next);
	};
	const closeTab = (id: HostPanelTab) => {
		if (id === "files") return;
		setVisibleTabs((prev) => prev.filter((item) => item !== id));
		setOverflowTabs((prev) => prev.filter((item) => item !== id));
		if (current === id) {
			const index = visibleTabs.indexOf(id);
			const fallback =
				visibleTabs[index + 1] ?? visibleTabs[index - 1] ?? visibleTabs.find((item) => item !== id) ?? "files";
			setTab(fallback);
		}
		setPickerOpen(false);
	};
	const meta: Record<HostPanelTab, { label: string; icon: ReactNode }> = {
		files: { label: t("文件"), icon: <Folder size={14} aria-hidden="true" /> },
		git: { label: "Git", icon: <GitBranch size={14} aria-hidden="true" /> },
		hive: { label: t("蜂巢"), icon: <HiveIcon size={14} /> },
		design: { label: t("设计"), icon: <Palette size={14} aria-hidden="true" /> },
		github: { label: "GitHub", icon: <Icon.GitHub size={14} /> },
	};
	const allTabs = visibleTabs;
	const tabs: ActivityTabItem<HostPanelTab>[] = allTabs.map((id) => ({
		key: id,
		label: meta[id].label,
		icon: meta[id].icon,
		badge: id === "hive" ? session.tasks.length : undefined,
		removable: id !== "files",
	}));
	const addableTabs = (Object.keys(meta) as HostPanelTab[]).filter((id) => !allTabs.includes(id));
	return (
		<aside
			className={
				hideTabs
					? "host-panel host-panel--standalone"
					: current === "design"
						? "host-panel host-panel--design"
						: "host-panel"
			}
			aria-label={t("右侧面板")}
		>
			{hideTabs ? null : (
				<div className="host-panel__header">
					<ActivityTabs
						items={tabs}
						value={current}
						onChange={setTab}
						onRemove={closeTab}
						removeLabel={t("关闭标签页")}
						onOverflowChange={setOverflowTabs}
						label={t("右侧面板")}
					/>
					<div className="host-panel__header-actions">
						{onEnterStandalone ? (
							<button
								className="host-panel__standalone-btn"
								type="button"
								aria-label={t("独立模式")}
								title={t("独立模式")}
								onClick={() => onEnterStandalone(current)}
							>
								<Fullscreen size={15} aria-hidden="true" />
							</button>
						) : null}
						<div className="host-panel__picker">
							<button
								className="host-panel__standalone-btn"
								type="button"
								aria-label={t("添加标签页")}
								title={t("添加标签页")}
								aria-expanded={pickerOpen}
								aria-haspopup="menu"
								onClick={() => setPickerOpen((open) => !open)}
							>
								<Plus size={15} aria-hidden="true" />
							</button>
							{pickerOpen ? (
								<div className="host-panel__picker-menu" role="menu" aria-label={t("标签页菜单")}>
									{overflowTabs.length > 0 ? (
										<>
											<span className="host-panel__picker-heading">{t("已打开标签")}</span>
											{overflowTabs.map((id) => (
												<button
													key={id}
													type="button"
													role="menuitem"
													onClick={() => {
														setTab(id);
														setPickerOpen(false);
													}}
												>
													{meta[id].icon}
													<span>{meta[id].label}</span>
												</button>
											))}
										</>
									) : null}
									{addableTabs.length > 0 ? (
										<>
											{overflowTabs.length > 0 ? (
												<span className="host-panel__picker-heading">{t("添加标签页")}</span>
											) : null}
											{addableTabs.map((id) => (
												<button
													key={id}
													type="button"
													role="menuitem"
													onClick={() => {
														setVisibleTabs((prev) => [...prev, id]);
														setTab(id);
														setPickerOpen(false);
													}}
												>
													{meta[id].icon}
													<span>{meta[id].label}</span>
												</button>
											))}
										</>
									) : null}
									{overflowTabs.length === 0 && addableTabs.length === 0 ? (
										<span className="host-panel__picker-empty">{t("没有可添加的标签")}</span>
									) : null}
								</div>
							) : null}
						</div>
					</div>
				</div>
			)}
			<div className="host-panel__frame">
				<div className="host-panel__body" role="tabpanel">
					{current === "files" ? <HiveFilesView session={session} /> : null}
					{current === "git" ? <GitPanelMock session={session} /> : null}
					{current === "hive" ? <HiveView session={session} /> : null}
					{current === "design" ? <DesignView /> : null}
					{current === "github" ? <GitHubPanel session={session} /> : null}
				</div>
			</div>
		</aside>
	);
}

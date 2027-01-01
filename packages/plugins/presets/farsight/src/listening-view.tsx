import { type JSX, useState } from "react";
import { copyTextToClipboard } from "./clipboard";
import { useFarsightTranslation } from "./i18n";
import type { ActiveExecution, FarsightMode } from "./model";

export interface FarsightListeningViewProps {
	readonly listening: boolean;
	readonly partial: string;
	readonly lastText: string;
	readonly levels: readonly number[];
	readonly active: ActiveExecution | null;
	/** 当前用户选择的模式；空闲或进行中都以它为准，避免显示英文 mode id 或退回默认自动执行。 */
	readonly mode?: FarsightMode;
}

function buildBars(levels: readonly number[], listening: boolean): number[] {
	const count = 9;
	if (!listening) return Array.from({ length: count }, (_, index) => 18 + ((index * 17) % 22));
	const source = levels.length > 0 ? levels : [12];
	return Array.from({ length: count }, (_, index) => {
		const value = source[source.length - 1 - (index % source.length)] ?? 0;
		const ripple = 8 + ((index * 13) % 14);
		return Math.max(12, Math.min(100, value + ripple));
	});
}

/**
 * 「顺风耳」：把原先散落在概览与执行对话里的聆听状态收拢到一个独立页签。
 * 视觉借鉴蜂巢协作的蜂巢图：中心节点是正在聆听的千里眼，周围六边形节点串起
 * 拾音 → 转写 → 指令 → 执行链路，音频电平驱动声波与连接线动效。
 */
export function FarsightListeningView({
	listening,
	partial,
	lastText,
	levels,
	active,
	mode = "drive",
}: FarsightListeningViewProps): JSX.Element {
	const { t } = useFarsightTranslation();
	const [copied, setCopied] = useState(false);
	const bars = buildBars(levels, listening);
	const statusText = listening
		? partial.trim()
			? t("listen.statusTranscribing")
			: t("listen.statusListening")
		: t("listen.statusIdle");
	const preview = partial.trim() || lastText.trim();
	const effectiveMode = active?.mode ?? mode;
	const modeLabel = t(
		effectiveMode === "guide"
			? "capsule.mode.guide"
			: effectiveMode === "dry-run"
				? "capsule.mode.dryRun"
				: "capsule.mode.drive",
	);
	const copyPreview = async (): Promise<void> => {
		if (!preview) return;
		const ok = await copyTextToClipboard(preview);
		if (!ok) return;
		setCopied(true);
		window.setTimeout(() => setCopied(false), 1500);
	};

	return (
		<div
			data-farsight-listening=""
			data-farsight-listening-active={listening ? "true" : "false"}
			className="flex min-h-full flex-col gap-4 px-[18px] py-4"
		>
			<section
				className={`farsight-ear-stage relative overflow-hidden rounded-2xl px-4 pt-4 pb-5 text-white ${
					listening ? "is-listening" : ""
				}`}
			>
				<div className="relative z-10 flex items-start justify-between gap-3">
					<div className="min-w-0">
						<div className="flex items-center gap-2">
							<span className="flex h-7 w-7 items-center justify-center rounded-lg bg-white/12 text-[#a5f3fc]">
								<span className="icon-[tabler--ear] h-4 w-4" />
							</span>
							<div className="min-w-0">
								<h3 className="text-[13px] leading-4 font-semibold tracking-wide">{t("listen.title")}</h3>
								<p className="mt-0.5 truncate text-[11px] leading-4 text-white/65">{t("listen.subtitle")}</p>
							</div>
						</div>
					</div>
					<span
						className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium ${
							listening ? "bg-[#34d399]/18 text-[#a7f3d0]" : "bg-white/10 text-white/65"
						}`}
					>
						<span
							className={`h-1.5 w-1.5 rounded-full ${
								listening ? "animate-pulse bg-[#34d399]" : "bg-white/40"
							}`}
						/>
						{statusText}
					</span>
				</div>

				<div className="relative mx-auto mt-3 h-[228px] w-full max-w-[360px]" aria-hidden="true">
					<div className="farsight-ear-glow" />
					<div className="farsight-ear-ripple farsight-ear-ripple-a" />
					<div className="farsight-ear-ripple farsight-ear-ripple-b" />
					<div className="farsight-ear-ripple farsight-ear-ripple-c" />

					{/* 蜂巢骨架：淡色六边形网格铺底，中心与卫星节点通过流光曲线连接 */}
					<svg className="absolute inset-0 h-full w-full" viewBox="0 0 360 228" fill="none">
						<defs>
							<linearGradient id="farsight-ear-link" x1="0" y1="0" x2="1" y2="1">
								<stop offset="0%" stopColor="#67e8f9" stopOpacity="0.75" />
								<stop offset="100%" stopColor="#818cf8" stopOpacity="0.15" />
							</linearGradient>
							<radialGradient id="farsight-ear-center" cx="50%" cy="35%" r="75%">
								<stop offset="0%" stopColor="#2dd4bf" />
								<stop offset="52%" stopColor="#2563eb" />
								<stop offset="100%" stopColor="#312e81" />
							</radialGradient>
						</defs>
						{[
							[20, 28],
							[92, 20],
							[164, 34],
							[236, 18],
							[308, 32],
							[36, 96],
							[110, 112],
							[258, 104],
							[332, 100],
							[18, 176],
							[88, 188],
							[170, 198],
							[252, 186],
							[328, 174],
						].map(([cx, cy], index) => (
							<polygon
								key={`${cx}-${cy}`}
								points="0,-19 16.5,-9.5 16.5,9.5 0,19 -16.5,9.5 -16.5,-9.5"
								transform={`translate(${cx} ${cy})`}
								stroke="rgba(255,255,255,0.09)"
								strokeWidth="1"
								fill={index % 4 === 0 ? "rgba(103,232,249,0.055)" : "transparent"}
							/>
						))}
						<path
							className="farsight-ear-link"
							d="M56 76 C 92 62, 118 70, 142 104"
							stroke="url(#farsight-ear-link)"
							strokeWidth="1.4"
							strokeDasharray="4 6"
						/>
						<path
							className="farsight-ear-link"
							d="M304 76 C 268 62, 242 70, 218 104"
							stroke="url(#farsight-ear-link)"
							strokeWidth="1.4"
							strokeDasharray="4 6"
						/>
						<path
							className="farsight-ear-link"
							d="M82 164 C 112 188, 142 188, 164 168"
							stroke="url(#farsight-ear-link)"
							strokeWidth="1.4"
							strokeDasharray="4 6"
						/>
						<path
							className="farsight-ear-link"
							d="M278 164 C 248 188, 218 188, 196 168"
							stroke="url(#farsight-ear-link)"
							strokeWidth="1.4"
							strokeDasharray="4 6"
						/>
						<polygon
							points="0,-76 65.8,-38 65.8,38 0,76 -65.8,38 -65.8,-38"
							transform="translate(180 108)"
							fill="url(#farsight-ear-center)"
							stroke="rgba(165,243,252,0.55)"
							strokeWidth="1.5"
						/>
						<polygon
							points="0,-66 57.2,-33 57.2,33 0,66 -57.2,33 -57.2,-33"
							transform="translate(180 108)"
							stroke="rgba(255,255,255,0.2)"
							strokeWidth="1"
						/>
					</svg>

					{/* 中心千里眼节点 */}
					<div className="absolute top-1/2 left-1/2 flex h-[132px] w-[112px] -translate-x-1/2 -translate-y-1/2 flex-col items-center justify-center gap-1.5">
						<span
							className={`farsight-ear-core flex h-12 w-12 items-center justify-center rounded-full ${
								listening ? "bg-white/18 text-white" : "bg-white/10 text-white/70"
							}`}
						>
							<span
								className={`${
									listening ? "icon-[solar--microphone-3-bold]" : "icon-[tabler--ear]"
								} h-6 w-6`}
							/>
						</span>
						<div className="flex h-8 items-end gap-[3px]" data-farsight-levels="">
							{bars.map((height, index) => (
								<span
									key={index}
									className={`w-[3px] rounded-full ${
										listening ? "bg-[#a5f3fc]" : "bg-white/30"
									} transition-[height] duration-100`}
									style={{ height: `${Math.round(height * 0.3)}px` }}
								/>
							))}
						</div>
						<span className="text-[11px] font-medium tracking-wide text-white/85">
							{listening ? t("listen.nodeCenterListening") : t("listen.nodeCenterIdle")}
						</span>
					</div>

					<HexNode
						className="left-0 top-[38px]"
						icon="icon-[solar--microphone-3-linear]"
						label={t("listen.nodeMic")}
						active={listening}
					/>
					<HexNode
						className="right-0 top-[38px]"
						icon="icon-[solar--document-text-linear]"
						label={t("listen.nodeTranscribe")}
						active={listening || Boolean(partial.trim())}
					/>
					<HexNode
						className="bottom-[4px] left-[22px]"
						icon="icon-[solar--keyboard-linear]"
						label={t("listen.nodeCommand")}
						active={Boolean(partial.trim()) || Boolean(lastText.trim())}
					/>
					<HexNode
						className="bottom-[4px] right-[22px]"
						icon="icon-[solar--bolt-circle-linear]"
						label={t("listen.nodeExecute")}
						active={Boolean(active)}
					/>
				</div>

				<div
					data-farsight-listening-transcript=""
					aria-live="polite"
					className="relative z-10 mt-1 rounded-xl bg-black/20 px-3.5 py-3 backdrop-blur-sm"
				>
					<div className="flex items-center justify-between gap-2">
						<span className="text-[11px] font-medium tracking-wide text-white/55">
							{t("listen.liveTranscript")}
						</span>
						<div className="flex items-center gap-2">
							{listening ? (
								<span className="text-[11px] text-[#a5f3fc]/85">{t("listen.liveBadge")}</span>
							) : null}
							{preview ? (
								<button
									type="button"
									data-farsight-copy-listening-transcript=""
									aria-label={copied ? t("action.copied") : t("action.copy")}
									title={copied ? t("action.copied") : t("action.copy")}
									onClick={() => void copyPreview()}
									className="flex h-6 w-6 items-center justify-center rounded-md bg-white/10 text-white/75 transition-colors hover:bg-white/20 hover:text-white"
								>
									<span
										className={`${
											copied
												? "icon-[solar--check-circle-linear] text-[#34d399]"
												: "icon-[solar--copy-linear]"
										} h-3.5 w-3.5`}
									/>
								</button>
							) : null}
						</div>
					</div>
					<p
						data-farsight-listening-transcript-text=""
						className="mt-1.5 min-h-[22px] break-words whitespace-pre-wrap text-[15px] leading-[1.55] text-white select-text cursor-text"
					>
						{preview || (
							<span className="text-white/45">{t("listen.transcriptPlaceholder")}</span>
						)}
					</p>
				</div>
			</section>

			{active ? (
				<section className="flex items-center gap-2.5 rounded-xl bg-foreground/[0.03] px-3.5 py-3">
					<span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#f5b82e]/15 text-[#f5b82e]">
						<span className="icon-[tabler--eye-spark] h-4 w-4" />
					</span>
					<div className="min-w-0 flex-1">
						<div className="text-[11px] text-[var(--muted-foreground)]">{t("listen.currentTask")}</div>
						<div className="truncate text-[13px] font-medium text-foreground">{active.goal}</div>
					</div>
					<span className="inline-flex shrink-0 items-center gap-1 text-[11px] font-medium text-[#2dd4bf]">
						<span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#2dd4bf]" />
						{t("capsule.executing")}
					</span>
				</section>
			) : null}

			<section className="grid grid-cols-2 gap-2">
				<div className="rounded-xl bg-foreground/[0.03] px-3 py-2.5">
					<div className="text-[11px] text-[var(--muted-foreground)]">{t("listen.modeLabel")}</div>
					<div className="mt-1 text-[13px] font-medium text-foreground" data-farsight-listen-mode={effectiveMode}>
						{modeLabel}
					</div>
				</div>
				<div className="rounded-xl bg-foreground/[0.03] px-3 py-2.5">
					<div className="text-[11px] text-[var(--muted-foreground)]">{t("listen.lastTranscript")}</div>
					<div
						className="mt-1 truncate text-[13px] font-medium text-foreground select-text cursor-text"
						title={lastText}
					>
						{lastText.trim() || t("listen.noTranscript")}
					</div>
				</div>
			</section>
		</div>
	);
}

function HexNode({
	className,
	icon,
	label,
	active,
}: {
	readonly className: string;
	readonly icon: string;
	readonly label: string;
	readonly active: boolean;
}): JSX.Element {
	return (
		<div className={`absolute z-10 flex flex-col items-center gap-1 ${className}`}>
			<span
				className={`farsight-ear-node flex h-[50px] w-[56px] items-center justify-center ${
					active ? "is-active text-[#a5f3fc]" : "text-white/45"
				}`}
			>
				<span className={`${icon} h-5 w-5`} />
			</span>
			<span className={`text-[10px] leading-none ${active ? "text-white/85" : "text-white/45"}`}>
				{label}
			</span>
		</div>
	);
}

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
 * 「顺风耳」：把聆听状态收拢到一个独立页签。使用宿主设计 token 的卡片布局，
 * 中心节点展示实时电平，四个节点串联拾音 → 转写 → 指令 → 执行链路。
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
	const activeTone = "bg-[var(--primary)]/10 text-[var(--primary)]";
	const idleTone = "bg-foreground/[0.03] text-muted-foreground";

	return (
		<div
			data-farsight-listening=""
			data-farsight-listening-active={listening ? "true" : "false"}
			className="flex min-h-full flex-col gap-4 px-[18px] py-4"
		>
			<section
				className={`farsight-ear-stage relative overflow-hidden rounded-2xl bg-[var(--card)] px-4 pt-4 pb-5 ${
					listening ? "is-listening" : ""
				}`}
			>
				<div className="relative z-10 flex items-start justify-between gap-3">
					<div className="flex min-w-0 items-center gap-2">
						<span
							className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${
								listening ? activeTone : idleTone
							}`}
						>
							<span className="icon-[tabler--ear] h-4 w-4" />
						</span>
						<div className="min-w-0">
							<h3 className="text-[13px] leading-4 font-semibold tracking-wide text-foreground">
								{t("listen.title")}
							</h3>
							<p className="mt-0.5 truncate text-[11px] leading-4 text-muted-foreground">
								{t("listen.subtitle")}
							</p>
						</div>
					</div>
					<span
						className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium ${
							listening ? activeTone : idleTone
						}`}
					>
						<span
							className={`h-1.5 w-1.5 rounded-full ${
								listening ? "bg-[var(--primary)]" : "bg-[var(--muted-foreground)]/60"
							}`}
						/>
						{statusText}
					</span>
				</div>

				<div className="relative mt-4 flex flex-col items-center gap-4">
					<div className="flex flex-col items-center gap-2">
						<span
							className={`farsight-ear-core flex h-16 w-16 items-center justify-center rounded-full transition-colors ${
								listening ? activeTone : idleTone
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
									className={`w-[3px] rounded-full transition-[height] duration-100 ${
										listening ? "bg-[var(--primary)]" : "bg-[var(--muted-foreground)]/40"
									}`}
									style={{ height: `${Math.round(height * 0.3)}px` }}
								/>
							))}
						</div>
						<span className="text-[11px] font-medium tracking-wide text-muted-foreground">
							{listening ? t("listen.nodeCenterListening") : t("listen.nodeCenterIdle")}
						</span>
					</div>

					<div className="grid w-full max-w-[360px] grid-cols-4 gap-2">
						<EarNode
							icon="icon-[solar--microphone-3-linear]"
							label={t("listen.nodeMic")}
							active={listening}
						/>
						<EarNode
							icon="icon-[solar--document-text-linear]"
							label={t("listen.nodeTranscribe")}
							active={listening || Boolean(partial.trim())}
						/>
						<EarNode
							icon="icon-[solar--keyboard-linear]"
							label={t("listen.nodeCommand")}
							active={Boolean(partial.trim()) || Boolean(lastText.trim())}
						/>
						<EarNode
							icon="icon-[solar--bolt-circle-linear]"
							label={t("listen.nodeExecute")}
							active={Boolean(active)}
						/>
					</div>
				</div>

				<div
					data-farsight-listening-transcript=""
					aria-live="polite"
					className="relative z-10 mt-4 rounded-xl bg-foreground/[0.03] px-3.5 py-3"
				>
					<div className="flex items-center justify-between gap-2">
						<span className="text-[11px] font-medium tracking-wide text-muted-foreground">
							{t("listen.liveTranscript")}
						</span>
						<div className="flex items-center gap-2">
							{listening ? (
								<span className="text-[11px] font-medium text-[var(--primary)]">{t("listen.liveBadge")}</span>
							) : null}
							{preview ? (
								<button
									type="button"
									data-farsight-copy-listening-transcript=""
									aria-label={copied ? t("action.copied") : t("action.copy")}
									title={copied ? t("action.copied") : t("action.copy")}
									onClick={() => void copyPreview()}
									className="flex h-6 w-6 items-center justify-center rounded-md bg-foreground/[0.03] text-muted-foreground transition-colors hover:bg-foreground/[0.06] hover:text-foreground"
								>
									<span
										className={`${
											copied
												? "icon-[solar--check-circle-linear] text-[var(--primary)]"
												: "icon-[solar--copy-linear]"
										} h-3.5 w-3.5`}
									/>
								</button>
							) : null}
						</div>
					</div>
					<p
						data-farsight-listening-transcript-text=""
						className="mt-1.5 min-h-[22px] break-words whitespace-pre-wrap text-[15px] leading-[1.55] text-foreground select-text cursor-text"
					>
						{preview || <span className="text-muted-foreground">{t("listen.transcriptPlaceholder")}</span>}
					</p>
				</div>
			</section>

			{active ? (
				<section className="flex items-center gap-2.5 rounded-xl bg-foreground/[0.03] px-3.5 py-3">
					<span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--primary)]/10 text-[var(--primary)]">
						<span className="icon-[tabler--eye-spark] h-4 w-4" />
					</span>
					<div className="min-w-0 flex-1">
						<div className="text-[11px] text-muted-foreground">{t("listen.currentTask")}</div>
						<div className="truncate text-[13px] font-medium text-foreground">{active.goal}</div>
					</div>
					<span className="inline-flex shrink-0 items-center gap-1 text-[11px] font-medium text-[var(--primary)]">
						<span className="h-1.5 w-1.5 rounded-full bg-[var(--primary)]" />
						{t("capsule.executing")}
					</span>
				</section>
			) : null}

			<section className="grid grid-cols-2 gap-2">
				<div className="rounded-xl bg-foreground/[0.03] px-3 py-2.5">
					<div className="text-[11px] text-muted-foreground">{t("listen.modeLabel")}</div>
					<div className="mt-1 text-[13px] font-medium text-foreground" data-farsight-listen-mode={effectiveMode}>
						{modeLabel}
					</div>
				</div>
				<div className="rounded-xl bg-foreground/[0.03] px-3 py-2.5">
					<div className="text-[11px] text-muted-foreground">{t("listen.lastTranscript")}</div>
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

function EarNode({
	icon,
	label,
	active,
}: {
	readonly icon: string;
	readonly label: string;
	readonly active: boolean;
}): JSX.Element {
	return (
		<div className="flex min-w-0 flex-col items-center gap-1.5">
			<span
			className={`farsight-ear-node flex h-10 w-10 items-center justify-center rounded-xl transition-colors ${
				active
					? "is-active bg-[var(--primary)]/10 text-[var(--primary)]"
					: "bg-foreground/[0.03] text-muted-foreground"
			}`}
			>
				<span className={`${icon} h-4.5 w-4.5`} />
			</span>
			<span className={`max-w-full truncate text-[11px] leading-none ${active ? "text-foreground" : "text-muted-foreground"}`}>
				{label}
			</span>
		</div>
	);
}

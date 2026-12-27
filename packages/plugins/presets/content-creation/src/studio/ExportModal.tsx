import { useTranslation } from "@astravia-org/plugin-sdk";
import { useEffect, useRef, useState } from "react";
import { PluginPortal } from "../canvas/PluginPortal";
import { useDialogFocus } from "../canvas/use-dialog-focus";

export type ExportAspect = "16:9" | "9:16" | "1:1" | "4:3";
export type ExportResolution = "720p" | "1080p";

export interface ExportModalValues {
	aspect: ExportAspect;
	resolution: ExportResolution;
	fps: number;
	keepOriginalAudio: boolean;
	subtitles: boolean;
}

export interface ExportModalProps extends ExportModalValues {
	exporting?: boolean;
	progress?: number | null;
	result?: string | null;
	subtitleCount?: number;
	onChange?: (values: ExportModalValues) => void;
	onCancelExport?: () => void;
	onExport: (values: ExportModalValues) => void;
	onClose: () => void;
}

const ASPECTS: readonly ExportAspect[] = ["16:9", "9:16", "1:1", "4:3"];
const RESOLUTIONS: readonly ExportResolution[] = ["720p", "1080p"];
const FPS_OPTIONS: readonly number[] = [24, 25, 30];

/**
 */
export function ExportModal(props: ExportModalProps) {
	const { t } = useTranslation();
	const onClose = props.onClose;
	const dialogRef = useDialogFocus<HTMLDivElement>();
	const values: ExportModalValues = {
		aspect: props.aspect,
		resolution: props.resolution,
		fps: props.fps,
		keepOriginalAudio: props.keepOriginalAudio,
		subtitles: props.subtitles,
	};
	const { aspect, resolution, fps, keepOriginalAudio, subtitles } = values;
	const updateValues = (patch: Partial<ExportModalValues>) => {
		props.onChange?.({ ...values, ...patch });
	};
	const [copied, setCopied] = useState(false);
	const copyTimerRef = useRef<number | null>(null);
	const progressPercent = Math.min(100, Math.max(0, Math.round((props.progress ?? 0) * 100)));

	useEffect(
		() => () => {
			if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
		},
		[],
	);

	useEffect(() => {
		setCopied(false);
		if (copyTimerRef.current !== null) {
			window.clearTimeout(copyTimerRef.current);
			copyTimerRef.current = null;
		}
	}, [props.result]);

	const copyPath = async (value: string) => {
		try {
			const clipboard = navigator.clipboard;
			if (!clipboard?.writeText) return;
			await clipboard.writeText(value);
			setCopied(true);
			if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
			copyTimerRef.current = window.setTimeout(() => setCopied(false), 3000);
		} catch {
			// Clipboard unavailable: silently keep the original label.
		}
	};
	const requestClose = () => {
		if (props.exporting) return;
		onClose();
	};

	useEffect(() => {
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key !== "Escape") return;
			event.preventDefault();
			if (!props.exporting) onClose();
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, [onClose, props.exporting]);

	const dialog = (
		<div className="cc-confirm-viewport" data-testid="export-modal-viewport">
			<div
				className="cc-confirm-backdrop cc-modal-backdrop absolute inset-0 bg-black/45"
				data-testid="export-modal-backdrop"
				onPointerDown={(event) => {
					if (event.target === event.currentTarget) requestClose();
				}}
			/>
			<div
				ref={dialogRef}
				role="dialog"
				aria-modal="true"
				aria-label={t("studio.editor.export")}
				className="cc-popover cc-export-modal"
				data-testid="export-modal"
			>
				<h2 className="cc-export-title">{t("studio.editor.export")}</h2>
				<label className="cc-export-row">
					<span>{t("studio.editor.aspect")}</span>
					<select
						value={aspect}
						data-testid="export-modal-aspect"
						onChange={(event) => updateValues({ aspect: event.target.value as ExportAspect })}
					>
						{ASPECTS.map((option) => (
							<option key={option} value={option}>
								{option}
							</option>
						))}
					</select>
				</label>
				<label className="cc-export-row">
					<span>{t("studio.editor.settings.resolution")}</span>
					<select
						value={resolution}
						data-testid="export-modal-resolution"
						onChange={(event) => updateValues({ resolution: event.target.value as ExportResolution })}
					>
						{RESOLUTIONS.map((option) => (
							<option key={option} value={option}>
								{option === "720p" ? "720P" : "1080P"}
							</option>
						))}
					</select>
				</label>
				<label className="cc-export-row">
					<span>{t("studio.editor.settings.fps")}</span>
					<select
						value={fps}
						data-testid="export-modal-fps"
						onChange={(event) => updateValues({ fps: Number(event.target.value) })}
					>
						{FPS_OPTIONS.map((option) => (
							<option key={option} value={option}>
								{option}
							</option>
						))}
					</select>
				</label>
				<label className="cc-export-check">
					<input
						type="checkbox"
						checked={keepOriginalAudio}
						data-testid="export-modal-audio"
						onChange={(event) => updateValues({ keepOriginalAudio: event.target.checked })}
					/>
					<span>{t("studio.editor.keepOriginalAudio")}</span>
				</label>
				<label className="cc-export-check">
					<input
						type="checkbox"
						checked={subtitles}
						data-testid="export-modal-subtitles"
						onChange={(event) => updateValues({ subtitles: event.target.checked })}
					/>
					<span>{t("studio.editor.exportSubtitles")}</span>
				</label>
				{props.exporting ? (
					<div className="cc-export-progress-wrap" data-testid="export-modal-progress">
						<div className="cc-export-progress">
							<div
								className="cc-export-progress-bar"
								style={{ width: `${progressPercent}%` }}
							/>
						</div>
						<span className="cc-export-progress-label">
							{t("timeline.export.progress", { progress: progressPercent })}
						</span>
					</div>
				) : null}
				{props.result && !props.exporting ? (
					<div className="cc-export-complete" data-testid="export-modal-complete">
						<p className="cc-export-success" data-testid="export-modal-success">
							{t("studio.editor.composeSaved", { path: props.result })}
						</p>
						<div className="cc-export-complete-row">
							<span className="cc-export-complete-path" data-testid="export-modal-path">
								{props.result}
							</span>
							<button
								type="button"
								className="cc-subbar-btn"
								data-testid="export-modal-copy-path"
								onClick={() => void copyPath(props.result ?? "")}
							>
								<span
									className={`${copied ? "icon-[lucide--check]" : "icon-[lucide--copy]"} block size-3.5 shrink-0`}
									aria-hidden="true"
								/>
								<span>{copied ? t("studio.editor.pathCopied") : t("studio.editor.copyPath")}</span>
							</button>
						</div>
					</div>
				) : null}
				<p className="cc-export-specs" data-testid="export-modal-specs">
					{aspect} · {resolution === "720p" ? "720P" : "1080P"} · {fps} fps
					{typeof props.subtitleCount === "number" && props.subtitleCount > 0
						? ` · ${t("studio.editor.subtitleCount", { count: props.subtitleCount })}`
						: ""}
				</p>
				<footer className="cc-export-actions">
					{props.result && !props.exporting ? null : props.exporting && props.onCancelExport ? (
						<button
							type="button"
							className="cc-subbar-btn"
							data-testid="export-modal-cancel"
							onClick={() => props.onCancelExport?.()}
						>
							{t("studio.editor.cancelExport")}
						</button>
					) : (
						<button
							type="button"
							className="cc-subbar-btn"
							data-testid="export-modal-cancel"
							disabled={props.exporting}
							onClick={requestClose}
						>
							{t("subbar.action.cancel")}
						</button>
					)}
					<button
						type="button"
						className="cc-subbar-btn cc-subbar-export-btn"
						data-testid="export-modal-confirm"
						disabled={props.exporting}
						onClick={() => {
							if (props.result && !props.exporting) {
								onClose();
								return;
							}
							props.onExport({ aspect, resolution, fps, keepOriginalAudio, subtitles });
						}}
					>
						{props.exporting
							? t("timeline.export.exporting")
							: props.result
								? t("action.close")
								: t("studio.editor.export")}
					</button>
				</footer>
			</div>
		</div>
	);
	return <PluginPortal>{dialog}</PluginPortal>;
}

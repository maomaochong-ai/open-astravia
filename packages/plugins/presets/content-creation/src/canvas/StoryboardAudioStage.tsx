import { useTranslation } from "@astravia-org/plugin-sdk";
import { useEffect, useMemo, useRef, useState } from "react";
import type { ContentNodeStatus } from "../project/types";
import { formatAudioClock } from "./storyboard-items";

const WAVEFORM_BARS = [
	16, 28, 22, 40, 26, 56, 38, 64, 30, 52, 70, 44,
	34, 62, 78, 50, 36, 72, 86, 58, 42, 68, 82, 54,
	48, 76, 88, 60, 40, 66, 74, 46, 32, 58, 64, 38,
	28, 48, 56, 34, 24, 42, 36, 26, 20, 30, 22, 16,
];

export interface StoryboardAudioStageProps {
	audioUrl?: string;
	title: string;
	durationHint?: number;
	status?: ContentNodeStatus;
}

function normalizeDuration(value: number): number {
	return Number.isFinite(value) && value > 0 ? value : 0;
}

function retryAudioUrl(url: string, retry: number): string {
	if (!retry || url.startsWith("data:") || url.startsWith("blob:")) return url;
	return `${url}${url.includes("?") ? "&" : "?"}retry=${retry}`;
}

export function StoryboardAudioStage({
	audioUrl,
	title,
	durationHint,
	status,
}: StoryboardAudioStageProps) {
	const { t } = useTranslation();
	const audioRef = useRef<HTMLAudioElement | null>(null);
	const [duration, setDuration] = useState<number>(() => normalizeDuration(durationHint ?? 0));
	const [currentTime, setCurrentTime] = useState(0);
	const [playing, setPlaying] = useState(false);
	const [failed, setFailed] = useState(false);
	const [retry, setRetry] = useState(0);
	const resolvedUrl = audioUrl ? retryAudioUrl(audioUrl, retry) : "";
	const urlKey = audioUrl ?? "";

	useEffect(() => {
		setDuration(normalizeDuration(durationHint ?? 0));
		setCurrentTime(0);
		setPlaying(false);
		setFailed(false);
		setRetry(0);
	}, [durationHint, urlKey]);

	useEffect(
		() => () => {
			audioRef.current?.pause();
		},
		[],
	);

	const effectiveDuration = useMemo(() => {
		if (duration > 0) return duration;
		if (typeof durationHint === "number" && durationHint > 0) return durationHint;
		return 0;
	}, [duration, durationHint]);

	const progressRatio = effectiveDuration > 0 ? Math.min(1, Math.max(0, currentTime / effectiveDuration)) : 0;
	const isQueued = status === "queued";
	const isRunning = status === "running";

	if (!resolvedUrl) {
		return (
			<div className="otv-sb-audio-stage" aria-label={title}>
				<div className="otv-sb-audio-empty">
					{isRunning ? (
						<>
							<span className="icon-[lucide--loader-circle] block size-5 animate-spin" aria-hidden="true" />
							<span>{t("canvas.storyboard.generating")}</span>
						</>
					) : isQueued ? (
						<>
							<span className="icon-[lucide--clock] block size-5" aria-hidden="true" />
							<span>{t("canvas.storyboard.queued")}</span>
						</>
					) : (
						<>
							<span className="icon-[lucide--volume-2] block size-5" aria-hidden="true" />
							<span>{t("canvas.storyboard.emptyAudio")}</span>
						</>
					)}
				</div>
			</div>
		);
	}

	const togglePlay = () => {
		const audio = audioRef.current;
		if (!audio) return;
		if (audio.paused) {
			void audio.play()?.catch?.(() => undefined);
		} else {
			audio.pause();
		}
	};

	if (failed) {
		return (
			<div className="otv-sb-audio-stage" aria-label={title}>
				<div className="otv-sb-audio-empty" role="alert">
					<span className="icon-[lucide--alert-triangle] block size-5" aria-hidden="true" />
					<span>{t("node.media.loadFailed")}</span>
					<button
						type="button"
						className="otv-sb-back-pill"
						onClick={() => {
							setFailed(false);
							setRetry((count) => count + 1);
						}}
					>
						{t("node.media.retry")}
					</button>
				</div>
			</div>
		);
	}

	return (
		<div className="otv-sb-audio-stage" aria-label={title}>
			<audio
				key={resolvedUrl}
				ref={audioRef}
				src={resolvedUrl}
				preload="metadata"
				onLoadedMetadata={(event) => {
					const next = normalizeDuration(event.currentTarget.duration);
					if (next > 0) setDuration(next);
				}}
				onTimeUpdate={(event) => setCurrentTime(event.currentTarget.currentTime)}
				onPlay={() => setPlaying(true)}
				onPause={() => setPlaying(false)}
				onEnded={() => setPlaying(false)}
				onError={() => {
					setFailed(true);
					setPlaying(false);
				}}
			/>
			<div className="otv-sb-waveform-box">
				<div className="otv-sb-waveform" aria-hidden="true">
					{WAVEFORM_BARS.map((heightPct, index) => {
						const barRatio = (index + 0.5) / WAVEFORM_BARS.length;
						const active = barRatio <= progressRatio;
						return (
							<span
								key={index}
								className={`otv-sb-waveform-bar${active ? " active" : ""}`}
								style={{ height: `${heightPct}%` }}
							/>
						);
					})}
				</div>
				<div
					className="otv-sb-waveform-playhead"
					style={{ left: `${progressRatio * 100}%` }}
					aria-hidden="true"
				/>
				<input
					type="range"
					className="otv-sb-waveform-slider"
					aria-label={t("canvas.storyboard.seekAudio")}
					min={0}
					max={effectiveDuration > 0 ? effectiveDuration : 1}
					step={0.1}
					value={Math.min(currentTime, effectiveDuration > 0 ? effectiveDuration : 1)}
					onChange={(event) => {
						const next = Number(event.target.value) || 0;
						setCurrentTime(next);
						const audio = audioRef.current;
						if (audio) audio.currentTime = next;
					}}
				/>
			</div>
			<div className="otv-sb-audio-controls">
				<span className="otv-sb-audio-time">
					{formatAudioClock(currentTime)} / {formatAudioClock(effectiveDuration > 0 ? effectiveDuration : undefined)}
				</span>
				<button
					type="button"
					className="otv-sb-audio-play-btn"
					aria-label={playing ? t("canvas.storyboard.pauseAudio") : t("canvas.storyboard.playAudio")}
					onClick={togglePlay}
				>
					<span
						className={`${playing ? "icon-[lucide--pause]" : "icon-[lucide--play]"} block size-4`}
						aria-hidden="true"
					/>
				</button>
				<span className="otv-sb-audio-controls-spacer" aria-hidden="true" />
			</div>
		</div>
	);
}

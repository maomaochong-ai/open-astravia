import { useTranslation } from "@astravia-org/plugin-sdk";
import { useEffect, useRef, useState } from "react";
import { useMediaScrubber } from "../studio/use-media-scrubber";

const WAVE_BARS = [9, 17, 13, 22, 16, 25, 14, 19, 11, 21, 15, 18, 10, 16, 12, 20];

export interface ContentAudioPlayerProps {
	src: string;
	title?: string;
	durationHint?: number;
}

function normalizeTime(value: number): number {
	return Number.isFinite(value) && value > 0 ? value : 0;
}

function retryAudioUrl(url: string, retry: number): string {
	if (!retry || url.startsWith("data:") || url.startsWith("blob:")) return url;
	return `${url}${url.includes("?") ? "&" : "?"}retry=${retry}`;
}

function formatTime(value: number, duration?: number): string {
	if (!Number.isFinite(value) || value < 0) return "0:00";
	if (typeof duration === "number" && Number.isFinite(duration) && duration > 0 && duration < 1) {
		return `${Math.min(value, duration).toFixed(1)}s`;
	}
	const seconds = Math.floor(value);
	const minutes = Math.floor(seconds / 60);
	return `${minutes}:${String(seconds % 60).padStart(2, "0")}`;
}

/**
 * Hidden `<audio>` drives real playback state; scrubber and bars follow audio events.
 */
export function ContentAudioPlayer({ src, title, durationHint }: ContentAudioPlayerProps) {
	const { t } = useTranslation();
	const audioRef = useRef<HTMLAudioElement | null>(null);
	const [duration, setDuration] = useState(normalizeTime(durationHint ?? 0));
	const [muted, setMuted] = useState(false);
	const [ready, setReady] = useState(false);
	const [failed, setFailed] = useState(false);
	const [retry, setRetry] = useState(0);
	const resolvedSrc = retryAudioUrl(src, retry);

	const { playing, currentTime, scrubberStep, onSeekPreview, onSeekCommit } = useMediaScrubber({
		mediaRef: audioRef,
		mediaKey: src,
		duration,
	});

	useEffect(() => {
		setDuration(normalizeTime(durationHint ?? 0));
		setMuted(false);
		setReady(false);
		setFailed(false);
		setRetry(0);
	}, [src, durationHint]);

	useEffect(() => {
		const pauseWhenHidden = () => {
			if (document.hidden) audioRef.current?.pause();
		};
		document.addEventListener("visibilitychange", pauseWhenHidden);
		return () => {
			document.removeEventListener("visibilitychange", pauseWhenHidden);
			audioRef.current?.pause();
		};
	}, []);

	const maxDuration = duration > 0 ? duration : 1;
	const progressRatio = duration > 0 ? Math.min(1, currentTime / duration) : 0;

	const togglePlay = () => {
		const audio = audioRef.current;
		if (!audio) return;
		if (audio.paused) {
			void audio.play()?.catch?.(() => undefined);
		} else {
			audio.pause();
		}
	};

	const toggleMute = () => {
		const audio = audioRef.current;
		const next = !muted;
		setMuted(next);
		if (audio) audio.muted = next;
	};

	const seek = (next: number) => {
		const audio = audioRef.current;
		if (audio) audio.currentTime = Math.max(0, Math.min(next, duration > 0 ? duration : next));
		onSeekCommit(next);
	};

	return (
		<div className="relative w-full">
			<div className="cc-audio-player nodrag" role="group" aria-label={title || t("node.audio.player")}>
				<audio
					key={resolvedSrc}
					ref={audioRef}
					className="hidden"
					src={resolvedSrc}
					muted={muted}
					preload="metadata"
					onError={() => {
						setFailed(true);
						setReady(false);
					}}
					onLoadedMetadata={(event) => {
						setReady(true);
						const next = normalizeTime(event.currentTarget.duration);
						if (next > 0) setDuration(next);
					}}
					onDurationChange={(event) => {
						const next = normalizeTime(event.currentTarget.duration);
						if (next > 0) setDuration(next);
					}}
				/>
				<button
					type="button"
					className="cc-audio-play-btn"
					aria-label={t(playing ? "action.pause" : "action.play")}
					onClick={togglePlay}
				>
					<span
						className={`${playing ? "icon-[lucide--pause]" : "icon-[lucide--play]"} block size-3.5`}
						aria-hidden="true"
					/>
				</button>
				<div className="cc-audio-wave-wrap">
					<div className="cc-audio-wave-bars" aria-hidden="true">
						{WAVE_BARS.map((height, index) => (
							<span
								key={index}
								className={`cc-audio-bar${index / WAVE_BARS.length <= progressRatio ? " active" : ""}`}
								style={{ height }}
							/>
						))}
					</div>
					<input
						type="range"
						className="cc-audio-scrubber"
						aria-label={t("node.audio.seek")}
						min={0}
						max={maxDuration}
						step={scrubberStep}
						value={Math.min(currentTime, maxDuration)}
						onChange={(event) => {
							const next = Number(event.target.value);
							onSeekPreview(next);
							seek(next);
						}}
					/>
				</div>
				<span className="cc-audio-time">
					{formatTime(playing ? currentTime : duration, duration)}
				</span>
				{ready ? (
					<button
						type="button"
						className="cc-audio-mute-btn"
						data-testid="audio-mute-btn"
						aria-label={t(muted ? "action.unmute" : "action.mute")}
						title={t(muted ? "action.unmute" : "action.mute")}
						onClick={toggleMute}
					>
						<span
							className={`${muted ? "icon-[lucide--volume-x]" : "icon-[lucide--volume-2]"} block size-4`}
							aria-hidden="true"
						/>
					</button>
				) : null}
			</div>
			{failed ? (
				<div className="cc-recoverable-media" role="alert">
					<span className="icon-[lucide--alert-triangle] block size-5" aria-hidden="true" />
					<span>{t("node.media.loadFailed")}</span>
					<button
						type="button"
						className="cc-recoverable-media-btn nodrag"
						onClick={(event) => {
							event.stopPropagation();
							setFailed(false);
							setRetry((count) => count + 1);
						}}
					>
						{t("node.media.retry")}
					</button>
				</div>
			) : null}
		</div>
	);
}

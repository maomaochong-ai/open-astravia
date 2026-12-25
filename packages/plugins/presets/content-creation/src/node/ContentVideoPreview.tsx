import { useTranslation } from "@astravia-org/plugin-sdk";
import { Slider } from "@astravia-org/ui";
import { type MouseEvent, type SyntheticEvent, useCallback, useEffect, useRef, useState } from "react";

interface ContentVideoPreviewProps {
	src: string;
	/** Reports the measured natural video size so auto-sized nodes can refit their box. */
	onNaturalSize?: (width: number, height: number) => void;
}

/** Upstream `formatMediaTime` (utils/mediaPlayback.ts): sub-second clips show one decimal. */
function formatMediaTime(value: number, duration?: number): string {
	if (!Number.isFinite(value) || value < 0) return "0:00";
	const clamp = (sec: number) => (typeof duration === "number" && Number.isFinite(duration) && duration > 0 ? Math.min(sec, duration) : sec);
	if (typeof duration === "number" && Number.isFinite(duration) && duration > 0 && duration < 1) {
		return `${clamp(value).toFixed(1)}s`;
	}
	const safe = value <= 0 ? 0 : value;
	const minutes = Math.floor(safe / 60);
	const seconds = Math.floor(safe % 60);
	return `${minutes}:${seconds < 10 ? "0" : ""}${seconds}`;
}

/**
 * Mirrors upstream VideoNode's transport: video element with click-to-play and a
 * hover-revealed overlay HUD (play, current time, scrubber, total time, mute).
 */
export function ContentVideoPreview({ src, onNaturalSize }: ContentVideoPreviewProps) {
	const { t } = useTranslation();
	const videoRef = useRef<HTMLVideoElement>(null);
	const [playing, setPlaying] = useState(false);
	const [muted, setMuted] = useState(false);
	const [currentTime, setCurrentTime] = useState(0);
	const [duration, setDuration] = useState(0);

	useEffect(() => {
		setPlaying(false);
		setMuted(false);
		setCurrentTime(0);
		setDuration(0);
		return () => videoRef.current?.pause();
	}, [src]);

	const togglePlay = useCallback((event?: MouseEvent) => {
		event?.stopPropagation();
		const video = videoRef.current;
		if (!video) return;
		if (video.paused) {
			void video.play().catch(() => setPlaying(false));
			return;
		}
		video.pause();
	}, []);

	const onLoadedMetadata = useCallback(
		(event: SyntheticEvent<HTMLVideoElement>) => {
			const next = event.currentTarget.duration;
			if (Number.isFinite(next) && next > 0) setDuration(next);
			const { videoWidth, videoHeight } = event.currentTarget;
			if (videoWidth > 0 && videoHeight > 0) onNaturalSize?.(videoWidth, videoHeight);
		},
		[onNaturalSize],
	);

	const onTimeUpdate = useCallback((event: SyntheticEvent<HTMLVideoElement>) => {
		const next = event.currentTarget.currentTime;
		if (Number.isFinite(next) && next >= 0) setCurrentTime(next);
	}, []);

	const handleSeek = useCallback((values: number[]) => {
		const video = videoRef.current;
		const next = values[0];
		if (!video || next === undefined) return;
		video.currentTime = next;
		setCurrentTime(next);
	}, []);

	const toggleMute = useCallback((event: MouseEvent) => {
		event.stopPropagation();
		const video = videoRef.current;
		if (!video) return;
		video.muted = !video.muted;
		setMuted(video.muted);
	}, []);

	const maxDuration = duration > 0 ? duration : 1;

	return (
		<div className="otv-original-preview relative h-full w-full">
			<video
				ref={videoRef}
				className="block h-full w-full"
				src={src}
				muted={muted}
				playsInline
				loop
				preload="metadata"
				draggable={false}
				onLoadedMetadata={onLoadedMetadata}
				onDurationChange={onLoadedMetadata}
				onTimeUpdate={onTimeUpdate}
				onPlay={() => setPlaying(true)}
				onPause={() => setPlaying(false)}
				onEnded={() => setPlaying(false)}
				onClick={togglePlay}
			/>
			<div
				className="otv-video-hud nodrag nowheel"
				data-content-video-controls
				onClick={(event) => event.stopPropagation()}
			>
				<VideoControlButton
					label={t(playing ? "action.pause" : "action.play")}
					icon={playing ? "icon-[lucide--pause]" : "icon-[lucide--play]"}
					onClick={togglePlay}
				/>
				<span className="otv-video-hud-time">{formatMediaTime(currentTime, duration)}</span>
				<Slider
					className="otv-video-hud-scrubber"
					value={[Math.min(currentTime, maxDuration)]}
					min={0}
					max={maxDuration}
					step={0.1}
					disabled={duration <= 0}
					aria-label={t("action.seekVideo")}
					onValueChange={handleSeek}
				/>
				<span className="otv-video-hud-time">{formatMediaTime(duration, duration)}</span>
				<VideoControlButton
					label={t(muted ? "action.unmute" : "action.mute")}
					icon={muted ? "icon-[lucide--volume-x]" : "icon-[lucide--volume-2]"}
					onClick={toggleMute}
				/>
			</div>
		</div>
	);
}

function VideoControlButton({
	label,
	icon,
	onClick,
}: {
	label: string;
	icon: string;
	onClick: (event: MouseEvent) => void;
}) {
	return (
		<button
			type="button"
			className="otv-video-hud-btn"
			title={label}
			aria-label={label}
			onClick={onClick}
		>
			<span className={`${icon} block size-3`} aria-hidden="true" />
		</button>
	);
}

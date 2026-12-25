/** Minimal structural target of an HTMLVideoElement used for film review seeking. */
export interface FilmSeekTarget {
	currentTime: number;
	duration: number;
	pause: () => void;
	scrollIntoView?: (options?: ScrollIntoViewOptions) => void;
}

/** Pause the film and seek to a timestamp, clamped to the video duration. */
export function seekFilm(video: FilmSeekTarget | null | undefined, seconds: number): void {
	if (!video || !Number.isFinite(seconds)) return;
	video.pause();
	const max = Number.isFinite(video.duration) ? video.duration : Number.POSITIVE_INFINITY;
	video.currentTime = Math.max(0, Math.min(seconds, max));
	video.scrollIntoView?.({ block: "center" });
}

/** Format seconds as mm:ss with an optional tenths digit, matching the upstream review clock. */
export function filmClock(seconds: number): string {
	const safe = Math.max(0, seconds);
	const whole = Math.floor(safe);
	const tenth = Math.floor(safe * 10) % 10;
	const minutes = Math.floor(whole / 60);
	const rest = whole % 60;
	const base = `${String(minutes).padStart(2, "0")}:${String(rest).padStart(2, "0")}`;
	return tenth ? `${base}.${tenth}` : base;
}

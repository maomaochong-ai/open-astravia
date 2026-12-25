export interface ProbedMediaMetrics {
	width?: number;
	height?: number;
	duration?: number;
}

const METADATA_TIMEOUT_MS = 4000;

function positive(value: number | undefined): number | undefined {
	return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined;
}

function validImageSize(width: number, height: number): { width: number; height: number } | undefined {
	return width > 0 && height > 0 ? { width, height } : undefined;
}

const MAX_BITMAP_PROBE_BYTES = 64 * 1024 * 1024;

async function probeImage(blob: Blob): Promise<ProbedMediaMetrics> {
	if (typeof globalThis.createImageBitmap !== "function") return {};
	if (blob.size > MAX_BITMAP_PROBE_BYTES) return {};
	try {
		const bitmap = await globalThis.createImageBitmap(blob);
		try {
			const size = validImageSize(bitmap.width, bitmap.height);
			return size ? { width: size.width, height: size.height } : {};
		} finally {
			bitmap.close();
		}
	} catch {
		return {};
	}
}

function probeTimedElement(tag: "video" | "audio", url: string): Promise<ProbedMediaMetrics> {
	if (typeof document === "undefined") return Promise.resolve({});
	return new Promise((resolve) => {
		const element = document.createElement(tag);
		let settled = false;
		const finish = (metrics: ProbedMediaMetrics) => {
			if (settled) return;
			settled = true;
			window.clearTimeout(timer);
			element.onloadedmetadata = null;
			element.onerror = null;
			element.removeAttribute("src");
			resolve(metrics);
		};
		const timer = window.setTimeout(() => finish({}), METADATA_TIMEOUT_MS);
		element.preload = "metadata";
		element.muted = true;
		element.onloadedmetadata = () => {
			if (tag === "video") {
				const video = element as HTMLVideoElement;
				const width = positive(video.videoWidth);
				const height = positive(video.videoHeight);
				const duration = positive(video.duration);
				finish({
					...(width !== undefined && height !== undefined ? { width, height } : {}),
					...(duration !== undefined ? { duration } : {}),
				});
				return;
			}
			const duration = positive((element as HTMLAudioElement).duration);
			finish(duration !== undefined ? { duration } : {});
		};
		element.onerror = () => finish({});
		try {
			element.src = url;
		} catch {
			finish({});
		}
	});
}

/**
 * Best-effort natural dimensions/duration for an imported media file. A probe failure
 * (`{}`) never blocks an import; the canvas re-measures when the media renders.
 */
export async function probeMediaMetrics(blob: Blob, mimeType: string): Promise<ProbedMediaMetrics> {
	if (mimeType.startsWith("image/")) return await probeImage(blob);
	if (typeof URL === "undefined" || typeof URL.createObjectURL !== "function") return {};
	const url = URL.createObjectURL(blob);
	try {
		if (mimeType.startsWith("video/")) return await probeTimedElement("video", url);
		if (mimeType.startsWith("audio/")) return await probeTimedElement("audio", url);
		return {};
	} finally {
		URL.revokeObjectURL(url);
	}
}

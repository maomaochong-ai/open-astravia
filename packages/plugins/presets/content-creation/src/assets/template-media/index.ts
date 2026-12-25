import cyberChanganImage1 from "./cyber-changan-image-1.webp";
import cyberChanganImage2 from "./cyber-changan-image-2.webp";
import cyberChanganVideo1 from "./cyber-changan-video-1.mp4";
import cyberChanganVideo2 from "./cyber-changan-video-2.mp4";
import cyberChanganVoice from "./cyber-changan-voice.wav";
import neonRainImage1 from "./neon-rain-image-1.webp";
import neonRainImage2 from "./neon-rain-image-2.webp";
import neonRainVideo1 from "./neon-rain-video-1.mp4";
import neonRainVideo2 from "./neon-rain-video-2.mp4";
import neonRainVoice from "./neon-rain-voice.wav";

export type TemplateMediaKind = "image" | "video" | "audio";

export interface TemplateMediaAsset {
	readonly url: string;
	readonly kind: TemplateMediaKind;
	readonly mimeType: string;
	readonly name: string;
}

/**
 * (commit 3f9b254a670553b89fbab492ce5c251fd03c7546, Apache-2.0).
 */
export const TEMPLATE_MEDIA_ASSETS = {
	neonRainImage1: { url: neonRainImage1, kind: "image", mimeType: "image/webp", name: "neon-rain-image-1.webp" },
	neonRainImage2: { url: neonRainImage2, kind: "image", mimeType: "image/webp", name: "neon-rain-image-2.webp" },
	neonRainVideo1: { url: neonRainVideo1, kind: "video", mimeType: "video/mp4", name: "neon-rain-video-1.mp4" },
	neonRainVideo2: { url: neonRainVideo2, kind: "video", mimeType: "video/mp4", name: "neon-rain-video-2.mp4" },
	neonRainVoice: { url: neonRainVoice, kind: "audio", mimeType: "audio/wav", name: "neon-rain-voice.wav" },
	cyberChanganImage1: {
		url: cyberChanganImage1,
		kind: "image",
		mimeType: "image/webp",
		name: "cyber-changan-image-1.webp",
	},
	cyberChanganImage2: {
		url: cyberChanganImage2,
		kind: "image",
		mimeType: "image/webp",
		name: "cyber-changan-image-2.webp",
	},
	cyberChanganVideo1: {
		url: cyberChanganVideo1,
		kind: "video",
		mimeType: "video/mp4",
		name: "cyber-changan-video-1.mp4",
	},
	cyberChanganVideo2: {
		url: cyberChanganVideo2,
		kind: "video",
		mimeType: "video/mp4",
		name: "cyber-changan-video-2.mp4",
	},
	cyberChanganVoice: {
		url: cyberChanganVoice,
		kind: "audio",
		mimeType: "audio/wav",
		name: "cyber-changan-voice.wav",
	},
} as const satisfies Record<string, TemplateMediaAsset>;

export type TemplateMediaAssetKey = keyof typeof TEMPLATE_MEDIA_ASSETS;

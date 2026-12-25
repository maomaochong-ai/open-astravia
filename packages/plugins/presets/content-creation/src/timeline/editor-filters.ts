import type { TimelineClip } from "../project/types";

export type SubtitlePresetId = "classic" | "cinema" | "vivid";

export interface SubtitlePreset {
	readonly id: SubtitlePresetId;
	readonly fontSizeFactor: number;
	readonly color: string;
	readonly outlineColor: string;
	readonly alignment: "top" | "middle" | "bottom";
}

export const SUBTITLE_STYLE_PRESETS: Record<SubtitlePresetId, SubtitlePreset> = {
	classic: {
		id: "classic",
		fontSizeFactor: 1,
		color: "var(--od-neutral-n0)",
		outlineColor: "var(--od-neutral-n11)",
		alignment: "bottom",
	},
	cinema: {
		id: "cinema",
		fontSizeFactor: 1.1,
		color: "var(--od-gold)",
		outlineColor: "var(--od-neutral-n11)",
		alignment: "bottom",
	},
	vivid: {
		id: "vivid",
		fontSizeFactor: 1.15,
		color: "var(--otv-warning)",
		outlineColor: "var(--od-neutral-n11)",
		alignment: "bottom",
	},
};

/** Hex fallbacks used when CSS colors/tokens cannot be resolved (SSR, no document, invalid values). */
export const SUBTITLE_PRESET_HEX_FALLBACKS: Record<SubtitlePresetId, { color: string; outlineColor: string }> = {
	classic: { color: "#ffffff", outlineColor: "#000000" },
	cinema: { color: "#facc15", outlineColor: "#111827" },
	vivid: { color: "#f59e0b", outlineColor: "#111827" },
};

const cssColorCache = new Map<string, string>();

function normalizeHexColor(value: string): string | null {
	const trimmed = value.trim();
	if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) return trimmed.toLowerCase();
	if (/^#[0-9a-fA-F]{3}$/.test(trimmed)) {
		const [, r, g, b] = /^#([0-9a-fA-F])([0-9a-fA-F])([0-9a-fA-F])$/.exec(trimmed) ?? [];
		if (r && g && b) return `#${r}${r}${g}${g}${b}${b}`.toLowerCase();
	}
	return null;
}

function rgbStringToHex(value: string): string | null {
	const match = /rgba?\(\s*([0-9.]+)[,\s]+([0-9.]+)[,\s]+([0-9.]+)/i.exec(value);
	if (!match) return null;
	const channels = [match[1], match[2], match[3]].map((part) => {
		const parsed = Number(part);
		return Number.isFinite(parsed) ? Math.max(0, Math.min(255, Math.round(parsed))) : null;
	});
	if (channels.some((channel) => channel === null)) return null;
	return `#${channels.map((channel) => (channel as number).toString(16).padStart(2, "0")).join("")}`;
}

/** Normalize any CSS color / token expression to `#rrggbb` for preview + ASS rendering. */
export function resolveCssColorToHex(value: string, fallback: string): string {
	const fallbackHex = normalizeHexColor(fallback) ?? "#000000";
	if (!value.trim()) return fallbackHex;
	const direct = normalizeHexColor(value);
	if (direct) return direct;
	const cached = cssColorCache.get(value);
	if (cached) return cached;
	if (typeof document === "undefined" || typeof getComputedStyle !== "function") return fallbackHex;
	try {
		const probe = document.createElement("span");
		probe.style.position = "absolute";
		probe.style.visibility = "hidden";
		probe.style.pointerEvents = "none";
		probe.style.color = value;
		document.body.appendChild(probe);
		const computed = getComputedStyle(probe).color;
		probe.remove();
		const hex = rgbStringToHex(computed);
		if (hex) {
			cssColorCache.set(value, hex);
			return hex;
		}
	} catch {
		// ignore DOM failures and fall through to the fallback hex
	}
	return fallbackHex;
}

export interface SubtitleStyleInput {
	fontSize: number;
	color: string;
	outlineColor: string;
	alignment: "top" | "middle" | "bottom";
}

export const SUBTITLE_PRESET_IDS: readonly SubtitlePresetId[] = ["classic", "cinema", "vivid"];

/** Resolve the render/export subtitle style from the project subtitle settings + selected preset. */
export function resolveSubtitleStyle(base: SubtitleStyleInput, preset: SubtitlePresetId): SubtitleStyleInput {
	const selected = SUBTITLE_STYLE_PRESETS[preset];
	const fallback = SUBTITLE_PRESET_HEX_FALLBACKS[preset];
	return {
		fontSize: Math.round(base.fontSize * selected.fontSizeFactor),
		color: resolveCssColorToHex(selected.color, fallback.color),
		outlineColor: resolveCssColorToHex(selected.outlineColor, fallback.outlineColor),
		alignment: selected.alignment,
	};
}

export type FilterPresetId = "none" | "warm" | "cool" | "mono" | "vivid";

export interface FilterPreset {
	readonly id: FilterPresetId;
	readonly brightness: number;
	readonly contrast: number;
	readonly saturation: number;
}

export const FILTER_PRESETS: readonly FilterPreset[] = [
	{ id: "none", brightness: 0, contrast: 1, saturation: 1 },
	{ id: "warm", brightness: 0.06, contrast: 1.05, saturation: 1.25 },
	{ id: "cool", brightness: -0.02, contrast: 1.08, saturation: 0.9 },
	{ id: "mono", brightness: 0, contrast: 1.15, saturation: 0 },
	{ id: "vivid", brightness: 0.04, contrast: 1.12, saturation: 1.5 },
];

export function getPreviewCssFilter(
	clip: Pick<TimelineClip, "brightness" | "contrast" | "saturation"> | null | undefined,
): string {
	if (!clip) return "none";
	const brightness = 1 + (clip.brightness ?? 0);
	const contrast = clip.contrast ?? 1;
	const saturation = clip.saturation ?? 1;
	return `brightness(${brightness.toFixed(3)}) contrast(${contrast.toFixed(3)}) saturate(${saturation.toFixed(3)})`;
}

export function activeFilterPreset(clip: Pick<TimelineClip, "brightness" | "contrast" | "saturation"> | null | undefined): FilterPresetId | "custom" {
	if (!clip) return "none";
	const brightness = clip.brightness ?? 0;
	const contrast = clip.contrast ?? 1;
	const saturation = clip.saturation ?? 1;
	for (const preset of FILTER_PRESETS) {
		if (
			Math.abs(preset.brightness - brightness) < 0.005 &&
			Math.abs(preset.contrast - contrast) < 0.005 &&
			Math.abs(preset.saturation - saturation) < 0.005
		) {
			return preset.id;
		}
	}
	return "custom";
}

/**
 */

const STORAGE_KEY = "astravia.content.exportPrefs";
const ASPECTS = ["16:9", "9:16", "1:1", "4:3"] as const;
const RESOLUTIONS = ["720p", "1080p"] as const;
const FPS_OPTIONS = [24, 25, 30] as const;

export type ExportPreferenceAspect = (typeof ASPECTS)[number];
export type ExportPreferenceResolution = (typeof RESOLUTIONS)[number];

export interface StoredExportPreferences {
	aspect: ExportPreferenceAspect;
	resolution: ExportPreferenceResolution;
	fps: number;
	keepOriginalAudio: boolean;
	subtitles: boolean;
}

export type LoadedExportPreferences = Partial<StoredExportPreferences>;

export function loadExportPreferences(): LoadedExportPreferences {
	try {
		const raw = localStorage.getItem(STORAGE_KEY);
		if (!raw) return {};
		const parsed: unknown = JSON.parse(raw);
		if (!parsed || typeof parsed !== "object") return {};
		const record = parsed as Record<string, unknown>;
		const prefs: LoadedExportPreferences = {};
		if (typeof record.aspect === "string" && (ASPECTS as readonly string[]).includes(record.aspect)) {
			prefs.aspect = record.aspect as ExportPreferenceAspect;
		}
		if (typeof record.resolution === "string" && (RESOLUTIONS as readonly string[]).includes(record.resolution)) {
			prefs.resolution = record.resolution as ExportPreferenceResolution;
		}
		if (typeof record.fps === "number" && (FPS_OPTIONS as readonly number[]).includes(record.fps)) {
			prefs.fps = record.fps;
		}
		if (typeof record.keepOriginalAudio === "boolean") prefs.keepOriginalAudio = record.keepOriginalAudio;
		if (typeof record.subtitles === "boolean") prefs.subtitles = record.subtitles;
		return prefs;
	} catch {
		return {};
	}
}

export function saveExportPreferences(values: Partial<StoredExportPreferences>): void {
	try {
		const current = loadExportPreferences();
		localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...current, ...values }));
	} catch {
		// ignore storage quotas / disabled storage
	}
}

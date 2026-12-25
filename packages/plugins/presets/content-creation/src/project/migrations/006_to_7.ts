import type { ConfigRecord, VersionedConfigMigration } from "@astravia/toolkit/versioned-config";

function isRecord(value: unknown): value is ConfigRecord {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** v6 → v7: timeline tracks gain optional muted/hidden flags; timeline gains optional subtitles/subtitlePreset. */
export const contentProjectMigration006To7: VersionedConfigMigration = {
	fromVersion: 6,
	toVersion: 7,
	migrate(config) {
		const timeline = isRecord(config.timeline) ? config.timeline : { tracks: [] };
		const tracks = Array.isArray(timeline.tracks)
			? timeline.tracks.map((track) => {
					if (!isRecord(track)) return track;
					return {
						...track,
						...(typeof track.muted === "boolean" ? { muted: track.muted } : {}),
						...(typeof track.hidden === "boolean" ? { hidden: track.hidden } : {}),
					};
				})
			: [];
		return {
			...config,
			schemaVersion: 7,
			timeline: {
				...timeline,
				tracks,
				subtitleTrackHidden: timeline.subtitleTrackHidden === true,
			},
		};
	},
};

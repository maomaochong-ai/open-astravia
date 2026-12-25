import { describe, expect, it } from "vitest";
import { hydrateContentProject } from "../src/project/hydrate-project";
import { migrateContentProjectDocument } from "../src/project/migrate-project";
import { serializeContentProject } from "../src/project/serialize-project";
import { CONTENT_CREATION_SCHEMA_VERSION, createContentProject } from "../src/project/types";

describe("content project timeline migration (v6 → v7)", () => {
	it("migrates a v6 file to v7 while preserving tracks, clips and subtitle defaults", () => {
		const project = createContentProject("C:/project", "2026-01-01T00:00:00.000Z");
		project.timeline.tracks[0]!.clips = [
			{ id: "clip-1", trackId: "video-1", assetId: "asset-1", start: 0, duration: 4, sourceIn: 0, speed: 1 },
		];
		const current = serializeContentProject(project);
		const legacyTimeline = {
			tracks: current.timeline.tracks.map((track) => ({
				...track,
				muted: undefined,
				hidden: undefined,
			})),
			subtitles: undefined,
			subtitlePreset: undefined,
		};
		const legacy = {
			...current,
			schemaVersion: 6,
			timeline: JSON.parse(JSON.stringify(legacyTimeline)) as typeof current.timeline,
		};

		const migrated = migrateContentProjectDocument(legacy, null, "C:/project");
		expect(migrated).not.toBeNull();
		expect(migrated?.project.schemaVersion).toBe(CONTENT_CREATION_SCHEMA_VERSION);
		expect(migrated?.project.schemaVersion).toBe(7);
		expect(migrated?.project.timeline.tracks[0]?.clips).toHaveLength(1);
		expect(migrated?.project.timeline.tracks[0]?.clips[0]?.id).toBe("clip-1");
		expect(migrated?.project.timeline.subtitles).toBeUndefined();
		expect(migrated?.project.timeline.subtitlePreset).toBeUndefined();
		expect(migrated?.project.timeline.subtitleTrackHidden).toBe(false);
		expect(migrated?.project.timeline.tracks.some((track) => track.id === "audio-2")).toBe(true);
	});

	it("round-trips v7 timeline subtitles, preset and track flags through serialize + hydrate", () => {
		const project = createContentProject("C:/project", "2026-01-01T00:00:00.000Z");
		project.timeline.tracks[0]!.muted = true;
		project.timeline.tracks[1]!.hidden = true;
		project.timeline.subtitles = [
			{ id: "sub-1", startMs: 500, endMs: 1500, text: "Hello" },
			{ startMs: 2000, endMs: 3000, text: "World", style: "cinema" },
		];
		project.timeline.subtitlePreset = "vivid";
		project.timeline.subtitleTrackHidden = true;

		const file = serializeContentProject(project);
		expect(file.schemaVersion).toBe(7);
		expect(file.timeline.subtitles).toHaveLength(2);
		expect(file.timeline.subtitlePreset).toBe("vivid");
		expect(file.timeline.subtitleTrackHidden).toBe(true);
		expect(file.timeline.tracks[0]?.muted).toBe(true);

		const hydrated = hydrateContentProject(file, "C:/project", {
			schemaVersion: 1,
			projectId: project.projectId,
			updatedAt: file.updatedAt,
			jobs: [],
			nodeStatuses: {},
		} as never);
		expect(hydrated.timeline.subtitles).toEqual(project.timeline.subtitles);
		expect(hydrated.timeline.subtitlePreset).toBe("vivid");
		expect(hydrated.timeline.subtitleTrackHidden).toBe(true);
		expect(hydrated.timeline.tracks[0]?.muted).toBe(true);
		expect(hydrated.timeline.tracks[1]?.hidden).toBe(true);
	});

	it("drops malformed optional timeline fields during hydration", () => {
		const project = createContentProject("C:/project", "2026-01-01T00:00:00.000Z");
		const file = serializeContentProject(project);
		const malformed = {
			...file,
			timeline: {
				...file.timeline,
				subtitles: "not-an-array",
				subtitlePreset: "neon",
				subtitleTrackHidden: "yes",
			},
		} as unknown as typeof file;
		const hydrated = hydrateContentProject(malformed, "C:/project", {
			schemaVersion: 1,
			projectId: project.projectId,
			updatedAt: file.updatedAt,
			jobs: [],
			nodeStatuses: {},
		} as never);
		expect(hydrated.timeline.subtitles).toBeUndefined();
		expect(hydrated.timeline.subtitlePreset).toBeUndefined();
		expect(hydrated.timeline.subtitleTrackHidden).toBe(false);
	});
});

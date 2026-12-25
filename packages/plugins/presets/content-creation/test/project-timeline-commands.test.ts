import { describe, expect, it } from "vitest";
import { applyContentProjectCommands, ContentProjectCommandError } from "../src/project/commands";
import { createContentProject } from "../src/project/types";

function baseProject() {
	const project = createContentProject("C:/project", "2026-01-01T00:00:00.000Z");
	project.revision = 2;
	return project;
}

const NOW = "2026-01-02T00:00:00.000Z";

describe("project timeline commands (v7)", () => {
	it("updates track muted/hidden flags, bumps revision and updatedAt", () => {
		const project = baseProject();
		const next = applyContentProjectCommands(
			project,
			[{ type: "timeline.track.update", trackId: "video-1", muted: true, hidden: true }],
			NOW,
		);
		expect(next.revision).toBe(3);
		expect(next.updatedAt).toBe(NOW);
		expect(next.timeline.tracks[0]).toMatchObject({ id: "video-1", muted: true, hidden: true });
		expect(project.timeline.tracks[0]?.muted).toBeUndefined();

		expect(() =>
			applyContentProjectCommands(project, [{ type: "timeline.track.update", trackId: "missing", muted: true }]),
		).toThrow(ContentProjectCommandError);
		expect(() =>
			applyContentProjectCommands(project, [
				{ type: "timeline.track.update", trackId: "video-1", muted: "yes" as unknown as boolean },
			]),
		).toThrow(ContentProjectCommandError);
	});

	it("adds, updates and deletes subtitle cues by id and index", () => {
		const project = baseProject();
		const added = applyContentProjectCommands(
			project,
			[
				{ type: "timeline.subtitle.add", subtitle: { id: "sub-1", startMs: 0, endMs: 1000, text: "First" } },
				{ type: "timeline.subtitle.add", subtitle: { id: "sub-2", startMs: 2000, endMs: 3000, text: "Second" } },
			],
			NOW,
		);
		expect(added.timeline.subtitles).toHaveLength(2);
		expect(added.timeline.subtitles?.[0]).toMatchObject({ id: "sub-1", text: "First" });

		const updated = applyContentProjectCommands(
			added,
			[{ type: "timeline.subtitle.update", subtitleId: "sub-2", patch: { text: "Updated", endMs: 3500 } }],
			NOW,
		);
		expect(updated.timeline.subtitles?.[1]).toMatchObject({ text: "Updated", endMs: 3500 });

		const updatedByIndex = applyContentProjectCommands(
			updated,
			[{ type: "timeline.subtitle.update", subtitleId: "0", patch: { text: "By index" } }],
			NOW,
		);
		expect(updatedByIndex.timeline.subtitles?.[0]?.text).toBe("By index");

		const deleted = applyContentProjectCommands(
			updatedByIndex,
			[{ type: "timeline.subtitle.delete", subtitleId: "sub-2" }],
			NOW,
		);
		expect(deleted.timeline.subtitles).toHaveLength(1);
		expect(deleted.timeline.subtitles?.[0]?.id).toBe("sub-1");

		expect(() =>
			applyContentProjectCommands(deleted, [{ type: "timeline.subtitle.delete", subtitleId: "missing" }]),
		).toThrow(ContentProjectCommandError);
	});

	it("replaces the whole subtitle list and validates timing/text", () => {
		const project = baseProject();
		const replaced = applyContentProjectCommands(
			project,
			[
				{
					type: "timeline.subtitles.replace",
					subtitles: [
						{ startMs: 1000, endMs: 2000, text: "One" },
						{ startMs: 2000, endMs: 3000, text: "Two" },
					],
				},
			],
			NOW,
		);
		expect(replaced.timeline.subtitles).toHaveLength(2);

		expect(() =>
			applyContentProjectCommands(project, [
				{ type: "timeline.subtitles.replace", subtitles: [{ startMs: 2000, endMs: 1000, text: "Bad" }] },
			]),
		).toThrow(ContentProjectCommandError);
		expect(() =>
			applyContentProjectCommands(project, [
				{ type: "timeline.subtitle.add", subtitle: { startMs: -1, endMs: 1000, text: "Bad" } },
			]),
		).toThrow(ContentProjectCommandError);
		expect(() =>
			applyContentProjectCommands(project, [
				{ type: "timeline.subtitle.add", subtitle: { startMs: 0, endMs: 1000, text: 123 as unknown as string } },
			]),
		).toThrow(ContentProjectCommandError);
	});

	it("sets the subtitle preset and rejects invalid values", () => {
		const project = baseProject();
		const next = applyContentProjectCommands(
			project,
			[{ type: "timeline.subtitle-preset.set", preset: "cinema" }],
			NOW,
		);
		expect(next.timeline.subtitlePreset).toBe("cinema");
		expect(next.revision).toBe(3);
		expect(() =>
			applyContentProjectCommands(project, [
				{ type: "timeline.subtitle-preset.set", preset: "neon" as unknown as "classic" },
			]),
		).toThrow(ContentProjectCommandError);
	});

	it("persists subtitle track visibility and rejects non-boolean values", () => {
		const project = baseProject();
		const hidden = applyContentProjectCommands(
			project,
			[{ type: "timeline.subtitle-track.set", hidden: true }],
			NOW,
		);
		expect(hidden.timeline.subtitleTrackHidden).toBe(true);
		expect(hidden.revision).toBe(3);
		expect(hidden.updatedAt).toBe(NOW);
		expect(project.timeline.subtitleTrackHidden).toBeUndefined();

		const shown = applyContentProjectCommands(
			hidden,
			[{ type: "timeline.subtitle-track.set", hidden: false }],
			NOW,
		);
		expect(shown.timeline.subtitleTrackHidden).toBe(false);
		expect(() =>
			applyContentProjectCommands(project, [
				{ type: "timeline.subtitle-track.set", hidden: "yes" as unknown as boolean },
			]),
		).toThrow(ContentProjectCommandError);
	});
});

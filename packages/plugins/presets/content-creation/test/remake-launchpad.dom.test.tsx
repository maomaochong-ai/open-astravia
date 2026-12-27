// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ContentCreationPluginRuntime } from "../src/plugin/runtime";
import { RemakeStudioPage } from "../src/studio/RemakeStudioPage";
import { STUDIO_SAMPLES } from "../src/studio/sample-workflows";

vi.mock("@astravia-org/plugin-sdk", () => ({
	useTranslation: () => ({ t: (key: string) => key, locale: "zh" }),
}));

function createRuntime() {
	const applyRemakePlan = vi.fn().mockResolvedValue({
		projectId: "project",
		revision: 2,
		nodeCount: 12,
		edgeCount: 14,
		nodeIds: [],
	});
	const saveRemakePlans = vi.fn().mockResolvedValue(undefined);
	const adaptRemakePlan = vi.fn().mockResolvedValue({
		plan: STUDIO_SAMPLES[0]!.plan,
		validation: { ok: true, issues: [] },
	});
	const importTemplateMediaAssets = vi.fn(
		async (_cwd: string | null, files: ReadonlyArray<{ name: string }>) =>
			Object.fromEntries(files.map((file) => [file.name, `asset:${file.name}`])),
	);
	const runtime = {
		remakePlans: { load: vi.fn().mockResolvedValue([]), save: saveRemakePlans },
		workspace: { load: vi.fn().mockResolvedValue({ assets: [], graph: { nodes: [] } }), dispatch: vi.fn() },
		applyRemakePlan,
		adaptRemakePlan,
		importTemplateMediaAssets,
		saveLocalRemakeVideo: vi.fn(async () => ".content-remake/video.mp4"),
		notifyError: vi.fn(),
	} as unknown as ContentCreationPluginRuntime;
	return { runtime, applyRemakePlan, saveRemakePlans, adaptRemakePlan, importTemplateMediaAssets };
}

describe("RemakeStudioPage launchpad (upstream-aligned)", () => {
	afterEach(() => {
		cleanup();
		vi.unstubAllGlobals();
	});

	it("renders the hero, four source tabs, sample picker, start CTA and sample cards", () => {
		const { runtime } = createRuntime();
		const { container } = render(
			<RemakeStudioPage runtime={runtime} cwd="C:/project" onOpenCanvas={vi.fn()} onOpenRemakeEditor={vi.fn()} />,
		);

		expect(container.querySelector(".rmk-page")).toBeTruthy();
		// No eyebrow: the upstream hero is title + subtitle only.
		expect(container.querySelector(".rmk-hero .rmk-eyebrow")).toBeNull();
		expect(container.querySelector(".rmk-hero .rmk-hero-title")).toBeTruthy();
		expect(container.querySelector(".rmk-hero .rmk-hero-sub")).toBeTruthy();

		// Hero poster strip reuses the upstream stills: two duplicated sets of seven posters.
		const strip = container.querySelector(".rmk-poster-strip");
		expect(strip).toBeTruthy();
		expect(strip?.getAttribute("aria-hidden")).toBe("true");
		expect(strip?.querySelectorAll(".rmk-poster-set")).toHaveLength(2);
		const posterImages = Array.from(strip?.querySelectorAll("img") ?? []);
		expect(posterImages).toHaveLength(14);
		expect(posterImages.every((img) => Boolean(img.getAttribute("src")))).toBe(true);

		// Four source tabs in upstream order (story replaces the old collection tab).
		const tabs = ["link", "story", "sample", "local"];
		expect(container.querySelectorAll(".rmk-tab")).toHaveLength(4);
		for (const id of tabs) {
			const tab = screen.getByTestId(`remake-source-${id}`);
			expect(tab.getAttribute("role")).toBe("tab");
			expect(tab.className).toContain("ig-btn");
		}

		// The sample tab lists every sample inline inside the composer card.
		expect(container.querySelector(".rmk-pick-list")).toBeTruthy();
		for (const sample of STUDIO_SAMPLES) {
			const option = screen.getByTestId(`remake-sample-option-${sample.id}`);
			expect(option.getAttribute("aria-pressed")).toBe("false");
		}

		// The "from samples" gallery uses the upstream featured card grid.
		expect(container.querySelector(".rmk-from-samples .cc-featured-grid")).toBeTruthy();
		expect(container.querySelectorAll(".rmk-from-samples .cc-featured-card")).toHaveLength(STUDIO_SAMPLES.length);
		expect(screen.getByTestId("remake-sample-neon-rain")).toBeTruthy();
		expect(screen.getByTestId("remake-sample-cyber-changan")).toBeTruthy();

		// The launch CTA starts disabled until a sample is chosen.
		const cta = screen.getByTestId("remake-launch-cta") as HTMLButtonElement;
		expect(cta.disabled).toBe(true);
		expect(cta.textContent).toBe("studio.remake.start");
	});

	it("switches to the link tab and shows the link field", () => {
		const { runtime } = createRuntime();
		const { container } = render(
			<RemakeStudioPage runtime={runtime} cwd="C:/project" onOpenCanvas={vi.fn()} onOpenRemakeEditor={vi.fn()} />,
		);
		fireEvent.click(screen.getByTestId("remake-source-link"));
		expect(container.querySelector(".rmk-field")).toBeTruthy();
		expect(screen.getByTestId("remake-link-input")).toBeTruthy();
	});

	it("switches to the local tab and shows the dropzone", () => {
		const { runtime } = createRuntime();
		const { container } = render(
			<RemakeStudioPage runtime={runtime} cwd="C:/project" onOpenCanvas={vi.fn()} onOpenRemakeEditor={vi.fn()} />,
		);
		fireEvent.click(screen.getByTestId("remake-source-local"));
		expect(screen.getByTestId("remake-video-drop")).toBeTruthy();
		expect(container.querySelector('input[type="file"]')).toBeTruthy();
	});

	it("applies the selected sample to the canvas with real node cover media", async () => {
		const { runtime, applyRemakePlan, importTemplateMediaAssets } = createRuntime();
		vi.stubGlobal(
			"fetch",
			vi.fn(async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(3) })),
		);
		const onOpenCanvas = vi.fn();
		render(
			<RemakeStudioPage runtime={runtime} cwd="C:/project" onOpenCanvas={onOpenCanvas} onOpenRemakeEditor={vi.fn()} />,
		);
		fireEvent.click(screen.getByTestId("remake-sample-option-neon-rain"));
		fireEvent.click(screen.getByTestId("remake-launch-cta"));
		await waitFor(() => expect(applyRemakePlan).toHaveBeenCalledOnce());
		await waitFor(() => expect(onOpenCanvas).toHaveBeenCalled());
		expect(importTemplateMediaAssets).toHaveBeenCalledOnce();
		expect(applyRemakePlan.mock.calls[0]?.[2]).toMatchObject({
			media: {
				characterImages: expect.arrayContaining([expect.stringMatching(/^asset:/)]),
				shotVideos: expect.arrayContaining([expect.stringMatching(/^asset:/)]),
				outputVideo: expect.stringMatching(/^asset:/),
			},
		});
	});

	it("renders recent remakes as cover cards and falls back when a plan has no cover", async () => {
		const { runtime } = createRuntime();
		const sample = STUDIO_SAMPLES[0]!;
		(runtime.remakePlans.load as ReturnType<typeof vi.fn>).mockResolvedValue([
			{ id: "with-cover", name: "霓虹雨夜", plan: sample.plan, updatedAt: "2026-12-22T00:00:00.000Z", coverUrl: sample.coverUrl },
			{ id: "legacy-cover", name: "霓虹雨夜", plan: sample.plan, updatedAt: "2026-12-21T00:00:00.000Z" },
			{
				id: "no-cover",
				name: "自定义改编",
				plan: { ...sample.plan, adaptedTitle: "自定义改编" },
				updatedAt: "2026-12-20T00:00:00.000Z",
			},
		]);
		render(
			<RemakeStudioPage runtime={runtime} cwd="C:/project" onOpenCanvas={vi.fn()} onOpenRemakeEditor={vi.fn()} />,
		);
		await waitFor(() => expect(screen.getByTestId("remake-recent-with-cover")).toBeTruthy());
		const coverCard = screen.getByTestId("remake-recent-with-cover");
		const legacyCard = screen.getByTestId("remake-recent-legacy-cover");
		const fallbackCard = screen.getByTestId("remake-recent-no-cover");
		expect(coverCard.querySelector(".rmk-recent-poster img")?.getAttribute("src")).toBe(sample.coverUrl);
		expect(legacyCard.querySelector(".rmk-recent-poster img")?.getAttribute("src")).toBe(sample.coverUrl);
		expect(fallbackCard.querySelector(".rmk-recent-poster img")).toBeNull();
		expect(fallbackCard.querySelector(".rmk-recent-fallback")).toBeTruthy();
	});

	it("imports sample media only after the overwrite confirmation is accepted", async () => {
		const { runtime, applyRemakePlan, importTemplateMediaAssets } = createRuntime();
		const fetchMock = vi.fn(async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(3) }));
		vi.stubGlobal("fetch", fetchMock);
		(runtime.workspace.load as ReturnType<typeof vi.fn>).mockResolvedValue({
			assets: [],
			graph: { nodes: [{ id: "existing", kind: "prompt", position: { x: 0, y: 0 }, data: {} }] },
		});
		render(
			<RemakeStudioPage runtime={runtime} cwd="C:/project" onOpenCanvas={vi.fn()} onOpenRemakeEditor={vi.fn()} />,
		);
		fireEvent.click(screen.getByTestId("remake-sample-option-neon-rain"));
		fireEvent.click(screen.getByTestId("remake-launch-cta"));
		await waitFor(() => expect(screen.getByTestId("remake-apply-dialog")).toBeTruthy());
		expect(fetchMock).not.toHaveBeenCalled();
		expect(importTemplateMediaAssets).not.toHaveBeenCalled();
		fireEvent.click(screen.getByTestId("confirm-dialog-cancel"));
		expect(screen.queryByTestId("remake-apply-dialog")).toBeNull();
		expect(importTemplateMediaAssets).not.toHaveBeenCalled();

		fireEvent.click(screen.getByTestId("remake-launch-cta"));
		await waitFor(() => expect(screen.getByTestId("remake-apply-dialog")).toBeTruthy());
		fireEvent.click(screen.getByTestId("confirm-dialog-confirm"));
		await waitFor(() => expect(applyRemakePlan).toHaveBeenCalledOnce());
		expect(importTemplateMediaAssets).toHaveBeenCalledOnce();
	});

	it("records the generated plan to remakePlans before applying", async () => {
		const { runtime, saveRemakePlans } = createRuntime();
		render(
			<RemakeStudioPage runtime={runtime} cwd="C:/project" onOpenCanvas={vi.fn()} onOpenRemakeEditor={vi.fn()} />,
		);
		fireEvent.click(screen.getByTestId("remake-sample-option-neon-rain"));
		fireEvent.click(screen.getByTestId("remake-launch-cta"));
		await waitFor(() => expect(saveRemakePlans).toHaveBeenCalledOnce());
		const [cwd, plans] = saveRemakePlans.mock.calls[0] as [string, unknown[]];
		expect(cwd).toBe("C:/project");
		expect(plans[0]).toMatchObject({ plan: expect.objectContaining({ adaptedTitle: expect.any(String) }) });
	});
	it("switches to the story tab and enables the CTA only with a valid story length", async () => {
		const { runtime, adaptRemakePlan, applyRemakePlan } = createRuntime();
		const { container } = render(
			<RemakeStudioPage runtime={runtime} cwd="C:/project" onOpenCanvas={vi.fn()} onOpenRemakeEditor={vi.fn()} />,
		);
		fireEvent.click(screen.getByTestId("remake-source-story"));
		expect(container.querySelector(".rmk-story-title-card")).toBeTruthy();
		const story = screen.getByTestId("remake-story-input") as HTMLTextAreaElement;
		const cta = screen.getByTestId("remake-launch-cta") as HTMLButtonElement;
		expect(cta.disabled).toBe(true);
		fireEvent.change(story, { target: { value: "很短的正文" } });
		expect(cta.disabled).toBe(true);
		const longStory = "凌晨三点的写字楼，实习生林夏刚把熬了七天的核心方案交上去，第二天却被总监当众抢功。";
		fireEvent.change(story, { target: { value: longStory } });
		expect(cta.disabled).toBe(false);
		fireEvent.click(cta);
		await waitFor(() => expect(adaptRemakePlan).toHaveBeenCalledOnce());
		expect(adaptRemakePlan).toHaveBeenCalledWith(expect.objectContaining({ sourceText: longStory }));
		await waitFor(() => expect(applyRemakePlan).toHaveBeenCalledOnce());
	});

	it("opens the clicked recent remake in the workspace with the upstream landing rule", async () => {
		const { runtime } = createRuntime();
		const sample = STUDIO_SAMPLES[0]!;
		const base = {
			name: "霓虹雨夜",
			plan: sample.plan,
			updatedAt: "2026-12-22T00:00:00.000Z",
			coverUrl: sample.coverUrl,
		};
		(runtime.remakePlans.load as ReturnType<typeof vi.fn>).mockResolvedValue([
			{ ...base, id: "draft", runs: [{ runId: "draft", adaptedTitle: "霓虹雨夜", createdAt: base.updatedAt }] },
			{
				...base,
				id: "produced",
				runs: [{ runId: "produced", adaptedTitle: "霓虹雨夜", createdAt: base.updatedAt }],
				workflow: { projectId: "project", nodeCount: 8, appliedAt: base.updatedAt },
			},
			{
				...base,
				id: "multi",
				runs: [
					{ runId: "run-1", adaptedTitle: "第一版", createdAt: base.updatedAt },
					{ runId: "run-2", adaptedTitle: "第二版", createdAt: base.updatedAt },
				],
			},
		{
			...base,
			id: "multi-ready",
			runs: [
				{
					runId: "run-1",
					adaptedTitle: "第一版",
					createdAt: base.updatedAt,
					plan: sample.plan,
					status: "ready",
					workflow: { projectId: "project", nodeCount: 8, appliedAt: base.updatedAt },
				},
				{ runId: "run-2", adaptedTitle: "第二版", createdAt: base.updatedAt, plan: sample.plan, status: "draft" },
			],
			activeRunId: "run-1",
			workflow: { projectId: "project", nodeCount: 8, appliedAt: base.updatedAt },
		},
		]);
		const onOpenRemakeEditor = vi.fn();
		render(
			<RemakeStudioPage runtime={runtime} cwd="C:/project" onOpenCanvas={vi.fn()} onOpenRemakeEditor={onOpenRemakeEditor} />,
		);
		await waitFor(() => expect(screen.getByTestId("remake-recent-draft")).toBeTruthy());
		const draftCard = screen.getByTestId("remake-recent-draft");
		expect(draftCard.querySelector(".rmk-recent-copy time")).toBeTruthy();
		expect(draftCard.getAttribute("title")).toContain("studio.remake.ws.status.draft");

		fireEvent.click(draftCard);
		await waitFor(() => expect(screen.getByTestId("remake-workspace")).toBeTruthy());
		expect(onOpenRemakeEditor).not.toHaveBeenCalled();
		expect(screen.getByTestId("remake-ws-step-2").getAttribute("aria-selected")).toBe("true");
		expect((screen.getByTestId("remake-ws-step-3") as HTMLButtonElement).disabled).toBe(true);
		expect(screen.getByTestId("remake-ws-back")).toBeTruthy();
		expect(screen.getByTestId("remake-ws-new-source")).toBeTruthy();

		fireEvent.click(screen.getByTestId("remake-ws-back"));
		await waitFor(() => expect(screen.getByTestId("remake-launchpad")).toBeTruthy());

		fireEvent.click(screen.getByTestId("remake-recent-produced"));
		await waitFor(() => expect(screen.getByTestId("remake-workspace")).toBeTruthy());
		expect(screen.getByTestId("remake-ws-step-3").getAttribute("aria-selected")).toBe("true");

		fireEvent.click(screen.getByTestId("remake-ws-back"));
		await waitFor(() => expect(screen.getByTestId("remake-launchpad")).toBeTruthy());
		fireEvent.click(screen.getByTestId("remake-recent-multi"));
		await waitFor(() => expect(screen.getByTestId("remake-workspace")).toBeTruthy());
		expect(screen.getByTestId("remake-ws-step-1").getAttribute("aria-selected")).toBe("true");

		// A multi-version record that also has a workflow still opens on its breakdown page (upstream `landing: source`).
		fireEvent.click(screen.getByTestId("remake-ws-back"));
		await waitFor(() => expect(screen.getByTestId("remake-launchpad")).toBeTruthy());
		fireEvent.click(screen.getByTestId("remake-recent-multi-ready"));
		await waitFor(() => expect(screen.getByTestId("remake-workspace")).toBeTruthy());
		expect(screen.getByTestId("remake-ws-step-1").getAttribute("aria-selected")).toBe("true");
	});

	it("advances to step 3 after applying from a user-navigated step 2", async () => {
		const { runtime, applyRemakePlan } = createRuntime();
		const sample = STUDIO_SAMPLES[0]!;
		const draft = {
			id: "draft",
			name: "霓虹雨夜",
			plan: sample.plan,
			updatedAt: "2026-12-22T00:00:00.000Z",
			runs: [{ runId: "draft", adaptedTitle: "霓虹雨夜", createdAt: "2026-12-22T00:00:00.000Z" }],
		};
		(runtime.remakePlans.load as ReturnType<typeof vi.fn>).mockResolvedValue([draft]);
		render(
			<RemakeStudioPage runtime={runtime} cwd="C:/project" onOpenCanvas={vi.fn()} onOpenRemakeEditor={vi.fn()} />,
		);
		await waitFor(() => expect(screen.getByTestId("remake-recent-draft")).toBeTruthy());
		fireEvent.click(screen.getByTestId("remake-recent-draft"));
		await waitFor(() => expect(screen.getByTestId("remake-workspace")).toBeTruthy());
		// Walk step 1 → step 2 through the UI first; applying must still land on step 3.
		fireEvent.click(screen.getByTestId("remake-ws-step-1"));
		fireEvent.click(screen.getByTestId("remake-ws-continue"));
		expect(screen.getByTestId("remake-ws-step-2").getAttribute("aria-selected")).toBe("true");
		fireEvent.click(screen.getByTestId("remake-ws-apply"));
		await waitFor(() => expect(applyRemakePlan).toHaveBeenCalledOnce());
		await waitFor(() =>
			expect(screen.getByTestId("remake-ws-step-3").getAttribute("aria-selected")).toBe("true"),
		);
	});

	it("switches workspace steps, respects locking and opens the Remake workbench from step 2", async () => {
		const { runtime } = createRuntime();
		const sample = STUDIO_SAMPLES[0]!;
		(runtime.remakePlans.load as ReturnType<typeof vi.fn>).mockResolvedValue([
			{
				id: "draft",
				name: "霓虹雨夜",
				plan: sample.plan,
				updatedAt: "2026-12-22T00:00:00.000Z",
				runs: [{ runId: "draft", adaptedTitle: "霓虹雨夜", createdAt: "2026-12-22T00:00:00.000Z" }],
			},
		]);
		const onOpenRemakeEditor = vi.fn();
		render(
			<RemakeStudioPage runtime={runtime} cwd="C:/project" onOpenCanvas={vi.fn()} onOpenRemakeEditor={onOpenRemakeEditor} />,
		);
		await waitFor(() => expect(screen.getByTestId("remake-recent-draft")).toBeTruthy());
		fireEvent.click(screen.getByTestId("remake-recent-draft"));
		await waitFor(() => expect(screen.getByTestId("remake-workspace")).toBeTruthy());

		fireEvent.click(screen.getByTestId("remake-ws-step-1"));
		expect(screen.getByTestId("remake-ws-step-1").getAttribute("aria-selected")).toBe("true");
		expect(screen.getByTestId("remake-ws-breakdown")).toBeTruthy();
		expect(screen.getByTestId("remake-ws-runs")).toBeTruthy();

		fireEvent.click(screen.getByTestId("remake-ws-continue"));
		expect(screen.getByTestId("remake-ws-step-2").getAttribute("aria-selected")).toBe("true");
		expect(screen.getByTestId("remake-ws-cast")).toBeTruthy();
		fireEvent.click(screen.getByTestId("remake-ws-edit"));
		expect(onOpenRemakeEditor).toHaveBeenCalledOnce();
	});

	it("notifies and stays in the hub when opening a recent record fails", async () => {
		const { runtime } = createRuntime();
		const sample = STUDIO_SAMPLES[0]!;
		const load = runtime.remakePlans.load as ReturnType<typeof vi.fn>;
		load.mockResolvedValueOnce([
			{ id: "draft", name: "霓虹雨夜", plan: sample.plan, updatedAt: "2026-12-22T00:00:00.000Z" },
		]);
		load.mockRejectedValueOnce(new Error("storage failed"));
		render(
			<RemakeStudioPage runtime={runtime} cwd="C:/project" onOpenCanvas={vi.fn()} onOpenRemakeEditor={vi.fn()} />,
		);
		await waitFor(() => expect(screen.getByTestId("remake-recent-draft")).toBeTruthy());
		fireEvent.click(screen.getByTestId("remake-recent-draft"));
		await waitFor(() => expect(runtime.notifyError).toHaveBeenCalled());
		expect(screen.getByTestId("remake-launchpad")).toBeTruthy();
		expect(screen.queryByTestId("remake-workspace")).toBeNull();
	});

	it("applies a draft from the workspace, records the workflow and unlocks production", async () => {
		const { runtime, applyRemakePlan, saveRemakePlans } = createRuntime();
		const sample = STUDIO_SAMPLES[0]!;
		const draft = {
			id: "draft",
			name: "霓虹雨夜",
			plan: sample.plan,
			updatedAt: "2026-12-22T00:00:00.000Z",
			runs: [{ runId: "draft", adaptedTitle: "霓虹雨夜", createdAt: "2026-12-22T00:00:00.000Z" }],
		};
		(runtime.remakePlans.load as ReturnType<typeof vi.fn>).mockResolvedValue([draft]);
		const onOpenCanvas = vi.fn();
		render(
			<RemakeStudioPage runtime={runtime} cwd="C:/project" onOpenCanvas={onOpenCanvas} onOpenRemakeEditor={vi.fn()} />,
		);
		await waitFor(() => expect(screen.getByTestId("remake-recent-draft")).toBeTruthy());
		fireEvent.click(screen.getByTestId("remake-recent-draft"));
		await waitFor(() => expect(screen.getByTestId("remake-workspace")).toBeTruthy());
		fireEvent.click(screen.getByTestId("remake-ws-apply"));
		await waitFor(() => expect(applyRemakePlan).toHaveBeenCalledOnce());
		expect(applyRemakePlan.mock.calls[0]?.[2]).toMatchObject({ idPrefix: expect.stringContaining("remake-") });
		await waitFor(() =>
			expect(screen.getByTestId("remake-ws-step-3").getAttribute("aria-selected")).toBe("true"),
		);
		const saved = saveRemakePlans.mock.calls.at(-1)?.[1] as Array<{ id: string; workflow?: unknown }>;
		expect(saved.find((item) => item.id === "draft")?.workflow).toBeTruthy();
		expect(onOpenCanvas).not.toHaveBeenCalled();
	});

	it("renders breakdown evidence, formula and relation graph, and autosaves inline edits", async () => {
		const { runtime, saveRemakePlans } = createRuntime();
		const sample = STUDIO_SAMPLES[0]!;
		const record = {
			id: "draft",
			name: sample.title,
			plan: sample.plan,
			updatedAt: "2026-12-22T00:00:00.000Z",
			coverUrl: sample.coverUrl,
			source: {
				kind: "sample" as const,
				title: sample.title,
				summary: sample.sourceSummary,
				aspectRatio: sample.aspectRatio,
				durationSec: 10,
				sampleId: sample.id,
			},
			runs: [{ runId: "draft", adaptedTitle: sample.plan.adaptedTitle, createdAt: "2026-12-22T00:00:00.000Z", plan: sample.plan, status: "draft" as const }],
			activeRunId: "draft",
		};
		(runtime.remakePlans.load as ReturnType<typeof vi.fn>).mockResolvedValue([record]);
		const { container } = render(
			<RemakeStudioPage runtime={runtime} cwd="C:/project" onOpenCanvas={vi.fn()} onOpenRemakeEditor={vi.fn()} />,
		);
		await waitFor(() => expect(screen.getByTestId("remake-recent-draft")).toBeTruthy());
		fireEvent.click(screen.getByTestId("remake-recent-draft"));
		await waitFor(() => expect(screen.getByTestId("remake-workspace")).toBeTruthy());
		fireEvent.click(screen.getByTestId("remake-ws-step-1"));
		expect(screen.getByTestId("remake-ws-evidence")).toBeTruthy();
		expect(screen.getByTestId("remake-ws-formula-hook")).toBeTruthy();
		expect(container.querySelectorAll(".rmk-ws-formula-item")).toHaveLength(4);
		expect(container.querySelector(".rmk-ws-graph")).toBeTruthy();
		expect(container.querySelectorAll(".rmk-ws-graph edge, .rmk-ws-graph-edge").length).toBeGreaterThan(0);

		fireEvent.click(screen.getByTestId("remake-ws-step-2"));
		const nameInput = screen.getAllByLabelText("remake.character.name")[0] as HTMLInputElement;
		fireEvent.change(nameInput, { target: { value: "王五" } });
		expect(container.querySelector(".rmk-ws-cast-photo")?.textContent).toBe("王");
		await waitFor(() => expect(saveRemakePlans).toHaveBeenCalled(), { timeout: 2500 });
		const saved = saveRemakePlans.mock.calls.at(-1)?.[1] as Array<{ id: string; plan: { characters: Array<{ name: string }> } }>;
		expect(saved[0]?.plan.characters[0]?.name).toBe("王五");
	});

	it("shows the production stage in step 3 and sends adapt again back to step 1 without cloning the run", async () => {
		const { runtime, saveRemakePlans } = createRuntime();
		const sample = STUDIO_SAMPLES[0]!;
		const record = {
			id: "produced",
			name: sample.title,
			plan: sample.plan,
			updatedAt: "2026-12-22T00:00:00.000Z",
			runs: [
				{
					runId: "run-1",
					adaptedTitle: sample.plan.adaptedTitle,
					createdAt: "2026-12-22T00:00:00.000Z",
					plan: sample.plan,
					status: "ready" as const,
					workflow: { projectId: "project", nodeCount: 8, appliedAt: "2026-12-22T00:00:00.000Z", nodeIds: [] },
				},
			],
			activeRunId: "run-1",
			workflow: { projectId: "project", nodeCount: 8, appliedAt: "2026-12-22T00:00:00.000Z", nodeIds: [] },
		};
		(runtime.remakePlans.load as ReturnType<typeof vi.fn>).mockResolvedValue([record]);
		render(
			<RemakeStudioPage runtime={runtime} cwd="C:/project" onOpenCanvas={vi.fn()} onOpenRemakeEditor={vi.fn()} />,
		);
		await waitFor(() => expect(screen.getByTestId("remake-recent-produced")).toBeTruthy());
		fireEvent.click(screen.getByTestId("remake-recent-produced"));
		await waitFor(() => expect(screen.getByTestId("remake-workspace")).toBeTruthy());
		expect(screen.getByTestId("remake-production-stage")).toBeTruthy();
		const callsBefore = saveRemakePlans.mock.calls.length;
		fireEvent.click(screen.getByTestId("remake-ws-adapt-again"));
		await waitFor(() => expect(screen.getByTestId("remake-ws-step-1").getAttribute("aria-selected")).toBe("true"));
		// Upstream: step 3's "用这部原片再改一版" only returns to step 1 — it does not clone the run.
		expect(saveRemakePlans.mock.calls.length).toBe(callsBefore);
	});

	it("duplicates the current run from step 2 and lands on the new draft", async () => {
		const { runtime, saveRemakePlans } = createRuntime();
		const sample = STUDIO_SAMPLES[0]!;
		const record = {
			id: "produced",
			name: sample.title,
			plan: sample.plan,
			updatedAt: "2026-12-22T00:00:00.000Z",
			runs: [
				{
					runId: "run-1",
					adaptedTitle: sample.plan.adaptedTitle,
					createdAt: "2026-12-22T00:00:00.000Z",
					plan: sample.plan,
					status: "ready" as const,
					workflow: { projectId: "project", nodeCount: 8, appliedAt: "2026-12-22T00:00:00.000Z", nodeIds: [] },
				},
			],
			activeRunId: "run-1",
			workflow: { projectId: "project", nodeCount: 8, appliedAt: "2026-12-22T00:00:00.000Z", nodeIds: [] },
		};
		(runtime.remakePlans.load as ReturnType<typeof vi.fn>).mockResolvedValue([record]);
		render(
			<RemakeStudioPage runtime={runtime} cwd="C:/project" onOpenCanvas={vi.fn()} onOpenRemakeEditor={vi.fn()} />,
		);
		await waitFor(() => expect(screen.getByTestId("remake-recent-produced")).toBeTruthy());
		fireEvent.click(screen.getByTestId("remake-recent-produced"));
		await waitFor(() => expect(screen.getByTestId("remake-workspace")).toBeTruthy());
		fireEvent.click(screen.getByTestId("remake-ws-step-2"));
		const duplicate = await screen.findByTestId("remake-ws-duplicate-run");
		fireEvent.click(duplicate);
		await waitFor(() => expect(screen.getByTestId("remake-ws-step-2").getAttribute("aria-selected")).toBe("true"));
		await waitFor(() => {
			const saved = saveRemakePlans.mock.calls.at(-1)?.[1] as Array<{ id: string; runs: unknown[] }>;
			expect(saved[0]?.runs).toHaveLength(2);
		});
	});
});

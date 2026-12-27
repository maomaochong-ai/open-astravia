// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ContentCreationPluginRuntime } from "../src/plugin/runtime";
import { filmClock, seekFilm } from "../src/remake/film-review";
import { RemakeStudioPage } from "../src/studio/RemakeStudioPage";
import { STUDIO_SAMPLES } from "../src/studio/sample-workflows";

vi.mock("@astravia-org/plugin-sdk", () => ({
	useTranslation: () => ({ t: (key: string) => key, locale: "zh" }),
}));

const sample = STUDIO_SAMPLES[0]!;

function draftRecord() {
	return {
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
		runs: [
			{
				runId: "draft",
				adaptedTitle: sample.plan.adaptedTitle,
				createdAt: "2026-12-22T00:00:00.000Z",
				plan: sample.plan,
				status: "draft" as const,
			},
		],
		activeRunId: "draft",
	};
}

function producedRecord() {
	const leadId = sample.plan.characters[0]!.id;
	const nodeMap = {
		characters: { [leadId]: "n-char-0", [sample.plan.characters[1]!.id]: "n-char-1" },
		scenes: { [sample.plan.scenes[0]!.id]: "n-scene-0" },
		shotPrompts: ["n-shot-1-prompt"],
		shotVideos: ["n-shot-1-video"],
		outputNodeId: "n-output",
	};
	const workflow = {
		projectId: "project",
		nodeCount: 6,
		appliedAt: "2026-12-22T00:00:00.000Z",
		nodeIds: ["n-char-0", "n-char-1", "n-scene-0", "n-shot-1-video", "n-output"],
		nodeMap,
	};
	return {
		id: "produced",
		name: sample.title,
		plan: sample.plan,
		updatedAt: "2026-12-22T00:00:00.000Z",
		coverUrl: sample.coverUrl,
		runs: [
			{
				runId: "run-1",
				adaptedTitle: sample.plan.adaptedTitle,
				createdAt: "2026-12-22T00:00:00.000Z",
				plan: sample.plan,
				status: "ready" as const,
				workflow,
			},
		],
		activeRunId: "run-1",
		workflow,
	};
}

function projectWithNodes() {
	return {
		projectId: "project",
		assets: [{ id: "a-out", kind: "video", name: "final.mp4", mimeType: "video/mp4", previewUrl: "https://x/final.mp4", createdAt: "2026-12-22T00:00:00.000Z" }],
		graph: {
			nodes: [
				{ id: "n-char-0", kind: "image-generator", name: "Lead", position: { x: 0, y: 0 }, status: "succeeded", data: { previewUrl: "https://x/lead.png" } },
				{ id: "n-char-1", kind: "image-generator", name: "Support", position: { x: 0, y: 0 }, status: "idle", data: {} },
				{ id: "n-scene-0", kind: "image-generator", name: "Scene", position: { x: 0, y: 0 }, status: "succeeded", data: {} },
				{ id: "n-shot-1-video", kind: "video-generator", name: "Shot 1", position: { x: 0, y: 0 }, status: "succeeded", data: { previewUrl: "https://x/shot1.mp4" } },
				{ id: "n-output", kind: "video-editor", name: "Output", position: { x: 0, y: 0 }, status: "succeeded", data: { outputAssetId: "a-out" } },
			],
			edges: [],
		},
		jobs: [],
		timeline: { tracks: [] },
	};
}

function createRuntime(records: readonly unknown[]) {
	const save = vi.fn().mockResolvedValue(undefined);
	const adaptRemakePlan = vi.fn(async (input: { sourceText: string }) => ({
		plan: { ...sample.plan, adaptedTitle: "新改编" },
		validation: { ok: true, issues: [] },
		modelKey: "m1",
	}));
	const getModels = vi.fn(async () => ({
		defaultModel: "m1",
		models: [
			{ modelKey: "m1", provider: "p", id: "m1", name: "Model One", api: "openai", reasoning: false, input: [] as string[], contextWindow: 0 },
		],
	}));
	const runNode = vi.fn(async (_cwd: string, _nodeId: string) => projectWithNodes());
	const listModels = vi.fn((kind: "image" | "video") =>
		kind === "image"
			? [{ providerId: "p-img", modelId: "img-1", displayName: "Image One", outputKind: "image", modes: [], aspectRatios: ["9:16"] }]
			: [{ providerId: "p-vid", modelId: "vid-1", displayName: "Video One", outputKind: "video", modes: [], aspectRatios: ["9:16"], durations: [5] }],
	);
	const applyRemakePlan = vi.fn().mockResolvedValue({ projectId: "project", revision: 1, nodeCount: 6, edgeCount: 5, nodeIds: [], nodeMap: {} });
	const dispatch = vi.fn().mockResolvedValue(undefined);
	const requestCanvasViewMode = vi.fn();
	const completeRemakeText = vi.fn();
	const readPluginJson = vi.fn(async (_key: string): Promise<unknown> => null);
	const writePluginJson = vi.fn(async (_key: string, _value: unknown): Promise<void> => undefined);
	const runtime = {
		remakePlans: { load: vi.fn().mockResolvedValue(records), save },
		workspace: { load: vi.fn().mockResolvedValue(projectWithNodes()), dispatch },
		applyRemakePlan,
		adaptRemakePlan,
		getModels,
		generation: { runNode, listModels },
		notifyError: vi.fn(),
		notify: vi.fn(),
		completeRemakeText,
		requestCanvasViewMode,
		readPluginJson,
		writePluginJson,
	} as unknown as ContentCreationPluginRuntime;
	return {
		runtime,
		save,
		adaptRemakePlan,
		getModels,
		runNode,
		applyRemakePlan,
		listModels,
		dispatch,
		requestCanvasViewMode,
		completeRemakeText,
		readPluginJson,
		writePluginJson,
	};
}

async function openWorkspace(record: unknown, setup?: (utils: ReturnType<typeof createRuntime>) => void) {
	const utils = createRuntime([record]);
	setup?.(utils);
	const onOpenCanvas = vi.fn();
	render(<RemakeStudioPage runtime={utils.runtime} cwd="C:/project" onOpenCanvas={onOpenCanvas} onOpenRemakeEditor={vi.fn()} />);
	const testId = `remake-recent-${(record as { id: string }).id}`;
	await waitFor(() => expect(screen.getByTestId(testId)).toBeTruthy());
	fireEvent.click(screen.getByTestId(testId));
	await waitFor(() => expect(screen.getByTestId("remake-workspace")).toBeTruthy());
	return { ...utils, onOpenCanvas };
}

describe("RemakeWorkspace alignment", () => {
	afterEach(cleanup);

	it("picks a direction, regenerates suggestions and generates a new run with the model key", async () => {
		const record = draftRecord();
		const { adaptRemakePlan, save, getModels } = await openWorkspace(record);
		fireEvent.click(screen.getByTestId("remake-ws-step-1"));

		const sugs = document.querySelectorAll(".rmk-ws-sug");
		expect(sugs.length).toBe(3);
		const firstTitle = sugs[0]?.querySelector(".rmk-ws-sug-title")?.textContent;
		fireEvent.click(screen.getByTestId("remake-ws-regenerate"));
		await waitFor(() => expect(getModels).toHaveBeenCalled());
		const afterTitle = document.querySelector(".rmk-ws-sug .rmk-ws-sug-title")?.textContent;
		expect(afterTitle).not.toBe(firstTitle);

		// select the second suggestion then generate
		fireEvent.click(document.querySelectorAll(".rmk-ws-sug")[1]!);
		const modelSelect = screen.getByTestId("remake-ws-model-select") as HTMLSelectElement;
		fireEvent.change(modelSelect, { target: { value: "m1" } });
		fireEvent.click(screen.getByTestId("remake-ws-draft-btn"));

		await waitFor(() => expect(adaptRemakePlan).toHaveBeenCalledOnce());
		const input = adaptRemakePlan.mock.calls[0]![0] as { sourceText: string; modelKey?: string };
		expect(input.modelKey).toBe("m1");
		expect(input.sourceText).toContain("studio.remake.ws.directionLine");
		await waitFor(() =>
			expect(screen.getByTestId("remake-ws-step-2").getAttribute("aria-selected")).toBe("true"),
		);
		await waitFor(() => expect(save).toHaveBeenCalled());
		const saved = save.mock.calls.at(-1)?.[1] as Array<{ id: string; runs: unknown[] }>;
		expect(saved[0]?.runs).toHaveLength(2);
	});

	it("generates from a custom direction and disables the CTA until text is entered", async () => {
		const record = draftRecord();
		const { adaptRemakePlan } = await openWorkspace(record);
		fireEvent.click(screen.getByTestId("remake-ws-step-1"));
		fireEvent.click(screen.getByTestId("remake-ws-custom-toggle"));
		const draftBtn = screen.getByTestId("remake-ws-draft-btn") as HTMLButtonElement;
		expect(draftBtn.disabled).toBe(true);
		fireEvent.change(screen.getByTestId("remake-ws-direction-input"), { target: { value: "把反派改成前男友" } });
		expect(draftBtn.disabled).toBe(false);
		fireEvent.click(draftBtn);
		await waitFor(() => expect(adaptRemakePlan).toHaveBeenCalledOnce());
		const input = adaptRemakePlan.mock.calls[0]![0] as { sourceText: string };
		expect(input.sourceText).toContain("studio.remake.ws.customDirectionLine");
	});

	it("keeps the step-1 dock outside the breakdown panel and derives the target duration from the shot count", async () => {
		const record = draftRecord();
		const { adaptRemakePlan } = await openWorkspace(record);
		fireEvent.click(screen.getByTestId("remake-ws-step-1"));

		const panel = screen.getByTestId("remake-ws-breakdown-panel");
		const dock = document.querySelector(".rmk-ws-dock") as HTMLElement;
		expect(dock).toBeTruthy();
		expect(panel.contains(dock)).toBe(false);
		expect(panel.nextElementSibling).toBe(dock);

		const shotOption = Array.from(document.querySelectorAll<HTMLElement>(".rmk-ws-option")).find((el) =>
			el.textContent?.includes("studio.remake.ws.shotCountLabel"),
		);
		expect(shotOption).toBeTruthy();
		const shotButtons = Array.from(shotOption!.querySelectorAll("button"));
		fireEvent.click(shotButtons[2]!); // 8 镜
		fireEvent.click(screen.getByTestId("remake-ws-draft-btn"));
		await waitFor(() => expect(adaptRemakePlan).toHaveBeenCalledOnce());
		const input = adaptRemakePlan.mock.calls[0]![0] as { targetDurationSec?: number };
		expect(input.targetDurationSec).toBe(40);
	});

	it("adds/removes cast cards, uploads a portrait and focuses a shot from the tension curve", async () => {
		const record = draftRecord();
		const { save } = await openWorkspace(record);

		const before = document.querySelectorAll(".rmk-ws-cast-card").length;
		fireEvent.click(screen.getByTestId("remake-ws-add-character"));
		expect(document.querySelectorAll(".rmk-ws-cast-card").length).toBe(before + 1);
		// remove the newly added (last) card so the original lead `lin` stays for the upload step
		const removeButtons = document.querySelectorAll(".rmk-ws-cast-remove");
		fireEvent.click(removeButtons[removeButtons.length - 1]!);
		expect(document.querySelectorAll(".rmk-ws-cast-card").length).toBe(before);

		// upload a portrait for the first character
		const firstCharId = sample.plan.characters[0]!.id;
		fireEvent.click(screen.getByTestId(`remake-ws-cast-upload-${firstCharId}`));
		const fileInput = screen.getByTestId("remake-ws-cast-file") as HTMLInputElement;
		const file = new File(["fake-image"], "lead.png", { type: "image/png" });
		Object.defineProperty(fileInput, "files", { value: [file], configurable: true });
		fireEvent.change(fileInput);
		await waitFor(() => expect(document.querySelector("img.rmk-ws-cast-photo")).toBeTruthy(), { timeout: 3000 });
		await waitFor(() => expect(save).toHaveBeenCalled(), { timeout: 3000 });

		// click the second tension-curve point -> the matching shot card becomes active
		fireEvent.click(screen.getByTestId("remake-curve-point-1"));
		await waitFor(() =>
			expect(screen.getByTestId("remake-ws-shot-1").getAttribute("data-active")).toBe("true"),
		);
	});

	it("edits shot dialogue with round-trip timing and reports an over-long dialogue error", async () => {
		const record = draftRecord();
		const { save } = await openWorkspace(record);
		const dialogue = screen.getByTestId("remake-ws-shot-dialogue-0") as HTMLTextAreaElement;
		fireEvent.change(dialogue, { target: { value: "林夏：第一句\n周野：第二句" } });
		await waitFor(() => expect(save).toHaveBeenCalled());
		const saved = save.mock.calls.at(-1)?.[1] as Array<{ plan: { shots: Array<{ lines: Array<{ text: string }> }> } }>;
		expect(saved[0]?.plan.shots[0]?.lines.map((line) => line.text)).toEqual(["第一句", "第二句"]);

		// over-long dialogue for a 5s shot should surface an inline error and keep the UI responsive
		const longText = `林夏：${"这是一句特别长的台词".repeat(40)}`;
		fireEvent.change(screen.getByTestId("remake-ws-shot-dialogue-0"), { target: { value: longText } });
		await waitFor(() => expect(screen.getByTestId("remake-ws-shot-0").querySelector("[role='alert']")).toBeTruthy());
	});

	it("sets an AI portrait from the mapped character node when a workflow exists", async () => {
		const record = producedRecord();
		const { runNode } = await openWorkspace(record);
		fireEvent.click(screen.getByTestId("remake-ws-step-2"));
		await waitFor(() => expect(screen.getByTestId("remake-ws-cast")).toBeTruthy());
		const leadId = sample.plan.characters[0]!.id;
		const castButton = screen.getByTestId(`remake-ws-cast-gen-${leadId}`);
		fireEvent.click(castButton);
		await waitFor(() => expect(runNode).toHaveBeenCalledOnce());
		expect(runNode.mock.calls[0]?.[1]).toBe("n-char-0");
		await waitFor(() => {
			const img = document.querySelector("img.rmk-ws-cast-photo") as HTMLImageElement | null;
			expect(img?.getAttribute("src")).toBe("https://x/lead.png");
		});
	});

	it("drops a portrait that resolves after the active run was switched", async () => {
		const base = producedRecord();
		const run2Plan = JSON.parse(JSON.stringify(sample.plan)) as typeof sample.plan;
		const record = {
			...base,
			runs: [
				base.runs[0],
				{
					...base.runs[0],
					runId: "run-2",
					adaptedTitle: "B 版",
					createdAt: "2026-12-22T00:01:00.000Z",
					plan: run2Plan,
				},
			],
			activeRunId: "run-1",
		};
		const { runNode, runtime } = await openWorkspace(record);
		// Multi-version record lands on step 1 even though both runs have a workflow.
		expect(screen.getByTestId("remake-ws-step-1").getAttribute("aria-selected")).toBe("true");
		fireEvent.click(screen.getByTestId("remake-ws-step-2"));
		const leadId = sample.plan.characters[0]!.id;
		let release: () => void = () => undefined;
		const gate = new Promise<void>((resolve) => {
			release = resolve;
		});
		runNode.mockImplementationOnce(async () => {
			await gate;
			return projectWithNodes();
		});
		fireEvent.click(screen.getByTestId(`remake-ws-cast-gen-${leadId}`));
		await waitFor(() => expect(runNode).toHaveBeenCalledOnce());
		// Switch to run 2 while run 1's portrait is still generating.
		fireEvent.click(screen.getByTestId("remake-ws-step-1"));
		fireEvent.click(screen.getByTestId("remake-ws-run-run-2"));
		await waitFor(() => expect(screen.getByTestId("remake-ws-step-3").getAttribute("aria-selected")).toBe("true"));
		fireEvent.click(screen.getByTestId("remake-ws-step-2"));
		const loadsBefore = (runtime.workspace.load as ReturnType<typeof vi.fn>).mock.calls.length;
		release();
		// resolvePreviewFromProject reloads the project before the portrait is written; once that
		// call lands, the run-key guard has already run.
		await waitFor(() =>
			expect((runtime.workspace.load as ReturnType<typeof vi.fn>).mock.calls.length).toBeGreaterThan(loadsBefore),
		);
		expect(document.querySelector("img.rmk-ws-cast-photo")).toBeNull();
		expect((screen.getByTestId(`remake-ws-cast-gen-${leadId}`) as HTMLButtonElement).disabled).toBe(false);
	});

	it("shows the upgraded production stage phases, film strip and copies the brief", async () => {
		const writeText = vi.fn().mockResolvedValue(undefined);
		Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
		const record = producedRecord();
		await openWorkspace(record);
		expect(screen.getByTestId("remake-production-stage")).toBeTruthy();
		expect(screen.getByTestId("remake-stage-phases")).toBeTruthy();
		expect(screen.getByTestId("remake-shot-card-0")).toBeTruthy();
		expect(screen.getByTestId("remake-stage-film")).toBeTruthy();
		// The workbench entry lives in the workspace dock only; the stage toolbar no longer duplicates it.
		expect(screen.queryByTestId("remake-stage-open-workbench")).toBeNull();
		expect(screen.getByTestId("remake-ws-production-edit")).toBeTruthy();
		fireEvent.click(screen.getByTestId("remake-stage-copy-brief"));
		await waitFor(() => expect(writeText).toHaveBeenCalled());
		const brief = writeText.mock.calls[0]?.[0] as string;
		expect(brief).toContain("remake.stage.briefTitle");
		expect(brief).toContain("S01");
	});

	it("shows the progress bar only while a batch is running and marks done/active phases", async () => {
		const { runNode } = await openWorkspace(producedRecord());
		let release: () => void = () => undefined;
		const gate = new Promise<void>((resolve) => {
			release = resolve;
		});
		runNode.mockImplementationOnce(async () => {
			await gate;
			return projectWithNodes();
		});
		const stage = screen.getByTestId("remake-production-stage");
		const generateAll = screen.getByTestId("remake-generate-all") as HTMLButtonElement;
		await waitFor(() => expect(generateAll.disabled).toBe(false));
		expect(stage.querySelector(".rmk-stage-progress-bar")).toBeNull();
		const phases = screen.getByTestId("remake-stage-phases");
		expect(phases.querySelectorAll(".rmk-formula-num")).toHaveLength(4);
		await waitFor(() =>
			expect(phases.querySelectorAll(".rmk-stage-phase[data-done='true']").length).toBeGreaterThan(0),
		);
		fireEvent.click(generateAll);
		await waitFor(() => expect(runNode).toHaveBeenCalledOnce());
		const progress = screen.getByRole("progressbar");
		expect(progress.getAttribute("aria-valuenow")).toBe("80");
		expect(document.querySelector(".rmk-stage-progress-live")?.textContent).toContain(
			"remake.stage.progressGenerating",
		);
		expect(document.querySelector(".rmk-stage-phase[data-active='true'] .rmk-spin")).toBeTruthy();
		release();
		await waitFor(() => expect(document.querySelector(".rmk-stage-progress-bar")).toBeNull());
	});

	it("summarises failed nodes, aligns the shot card actions and renders the full-width film bar", async () => {
		const failedProject = () => {
			const base = projectWithNodes();
			base.graph.nodes = base.graph.nodes.map((node) =>
				node.id === "n-shot-1-video" ? { ...node, status: "failed", data: {} } : node,
			);
			return base;
		};
		const { runNode } = await openWorkspace(producedRecord(), (utils) => {
			(utils.runtime.workspace.load as ReturnType<typeof vi.fn>).mockResolvedValue(failedProject());
		});
		const stage = screen.getByTestId("remake-production-stage");
		expect(stage.textContent).toContain("remake.stage.shotsTitle");
		expect(stage.textContent).toContain("remake.stage.shotsNote");
		expect(screen.getByTestId("remake-stage-open-canvas").textContent).toContain("remake.stage.openCanvas");
		expect(screen.getByTestId("remake-stage-open-storyboard").textContent).toContain(
			"remake.stage.openStoryboard",
		);
		expect(screen.getByTestId("remake-stage-copy-brief").textContent).toContain("remake.stage.copyBrief");

		const bar = await screen.findByTestId("remake-stage-error-bar");
		expect(bar.textContent).toContain("remake.stage.failedBar");
		const runButton = screen.getByTestId("remake-shot-run-0");
		expect(runButton.textContent).toContain("remake.stage.retryShot");
		expect(runButton.innerHTML).toContain("lucide--refresh-cw");
		const card = screen.getByTestId("remake-shot-card-0");
		expect(card.textContent).toContain("remake.stage.status.failed");
		expect(card.querySelector(".rmk-stage-shot-badge")?.textContent).toContain("S01");

		let release: () => void = () => undefined;
		const gate = new Promise<void>((resolve) => {
			release = resolve;
		});
		runNode.mockImplementationOnce(async () => {
			await gate;
			return failedProject();
		});
		fireEvent.click(screen.getByTestId("remake-retry-failed"));
		await waitFor(() => expect(runNode).toHaveBeenCalledWith("C:/project", "n-shot-1-video"));
		expect(document.querySelector(".rmk-stage-progress-live")?.textContent).toContain(
			"remake.stage.progressGenerating",
		);
		release();
		await waitFor(() => expect(document.querySelector(".rmk-stage-progress-bar")).toBeNull());
	});

	it("renders the full-width film bar with title, refine action and download button", async () => {
		const { onOpenCanvas } = await openWorkspace(producedRecord());
		const film = screen.getByTestId("remake-stage-film");
		await waitFor(() => expect(film.querySelector("video.rmk-stage-film-video")).toBeTruthy());
		const video = film.querySelector("video.rmk-stage-film-video");
		expect(video?.getAttribute("src")).toBe("https://x/final.mp4");
		expect(film.textContent).toContain("remake.stage.filmTitle");
		expect(film.textContent).toContain("remake.stage.filmNote");
		const download = film.querySelector("a.rmk-stage-film-download");
		expect(download?.getAttribute("href")).toBe("https://x/final.mp4");
		expect(download?.textContent).toContain("remake.stage.downloadFilm");
		const refine = film.querySelector("button");
		expect(refine?.textContent).toContain("remake.stage.filmRefine");
		fireEvent.click(refine!);
		expect(onOpenCanvas).toHaveBeenCalled();
		// The succeeded shot offers the re-shoot action with the video icon.
		const runButton = screen.getByTestId("remake-shot-run-0");
		expect(runButton.textContent).toContain("remake.stage.rerunShot");
		expect(runButton.innerHTML).toContain("lucide--video");
	});

	it("selects a relation-graph node and shows its facts in the inspector", async () => {
		await openWorkspace(draftRecord());
		fireEvent.click(screen.getByTestId("remake-ws-step-1"));
		const lead = sample.plan.characters[0]!;
		const nodes = document.querySelectorAll(".rmk-graph-node");
		expect(nodes.length).toBeGreaterThan(0);
		const target = Array.from(nodes).find((node) => node.textContent?.includes(lead.name))!;
		expect(target.getAttribute("aria-pressed")).toBe("false");
		fireEvent.click(target);
		expect(target.getAttribute("aria-pressed")).toBe("true");
		expect(document.querySelector(".rmk-graph-inspector")?.textContent).toContain(lead.name);
		// clicking the selected node again toggles the selection off
		fireEvent.click(target);
		expect(target.getAttribute("aria-pressed")).toBe("false");
	});

	it("clears dialogue drafts when switching runs so run B shows its own lines", async () => {
		const planB = JSON.parse(JSON.stringify(sample.plan)) as typeof sample.plan;
		const withB: typeof sample.plan = {
			...planB,
			adaptedTitle: "B 版",
			shots: planB.shots.map((shot, index) =>
				index === 0
					? { ...shot, lines: [{ speakerName: "周野", text: "B 的台词", startSec: 0.4, endSec: 2.2 }] }
					: shot,
			),
		};
		const record = {
			...draftRecord(),
			runs: [
				{ runId: "run-a", adaptedTitle: sample.plan.adaptedTitle, createdAt: "2026-12-22T00:00:00.000Z", plan: sample.plan, status: "draft" as const },
				{ runId: "run-b", adaptedTitle: "B 版", createdAt: "2026-12-22T00:01:00.000Z", plan: withB, status: "draft" as const },
			],
			activeRunId: "run-a",
		};
		await openWorkspace(record);
		// lands on step 1 (2 runs); go to step 2 and edit run A's first-shot dialogue
		fireEvent.click(screen.getByTestId("remake-ws-step-2"));
		const dialogue = screen.getByTestId("remake-ws-shot-dialogue-0") as HTMLTextAreaElement;
		fireEvent.change(dialogue, { target: { value: "林夏：A 的草稿台词" } });
		expect((screen.getByTestId("remake-ws-shot-dialogue-0") as HTMLTextAreaElement).value).toBe("林夏：A 的草稿台词");

		// switch to run B via the run card on step 1
		fireEvent.click(screen.getByTestId("remake-ws-step-1"));
		fireEvent.click(screen.getByTestId("remake-ws-style-live"));
		fireEvent.click(screen.getByTestId("remake-ws-shotcount-8"));
		expect(screen.getByTestId("remake-ws-style-live").getAttribute("aria-selected")).toBe("true");
		fireEvent.click(screen.getByTestId("remake-ws-run-run-b"));
		await waitFor(
			() => {
				expect(screen.getByTestId("remake-ws-step-2").getAttribute("aria-selected")).toBe("true");
				const dialogueB = screen.getByTestId("remake-ws-shot-dialogue-0") as HTMLTextAreaElement;
				expect(dialogueB.value).toContain("B 的台词");
			},
			{ timeout: 2000 },
		);
		const dialogueB = screen.getByTestId("remake-ws-shot-dialogue-0") as HTMLTextAreaElement;
		expect(dialogueB.value).not.toContain("A 的草稿台词");
		// Step-1 options chosen for run A reset when run B becomes active.
		fireEvent.click(screen.getByTestId("remake-ws-step-1"));
		expect(screen.getByTestId("remake-ws-style-suggested").getAttribute("aria-selected")).toBe("true");
		expect(screen.getByTestId("remake-ws-shotcount-auto").getAttribute("aria-selected")).toBe("true");
	});

	it("reports a copy failure when the clipboard is unavailable", async () => {
		Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true });
		await openWorkspace(producedRecord());
		fireEvent.click(screen.getByTestId("remake-stage-copy-brief"));
		await waitFor(() => expect(screen.getByTestId("remake-stage-copy-brief").textContent).toContain("remake.stage.briefCopyFailed"));
	});

	it("selects image/video models in the step-2 dock, persists settings and passes them to apply", async () => {
		const { runtime, save, applyRemakePlan } = await openWorkspace(draftRecord());
		await waitFor(() => expect(screen.getByTestId("remake-ws-cast-model")).toBeTruthy());
		const imageSelect = screen.getByTestId("remake-ws-cast-model") as HTMLSelectElement;
		fireEvent.click(screen.getByTestId("remake-ws-settings-toggle"));
		expect(screen.getByTestId("remake-ws-settings-modal").getAttribute("role")).toBe("dialog");
		const videoSelect = (await screen.findByTestId("remake-ws-video-model")) as HTMLSelectElement;
		expect(Array.from(imageSelect.options).map((option) => option.value)).toEqual(["", "p-img::img-1"]);
		fireEvent.change(imageSelect, { target: { value: "p-img::img-1" } });
		await waitFor(() => {
			const saved = save.mock.calls.at(-1)?.[1] as Array<{
				settings?: { imageModel?: { providerId: string; modelId: string } };
			}>;
			expect(saved[0]?.settings?.imageModel).toEqual({ providerId: "p-img", modelId: "img-1" });
		});
		fireEvent.change(videoSelect, { target: { value: "p-vid::vid-1" } });
		await waitFor(() => {
			const saved = save.mock.calls.at(-1)?.[1] as Array<{
				settings?: { videoModel?: { providerId: string; modelId: string } };
			}>;
				expect(saved[0]?.settings?.videoModel).toEqual({ providerId: "p-vid", modelId: "vid-1" });
			});
			fireEvent.click(screen.getByTestId("remake-ws-settings-done"));
			expect(screen.queryByTestId("remake-ws-settings-modal")).toBeNull();

		// apply against an empty canvas so the confirm dialog is skipped, and check models reach the mapper
		(runtime.workspace.load as ReturnType<typeof vi.fn>).mockResolvedValue({
			assets: [],
			graph: { nodes: [] },
			jobs: [],
			timeline: { tracks: [] },
		});
		fireEvent.click(screen.getByTestId("remake-ws-apply"));
		await waitFor(() => expect(applyRemakePlan).toHaveBeenCalled());
		const options = applyRemakePlan.mock.calls.at(-1)?.[2] as {
			models?: { image?: unknown; video?: unknown };
		};
		expect(options.models).toEqual({
			image: { providerId: "p-img", modelId: "img-1" },
			video: { providerId: "p-vid", modelId: "vid-1" },
		});
	});

	it("warns and disables confirm-shoot when the total duration exceeds the episode limit", async () => {
		const shotCount = sample.plan.shots.length;
		const each = Math.ceil(200 / shotCount);
		const longPlan = {
			...sample.plan,
			shots: sample.plan.shots.map((shot) => ({ ...shot, durationSec: each })),
		};
		const record = {
			...draftRecord(),
			plan: longPlan,
			runs: [
				{
					runId: "draft",
					adaptedTitle: longPlan.adaptedTitle,
					createdAt: "2026-12-22T00:00:00.000Z",
					plan: longPlan,
					status: "draft" as const,
				},
			],
		};
		await openWorkspace(record);
		expect(screen.getByTestId("remake-ws-limit-warning")).toBeTruthy();
		expect((screen.getByTestId("remake-ws-apply") as HTMLButtonElement).disabled).toBe(true);
	});

	it("opens a per-shot shooting prompt in a modal from the production stage", async () => {
		await openWorkspace(producedRecord());
		const trigger = screen.getByTestId("remake-shot-prompt-0");
		expect(trigger.tagName).toBe("BUTTON");
		expect(trigger.textContent).toContain("remake.stage.viewShotPrompt");
		expect(screen.queryByTestId("remake-shot-prompt-modal")).toBeNull();
		// The prompt text lives in the modal, not inline in the shot card.
		expect(screen.queryByText(sample.plan.shots[0]!.visualPrompt)).toBeNull();

		trigger.focus();
		fireEvent.click(trigger);
		const modal = screen.getByTestId("remake-shot-prompt-modal");
		expect(modal.getAttribute("role")).toBe("dialog");
		expect(modal.getAttribute("aria-modal")).toBe("true");
		expect(modal.textContent).toContain("remake.stage.viewShotPrompt");
		expect(modal.textContent).toContain("remake.stage.shotVisualPrompt");
		expect(modal.textContent).toContain(sample.plan.shots[0]!.visualPrompt);
		expect(modal.textContent).toContain(sample.plan.shots[0]!.motionPrompt);

		// Escape closes the modal and focus returns to the trigger.
		fireEvent.keyDown(window, { key: "Escape" });
		await waitFor(() => expect(screen.queryByTestId("remake-shot-prompt-modal")).toBeNull());
		expect(document.activeElement).toBe(trigger);

		// The close button dismisses it as well.
		fireEvent.click(trigger);
		fireEvent.click(screen.getByTestId("remake-shot-prompt-close"));
		expect(screen.queryByTestId("remake-shot-prompt-modal")).toBeNull();
	});

	it("loads the local character library, binds a tile as the portrait and saves uploads into it", async () => {
		const item = {
			id: "lib-1",
			name: "林夏定妆",
			imageUrl: "data:image/png;base64,AAAA",
			source: "upload" as const,
			createdAt: "2026-12-22T00:00:00.000Z",
		};
		const { save, writePluginJson } = await openWorkspace(draftRecord(), (utils) => {
			utils.readPluginJson.mockResolvedValue({ version: 1, items: [item] });
		});
		fireEvent.click(screen.getByTestId("remake-ws-step-2"));
		const leadId = sample.plan.characters[0]!.id;
		fireEvent.click(screen.getByTestId(`remake-ws-cast-library-${leadId}`));
		const tile = await screen.findByTestId("remake-ws-lib-tile-lib-1");
		fireEvent.click(tile);
		await waitFor(() => {
			const saved = save.mock.calls.at(-1)?.[1] as Array<{
				plan: { characters: Array<{ photoUrl?: string; libraryItemId?: string }> };
			}>;
			expect(saved[0]?.plan.characters[0]?.photoUrl).toBe(item.imageUrl);
			expect(saved[0]?.plan.characters[0]?.libraryItemId).toBe("lib-1");
		});
		const photo = document.querySelector("img.rmk-ws-cast-photo") as HTMLImageElement | null;
		expect(photo?.getAttribute("src")).toBe(item.imageUrl);

		// uploading a new portrait stores it into the local library
		fireEvent.click(screen.getByTestId(`remake-ws-cast-upload-${leadId}`));
		const fileInput = screen.getByTestId("remake-ws-cast-file") as HTMLInputElement;
		const file = new File(["fake-image"], "lead.png", { type: "image/png" });
		Object.defineProperty(fileInput, "files", { value: [file], configurable: true });
		fireEvent.change(fileInput);
		await waitFor(() => expect(writePluginJson).toHaveBeenCalled(), { timeout: 3000 });
		const [key, value] = writePluginJson.mock.calls.at(-1) as [string, { version: number; items: unknown[] }];
		expect(key).toBe("remake-character-library.json");
		expect(value.version).toBe(1);
		expect(value.items.length).toBeGreaterThan(0);
	});

	it("writes the selected portrait model into the character node before generating a portrait", async () => {
		const { dispatch, runNode } = await openWorkspace(producedRecord());
		fireEvent.click(screen.getByTestId("remake-ws-step-2"));
		const leadId = sample.plan.characters[0]!.id;
		const modelSelect = (await screen.findByTestId("remake-ws-cast-model")) as HTMLSelectElement;
		expect(Array.from(modelSelect.options).map((option) => option.value)).toEqual(["", "p-img::img-1"]);
		fireEvent.change(modelSelect, { target: { value: "p-img::img-1" } });
		fireEvent.click(screen.getByTestId(`remake-ws-cast-gen-${leadId}`));
		await waitFor(() => expect(runNode).toHaveBeenCalledOnce());
		expect(dispatch).toHaveBeenCalledWith("C:/project", [
			expect.objectContaining({
				type: "node.update",
				nodeId: "n-char-0",
				data: expect.objectContaining({ providerId: "p-img", modelId: "img-1" }),
			}),
		]);
	});

	it("stops a batch portrait run on failure, reports the remaining cast and offers a change-model retry", async () => {
		const imageCatalog = [
			{ providerId: "p-img", modelId: "img-1", displayName: "Image One", outputKind: "image", modes: [], aspectRatios: ["9:16"] },
			{ providerId: "p-img", modelId: "img-2", displayName: "Image Two", outputKind: "image", modes: [], aspectRatios: ["9:16"] },
		];
		const { runNode } = await openWorkspace(producedRecord(), (utils) => {
			utils.listModels.mockImplementation((kind: "image" | "video") =>
				kind === "image"
					? imageCatalog
					: [{ providerId: "p-vid", modelId: "vid-1", displayName: "Video One", outputKind: "video", modes: [], aspectRatios: ["9:16"], durations: [5] }],
			);
		});
		fireEvent.click(screen.getByTestId("remake-ws-step-2"));
		await waitFor(() => expect(screen.getByTestId("remake-ws-cast")).toBeTruthy());
		const modelSelect = (await screen.findByTestId("remake-ws-cast-model")) as HTMLSelectElement;
		fireEvent.change(modelSelect, { target: { value: "p-img::img-1" } });
		const leadId = sample.plan.characters[0]!.id;
		runNode.mockRejectedValueOnce(new Error("portrait exploded"));
		fireEvent.click(screen.getByTestId("remake-ws-cast-all"));
		await waitFor(() =>
			expect(screen.getByTestId(`remake-ws-cast-error-${leadId}`).textContent).toContain(
				"studio.remake.ws.castRemaining",
			),
		);
		// the batch stopped at the first failure, so the second character was never submitted
		expect(runNode).toHaveBeenCalledTimes(1);
		const changeModel = screen.getByTestId(`remake-ws-cast-change-${leadId}`) as HTMLSelectElement;

		// switching the cast-level model updates the retry hint
		fireEvent.change(changeModel, { target: { value: "p-img::img-2" } });
		await waitFor(() =>
			expect(screen.getByTestId(`remake-ws-cast-error-${leadId}`).textContent).toContain(
				"studio.remake.ws.castRetryModel",
			),
		);
	});

	it("switches the shot source to text-to-video and passes it to apply", async () => {
		const { runtime, save, applyRemakePlan } = await openWorkspace(draftRecord());
		fireEvent.click(await screen.findByTestId("remake-ws-settings-toggle"));
		const sourceSelect = (await screen.findByTestId("remake-ws-shot-source")) as HTMLSelectElement;
		fireEvent.change(sourceSelect, { target: { value: "text-to-video" } });
		await waitFor(() =>
			expect(screen.getByTestId("remake-ws-shooting-notice").textContent).toContain(
				"studio.remake.ws.directVideoNotice",
			),
		);
		await waitFor(() => {
			const saved = save.mock.calls.at(-1)?.[1] as Array<{ settings?: { shotSource?: string } }>;
			expect(saved[0]?.settings?.shotSource).toBe("text-to-video");
		});
		(runtime.workspace.load as ReturnType<typeof vi.fn>).mockResolvedValue({
			assets: [],
			graph: { nodes: [] },
			jobs: [],
			timeline: { tracks: [] },
		});
		fireEvent.click(screen.getByTestId("remake-ws-apply"));
		await waitFor(() => expect(applyRemakePlan).toHaveBeenCalled());
		const options = applyRemakePlan.mock.calls.at(-1)?.[2] as { shotSource?: string };
		expect(options.shotSource).toBe("text-to-video");
	});

	it("renders the step-2 back-to-stage action as a ghost button with a trailing arrow", async () => {
		await openWorkspace(producedRecord());
		fireEvent.click(screen.getByTestId("remake-ws-step-2"));
		const back = await screen.findByTestId("remake-ws-back-to-stage");
		expect(back.className).toContain("ig-btn-ghost");
		expect(back.lastElementChild?.className ?? "").toContain("lucide--arrow-right");
	});

	it("keeps re-shooting with the current script available when a workflow already exists", async () => {
		const { runtime, applyRemakePlan } = await openWorkspace(producedRecord());
		fireEvent.click(screen.getByTestId("remake-ws-step-2"));
		expect(await screen.findByTestId("remake-ws-back-to-stage")).toBeTruthy();
		const apply = screen.getByTestId("remake-ws-apply") as HTMLButtonElement;
		expect(apply.className).toContain("ig-btn-primary");
		expect(apply.textContent).toContain("studio.remake.ws.reopenShoot");
		(runtime.workspace.load as ReturnType<typeof vi.fn>).mockResolvedValue({
			assets: [],
			graph: { nodes: [] },
			jobs: [],
			timeline: { tracks: [] },
		});
		fireEvent.click(apply);
		await waitFor(() => expect(applyRemakePlan).toHaveBeenCalled());
	});

	it("opens the local storyboard view through the runtime channel", async () => {
		const { requestCanvasViewMode, onOpenCanvas } = await openWorkspace(producedRecord());
		fireEvent.click(screen.getByTestId("remake-stage-open-storyboard"));
		expect(requestCanvasViewMode).toHaveBeenCalledWith("storyboard");
		expect(onOpenCanvas).toHaveBeenCalled();
	});

	it("suggests and adopts a director adjustment, updating the prompt node and re-running the shot", async () => {
		const { completeRemakeText, dispatch, runNode } = await openWorkspace(producedRecord());
		completeRemakeText.mockResolvedValue({
			text: '```json\n{"visualPrompt":"雨夜新画面","motionPrompt":"缓慢横移"}\n```',
			modelKey: "m1",
		});
		fireEvent.click(screen.getByTestId("remake-shot-direction-0"));
		fireEvent.change(screen.getByTestId("remake-shot-revision-note"), { target: { value: "加强雨夜氛围" } });
		fireEvent.click(screen.getByTestId("remake-shot-revision-suggest"));
		const adopt = await screen.findByTestId("remake-shot-revision-adopt");
		fireEvent.click(adopt);
		await waitFor(() =>
			expect(dispatch).toHaveBeenCalledWith("C:/project", [
				expect.objectContaining({
					type: "node.update",
					nodeId: "n-shot-1-prompt",
					data: expect.objectContaining({ prompt: expect.stringContaining("雨夜新画面") }),
				}),
			]),
		);
		await waitFor(() => expect(runNode).toHaveBeenCalledWith("C:/project", "n-shot-1-video"));
	});

	it("rolls back both plan and prompt node when re-shooting the adopted shot fails", async () => {
		const { completeRemakeText, dispatch, runNode, save } = await openWorkspace(producedRecord());
		completeRemakeText.mockResolvedValue({
			text: JSON.stringify({ visualPrompt: "新画面", motionPrompt: "新运动" }),
			modelKey: "m1",
		});
		fireEvent.click(screen.getByTestId("remake-shot-direction-0"));
		fireEvent.change(screen.getByTestId("remake-shot-revision-note"), { target: { value: "改镜头" } });
		fireEvent.click(screen.getByTestId("remake-shot-revision-suggest"));
		runNode.mockRejectedValueOnce(new Error("video node failed"));
		fireEvent.click(await screen.findByTestId("remake-shot-revision-adopt"));
		const error = await screen.findByTestId("remake-shot-revision-error");
		expect(error.textContent).toContain("video node failed");
		const promptUpdates = dispatch.mock.calls.filter(
			(call) => (call[1] as Array<{ type?: string; nodeId?: string }>)[0]?.nodeId === "n-shot-1-prompt",
		);
		expect(promptUpdates.length).toBe(2);
		const firstPrompt = (promptUpdates[0]![1] as Array<{ data: { prompt: string } }>)[0]!.data.prompt;
		const restoredPrompt = (promptUpdates[1]![1] as Array<{ data: { prompt: string } }>)[0]!.data.prompt;
		expect(firstPrompt).toContain("新画面");
		expect(restoredPrompt).toContain(sample.plan.shots[0]!.visualPrompt);
		expect(restoredPrompt).not.toContain("新画面");
		await waitFor(() => {
			const saved = save.mock.calls.at(-1)?.[1] as Array<{ plan: { shots: Array<{ visualPrompt: string }> } }>;
			expect(saved[0]?.plan.shots[0]?.visualPrompt).toBe(sample.plan.shots[0]!.visualPrompt);
		});
	});

	it("reports an explicit error when the auto review response cannot be parsed", async () => {
		const { completeRemakeText } = await openWorkspace(producedRecord());
		completeRemakeText.mockResolvedValue({ text: "not json at all", modelKey: "m1" });
		fireEvent.click(screen.getByTestId("remake-stage-review"));
		await waitFor(() =>
			expect(screen.getByTestId("remake-stage-review-panel").textContent).toContain(
				"remake.stage.reviewInvalidResponse",
			),
		);
		expect(screen.queryByTestId("remake-review-empty")).toBeNull();
	});

	it("reports an explicit error when the director adjustment AI response is invalid", async () => {
		const { completeRemakeText, dispatch } = await openWorkspace(producedRecord());
		completeRemakeText.mockResolvedValue({ text: "not json", modelKey: "m1" });
		fireEvent.click(screen.getByTestId("remake-shot-direction-0"));
		fireEvent.change(screen.getByTestId("remake-shot-revision-note"), { target: { value: "换个机位" } });
		fireEvent.click(screen.getByTestId("remake-shot-revision-suggest"));
		const error = await screen.findByTestId("remake-shot-revision-error");
		expect(error.textContent).toContain("remake.stage.directorInvalidResponse");
		expect(dispatch).not.toHaveBeenCalled();
	});

	it("queues batch generation and skips a shot cancelled while queued", async () => {
		const record = producedRecord();
		record.runs[0]!.workflow!.nodeMap.shotVideos = ["n-shot-1-video", "n-shot-2-video"];
		record.runs[0]!.workflow!.nodeMap.shotPrompts = ["n-shot-1-prompt", "n-shot-2-prompt"];
		record.workflow.nodeMap.shotVideos = ["n-shot-1-video", "n-shot-2-video"];
		record.workflow.nodeMap.shotPrompts = ["n-shot-1-prompt", "n-shot-2-prompt"];
		record.workflow.nodeIds = ["n-shot-1-video", "n-shot-2-video"];
		record.runs[0]!.workflow!.nodeIds = ["n-shot-1-video", "n-shot-2-video"];
		const queuedProject = () => {
			const base = projectWithNodes();
			base.graph.nodes = [
				{ id: "n-shot-1-video", kind: "video-generator", name: "Shot 1", position: { x: 0, y: 0 }, status: "idle", data: {} },
				{ id: "n-shot-2-video", kind: "video-generator", name: "Shot 2", position: { x: 0, y: 0 }, status: "idle", data: {} },
			];
			return base;
		};
		let releaseFirst: () => void = () => undefined;
		const firstGate = new Promise<void>((resolve) => {
			releaseFirst = resolve;
		});
		const { runNode } = await openWorkspace(record, (utils) => {
			(utils.runtime.workspace.load as ReturnType<typeof vi.fn>).mockResolvedValue(queuedProject());
			utils.runNode.mockImplementationOnce(async () => {
				await firstGate;
				return queuedProject();
			});
		});
		await waitFor(() =>
			expect((screen.getByTestId("remake-generate-all") as HTMLButtonElement).disabled).toBe(false),
		);
		fireEvent.click(screen.getByTestId("remake-generate-all"));
		const cancelSecond = await screen.findByTestId("remake-shot-cancel-1");
		// The node already running is not part of the queue, so it offers no cancel action.
		expect(screen.queryByTestId("remake-shot-cancel-0")).toBeNull();
		fireEvent.click(cancelSecond);
		releaseFirst();
		await waitFor(() => expect(runNode).toHaveBeenCalledTimes(1));
		await waitFor(() => expect(screen.queryByTestId("remake-shot-cancel-0")).toBeNull());
		expect(runNode).toHaveBeenCalledWith("C:/project", "n-shot-1-video");
		expect(runNode).not.toHaveBeenCalledWith("C:/project", "n-shot-2-video");
	});

	it("runs local auto review, shows issues and pre-fills director adjust from an issue", async () => {
		const { completeRemakeText } = await openWorkspace(producedRecord());
		completeRemakeText.mockResolvedValue({
			text: JSON.stringify([{ shotIndex: 2, reason: "节奏拖沓", suggestion: "缩短周野转身的动作" }]),
			modelKey: "m1",
		});
		fireEvent.click(screen.getByTestId("remake-stage-review"));
		const item = await screen.findByTestId("remake-review-item-0");
		expect(screen.getByTestId("remake-stage-review-modal").getAttribute("role")).toBe("dialog");
		expect(item.textContent).toContain("S02");
		expect(item.textContent).toContain("节奏拖沓");
		expect(screen.getByTestId("remake-stage-review-panel").textContent).toContain("remake.stage.reviewNote");
		expect(screen.getByTestId("remake-review-found").textContent).toContain("remake.stage.reviewFound");
		const film = screen.getByTestId("remake-stage-film");
		const panel = screen.getByTestId("remake-stage-review-panel");
		expect(film.compareDocumentPosition(panel) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
		fireEvent.click(screen.getByTestId("remake-review-adopt-0"));
		const note = (await screen.findByTestId("remake-shot-revision-note")) as HTMLTextAreaElement;
		expect(note.value).toBe("缩短周野转身的动作\n节奏拖沓");
		expect(screen.getByTestId("remake-shot-revision-1")).toBeTruthy();
	});

	it("reports when local auto review finds no issues", async () => {
		const { completeRemakeText } = await openWorkspace(producedRecord());
		completeRemakeText.mockResolvedValue({ text: "[]", modelKey: "m1" });
		fireEvent.click(screen.getByTestId("remake-stage-review"));
		const empty = await screen.findByTestId("remake-review-empty");
		expect(empty.textContent).toContain("remake.stage.reviewEmpty");
	});

	it("renders step-1 option groups as pill tabs and supports keyboard switching", async () => {
		await openWorkspace(draftRecord());
		fireEvent.click(screen.getByTestId("remake-ws-step-1"));
		expect(document.querySelectorAll(".rmk-ws-segment[role='tablist']")).toHaveLength(3);
		const auto = screen.getByTestId("remake-ws-shotcount-auto");
		const six = screen.getByTestId("remake-ws-shotcount-6");
		expect(auto.getAttribute("role")).toBe("tab");
		expect(auto.getAttribute("aria-selected")).toBe("true");
		expect(six.getAttribute("aria-selected")).toBe("false");
		expect(six.getAttribute("tabindex")).toBe("-1");

		fireEvent.click(six);
		expect(six.getAttribute("aria-selected")).toBe("true");
		expect(auto.getAttribute("aria-selected")).toBe("false");
		fireEvent.keyDown(six, { key: "ArrowRight" });
		expect(screen.getByTestId("remake-ws-shotcount-8").getAttribute("aria-selected")).toBe("true");
		fireEvent.keyDown(screen.getByTestId("remake-ws-shotcount-8"), { key: "Home" });
		expect(auto.getAttribute("aria-selected")).toBe("true");

		const live = screen.getByTestId("remake-ws-style-live");
		expect(live.getAttribute("aria-selected")).toBe("false");
		fireEvent.click(live);
		expect(live.getAttribute("aria-selected")).toBe("true");

		const landscape = screen.getByTestId("remake-ws-ratio-16:9");
		fireEvent.click(landscape);
		expect(landscape.getAttribute("aria-selected")).toBe("true");
		expect(screen.getByTestId("remake-ws-ratio-9:16").getAttribute("aria-selected")).toBe("false");

		// The step-1 model picker selects the adaptation AI model, so it must not be labelled as a video model.
		const modelSelect = await screen.findByTestId("remake-ws-model-select");
		expect(modelSelect.getAttribute("aria-label")).toBe("studio.remake.ws.adaptModel");
	});

	it("lays out the inline shot editor by its card container instead of the viewport", async () => {
		await openWorkspace(draftRecord());
		fireEvent.click(screen.getByTestId("remake-ws-step-2"));
		await waitFor(() => expect(document.querySelector(".rmk-ws-shot-more")).toBeTruthy());
		// The extra shot settings open in a modal instead of expanding the shot card inline.
		expect(document.querySelector(".adp-shot-fields")).toBeNull();
		fireEvent.click(screen.getByTestId("remake-ws-shot-settings-0"));
		const modal = await screen.findByTestId("remake-shot-settings-modal");
		expect(modal.getAttribute("role")).toBe("dialog");
		expect(modal.querySelector(".adp-shot-meta-row")).toBeTruthy();
		expect(modal.querySelector(".adp-shot-fields")).toBeTruthy();
		expect(modal.querySelector(".adp-check-group")).toBeTruthy();
		expect(modal.querySelector(".adp-check-pill")).toBeTruthy();
		// The lead block is a borderless rounded card, not a bare wall of text.
		expect(document.querySelector(".rmk-ws-lead")).toBeTruthy();
		// The sample plan has two shots (the minimum), so the remove-shot action inside the editor is hidden.
		expect(sample.plan.shots.length).toBe(2);
		expect(screen.queryByTestId("remake-shot-editor-remove")).toBeNull();
		fireEvent.click(screen.getByTestId("remake-shot-settings-close"));
		expect(screen.queryByTestId("remake-shot-settings-modal")).toBeNull();
	});

	it("supports keyboard navigation and roving tabindex on the step tabs", async () => {
		await openWorkspace(producedRecord());
		const step1 = screen.getByTestId("remake-ws-step-1");
		const step2 = screen.getByTestId("remake-ws-step-2");
		const step3 = screen.getByTestId("remake-ws-step-3");
		expect(step3.getAttribute("aria-selected")).toBe("true");
		expect(step3.getAttribute("tabindex")).toBe("0");
		expect(step1.getAttribute("tabindex")).toBe("-1");
		step3.focus();
		fireEvent.keyDown(step3, { key: "ArrowLeft" });
		expect(step2.getAttribute("aria-selected")).toBe("true");
		expect(document.activeElement).toBe(step2);
		fireEvent.keyDown(step2, { key: "Home" });
		expect(step1.getAttribute("aria-selected")).toBe("true");
		expect(document.activeElement).toBe(step1);
		fireEvent.keyDown(step1, { key: "ArrowLeft" });
		expect(step3.getAttribute("aria-selected")).toBe("true");
		fireEvent.keyDown(step3, { key: "End" });
		expect(step3.getAttribute("aria-selected")).toBe("true");
	});

	it("skips locked step tabs with the keyboard", async () => {
		await openWorkspace(draftRecord());
		const step1 = screen.getByTestId("remake-ws-step-1");
		const step2 = screen.getByTestId("remake-ws-step-2");
		expect(step2.getAttribute("aria-selected")).toBe("true");
		expect((screen.getByTestId("remake-ws-step-3") as HTMLButtonElement).disabled).toBe(true);
		step2.focus();
		fireEvent.keyDown(step2, { key: "ArrowRight" });
		expect(step1.getAttribute("aria-selected")).toBe("true");
		fireEvent.keyDown(step1, { key: "End" });
		expect(step2.getAttribute("aria-selected")).toBe("true");
	});

	it("resets the production stage state when switching to another run", async () => {
		const record = producedRecord();
		const runB = {
			...record.runs[0]!,
			runId: "run-2",
			adaptedTitle: "B 版",
			workflow: { ...record.runs[0]!.workflow! },
		};
		record.runs = [...record.runs, runB];
		const { completeRemakeText } = await openWorkspace(record);
		completeRemakeText.mockResolvedValue({
			text: JSON.stringify([{ shotIndex: 1, reason: "节奏拖沓", suggestion: "缩短动作" }]),
			modelKey: "m1",
		});
		// A multi-version record lands on step 1 by default, so open step 3 first.
		fireEvent.click(screen.getByTestId("remake-ws-step-3"));
		await screen.findByTestId("remake-stage-review");
		fireEvent.click(screen.getByTestId("remake-stage-review"));
		await screen.findByTestId("remake-review-item-0");
		fireEvent.click(screen.getByTestId("remake-ws-step-1"));
		fireEvent.click(await screen.findByTestId("remake-ws-run-run-2"));
		await waitFor(() => expect(screen.getByTestId("remake-production-stage")).toBeTruthy());
		expect(screen.queryByTestId("remake-stage-review-panel")).toBeNull();
	});

	it("renders a trailing arrow icon on the step-1 continue button", async () => {
		await openWorkspace(draftRecord());
		fireEvent.click(screen.getByTestId("remake-ws-step-1"));
		const continueButton = screen.getByTestId("remake-ws-continue");
		const trailing = continueButton.lastElementChild;
		expect(trailing?.className).toContain("lucide--arrow-right");
		expect(trailing?.getAttribute("aria-hidden")).toBe("true");
		expect(continueButton.textContent).toContain("studio.remake.ws.continueCast");
	});

	it("seeks the finished film to a review issue timecode", async () => {
		const { completeRemakeText } = await openWorkspace(producedRecord());
		completeRemakeText.mockResolvedValue({
			text: JSON.stringify([
				{ shotIndex: 1, reason: "声音不同步", suggestion: "对齐对白", atSec: 3.5 },
				{ shotIndex: 2, reason: "节奏拖沓", suggestion: "缩短动作" },
			]),
			modelKey: "m1",
		});
		const pause = vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => undefined);
		fireEvent.click(screen.getByTestId("remake-stage-review"));
		const seek = await screen.findByTestId("remake-review-seek-0");
		expect(seek.textContent).toBe("00:03.5");
		expect(seek.getAttribute("aria-label")).toContain("remake.stage.reviewSeekAria");
		expect(screen.queryByTestId("remake-review-seek-1")).toBeNull();
		fireEvent.click(seek);
		expect(pause).toHaveBeenCalled();
		pause.mockRestore();

		const target = { currentTime: 0, duration: 10, pause: vi.fn(), scrollIntoView: vi.fn() };
		seekFilm(target, 3.5);
		expect(target.pause).toHaveBeenCalled();
		expect(target.currentTime).toBe(3.5);
		expect(target.scrollIntoView).toHaveBeenCalledWith({ block: "center" });
		seekFilm(target, 99);
		expect(target.currentTime).toBe(10);
		seekFilm(target, -5);
		expect(target.currentTime).toBe(0);
		expect(filmClock(3.5)).toBe("00:03.5");
		expect(filmClock(65)).toBe("01:05");
	});

	it("resolves persisted asset previews so finished shots and the film show their media", async () => {
		const resolvedProject = () => {
			const base = projectWithNodes();
			// Persisted assets carry no runtime previewUrl; the resolver supplies it on load.
			const persistedAssets = [
				{ id: "a-out", kind: "video", name: "final.mp4", mimeType: "video/mp4", createdAt: "2026-12-22T00:00:00.000Z" },
				{ id: "a-shot", kind: "video", name: "shot1.mp4", mimeType: "video/mp4", createdAt: "2026-12-22T00:00:00.000Z" },
			] as unknown as typeof base.assets;
			base.assets = persistedAssets;
			base.graph.nodes = base.graph.nodes.map((node) => {
				if (node.id === "n-shot-1-video") return { ...node, data: { outputAssetId: "a-shot" } };
				if (node.id === "n-output") return { ...node, data: { outputAssetId: "a-out" } };
				return node;
			});
			return base;
		};
		const resolveAll = vi.fn(
			async () =>
				new Map([
					["a-out", "blob:final"],
					["a-shot", "blob:shot1"],
				]),
		);
		await openWorkspace(producedRecord(), (utils) => {
			(utils.runtime.workspace.load as ReturnType<typeof vi.fn>).mockResolvedValue(resolvedProject());
			(utils.runtime as unknown as { assetPreviewResolver: unknown }).assetPreviewResolver = { resolveAll };
		});
		const film = screen.getByTestId("remake-stage-film");
		await waitFor(() =>
			expect(film.querySelector("video.rmk-stage-film-video")?.getAttribute("src")).toBe("blob:final"),
		);
		const card = screen.getByTestId("remake-shot-card-0");
		expect(card.querySelector("video.rmk-stage-shot-preview")?.getAttribute("src")).toBe("blob:shot1");
		expect(resolveAll).toHaveBeenCalledWith("C:/project", resolvedProject().assets);
	});

	it("lays out the shooting prompt modal with labelled blocks and the node prompt", async () => {
		const promptProject = () => {
			const base = projectWithNodes();
			base.graph.nodes = base.graph.nodes.map((node) =>
				node.id === "n-shot-1-video" ? { ...node, data: { previewUrl: "https://x/shot1.mp4", prompt: "节点提示词正文" } } : node,
			);
			return base;
		};
		await openWorkspace(producedRecord(), (utils) => {
			(utils.runtime.workspace.load as ReturnType<typeof vi.fn>).mockResolvedValue(promptProject());
		});
		fireEvent.click(screen.getByTestId("remake-shot-prompt-0"));
		const modal = screen.getByTestId("remake-shot-prompt-modal");
		const body = modal.querySelector(".rmk-stage-shot-prompt-body") as HTMLElement;
		expect(body).toBeTruthy();
		const blocks = Array.from(body.querySelectorAll(".rmk-prompt-modal-block"));
		expect(blocks.length).toBeGreaterThan(0);
		for (const block of blocks) {
			expect(block.querySelector(".rmk-stage-shot-prompt-label")).toBeTruthy();
			expect(block.querySelector(".rmk-stage-prompt-text")).toBeTruthy();
		}
		const nodePrompt = await screen.findByTestId("remake-shot-node-prompt-0");
		expect(nodePrompt.tagName).toBe("DIV");
		expect(nodePrompt.parentElement).toBe(body);
		expect(nodePrompt.querySelector(".rmk-stage-shot-prompt-label")?.textContent).toBe("remake.stage.nodePrompt");
		expect(nodePrompt.querySelector(".rmk-stage-prompt-text")?.textContent).toBe("节点提示词正文");
	});

	it("ignores a slow project load that resolves after a newer refresh", async () => {
		let releaseFirst: (value: unknown) => void = () => undefined;
		let releaseSecond: (value: unknown) => void = () => undefined;
		const first = new Promise((resolve) => {
			releaseFirst = resolve;
		});
		const second = new Promise((resolve) => {
			releaseSecond = resolve;
		});
		let calls = 0;
		await openWorkspace(producedRecord(), (utils) => {
			(utils.runtime.workspace.load as ReturnType<typeof vi.fn>).mockImplementation(() =>
				++calls === 1 ? first : second,
			);
		});
		// Wait for the initial stage load to be issued so the refresh below is reliably the second
		// call (otherwise a slow mount can flip which promise each call receives).
		await waitFor(() => expect(calls).toBe(1));
		// Refresh must stay usable while a slow load is in flight so it can supersede that load.
		const refresh = screen.getByTestId("remake-stage-refresh") as HTMLButtonElement;
		expect(refresh.disabled).toBe(false);
		fireEvent.click(refresh);
		const newer = projectWithNodes();
		newer.assets[0]!.previewUrl = "https://x/newer.mp4";
		releaseSecond(newer);
		const filmSrc = () =>
			screen.getByTestId("remake-stage-film").querySelector("video.rmk-stage-film-video")?.getAttribute("src");
		await waitFor(() => expect(filmSrc()).toBe("https://x/newer.mp4"));
		// The stale first load stores the older asset preview URL — it must be dropped.
		releaseFirst(projectWithNodes());
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(filmSrc()).toBe("https://x/newer.mp4");
	});

	it("prepares only applied nodes that still exist and reports a stale workflow", async () => {
		const partialRecord = producedRecord();
		partialRecord.workflow = {
			...partialRecord.workflow,
			nodeIds: ["remake-gone-character-1", "n-shot-1-video"],
		};
		const prepareRemakeGenerationRun = vi.fn().mockResolvedValue(undefined);
		await openWorkspace(partialRecord, (utils) => {
			Object.assign(utils.runtime, { prepareRemakeGenerationRun });
		});
		fireEvent.click(screen.getByTestId("remake-stage-prepare"));
		await waitFor(() =>
			expect(prepareRemakeGenerationRun).toHaveBeenCalledWith("C:/project", ["n-shot-1-video"]),
		);
		cleanup();

		const staleRecord = producedRecord();
		staleRecord.workflow = { ...staleRecord.workflow, nodeIds: ["remake-gone-character-1"] };
		const stalePrepare = vi.fn().mockResolvedValue(undefined);
		const { runtime } = await openWorkspace(staleRecord, (utils) => {
			Object.assign(utils.runtime, { prepareRemakeGenerationRun: stalePrepare });
		});
		fireEvent.click(screen.getByTestId("remake-stage-prepare"));
		await waitFor(() =>
			expect(
				(runtime as unknown as { notify: ReturnType<typeof vi.fn> }).notify,
			).toHaveBeenCalledWith("remake.error.staleWorkflow"),
		);
		expect(stalePrepare).not.toHaveBeenCalled();
	});

	it("cycles through three distinct direction suggestion sets across regenerations", async () => {
		await openWorkspace(draftRecord());
		fireEvent.click(screen.getByTestId("remake-ws-step-1"));
		const firstTitle = () => document.querySelector(".rmk-ws-sug .rmk-ws-sug-title")?.textContent;
		const titles = [firstTitle()];
		fireEvent.click(screen.getByTestId("remake-ws-regenerate"));
		titles.push(firstTitle());
		fireEvent.click(screen.getByTestId("remake-ws-regenerate"));
		titles.push(firstTitle());
		expect(new Set(titles).size).toBe(3);
	});

	it("lets the cast card description be edited and saves it with the plan", async () => {
		const { save } = await openWorkspace(draftRecord());
		fireEvent.click(screen.getByTestId("remake-ws-step-2"));
		const description = screen.getAllByLabelText("remake.character.description")[0] as HTMLInputElement;
		fireEvent.change(description, { target: { value: "沉默寡言的夜班侦探" } });
		await waitFor(() => {
			const saved = save.mock.calls.at(-1)?.[1] as Array<{ plan: { characters: Array<{ description?: string }> } }>;
			expect(saved[0]?.plan.characters[0]?.description).toBe("沉默寡言的夜班侦探");
		});
	});

	it("plays a generated shot preview from the production stage card", async () => {
		const play = vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
		const pause = vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => undefined);
		await openWorkspace(producedRecord());
		const card = await screen.findByTestId("remake-shot-card-0");
		const video = await waitFor(() => {
			const element = card.querySelector("video.rmk-stage-shot-preview");
			expect(element).toBeTruthy();
			return element as HTMLVideoElement;
		});
		expect(video.getAttribute("src")).toBe("https://x/shot1.mp4");
		const button = card.querySelector(".rmk-stage-shot-play") as HTMLButtonElement;
		expect(button).toBeTruthy();
		fireEvent.click(button);
		expect(play).toHaveBeenCalledOnce();
		Object.defineProperty(video, "paused", { value: false, configurable: true });
		fireEvent.click(button);
		expect(pause).toHaveBeenCalled();
	});
});

// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ContentCreationPluginRuntime } from "../src/plugin/runtime";
import { RemakeWorkbench } from "../src/remake/RemakeWorkbench";

vi.mock("@astravia-org/plugin-sdk", () => ({
	useActivityTab: () => ({ cwd: "C:/project" }),
	useTranslation: () => ({
		t: (key: string, params?: Record<string, unknown>) =>
			params ? `${key}:${JSON.stringify(params)}` : key,
	}),
}));

describe("RemakeWorkbench", () => {
	afterEach(cleanup);

	it("creates a plan, edits characters/scenes/shots and applies it to the project graph", async () => {
		const save = vi.fn().mockResolvedValue(undefined);
		const applyRemakePlan = vi.fn().mockResolvedValue({
			projectId: "project",
			revision: 3,
			nodeCount: 7,
			edgeCount: 8,
			nodeIds: ["remake-1-character-1", "remake-1-scene-1", "remake-1-shot-1-video"],
		});
		const prepareRemakeGenerationRun = vi.fn().mockResolvedValue(undefined);
		const runtime = {
			remakePlans: { load: vi.fn().mockResolvedValue([]), save },
			generation: {
				listModels: () => [{ outputKind: "video", durations: [5, 8] }],
			},
			applyRemakePlan,
			prepareRemakeGenerationRun,
			notifyError: vi.fn(),
		} as unknown as ContentCreationPluginRuntime;

		render(<RemakeWorkbench runtime={runtime} />);
		await waitFor(() => expect(screen.getByRole("button", { name: "remake.new" })).toBeTruthy());
		fireEvent.click(screen.getByRole("button", { name: "remake.new" }));

		expect(screen.getAllByDisplayValue("remake.defaultName").length).toBeGreaterThan(0);

		fireEvent.click(screen.getByRole("button", { name: "remake.character.add" }));
		expect(screen.queryByTestId("remake-shot-editor-remove")).toBeNull();
		fireEvent.change(screen.getByLabelText("remake.character.name"), { target: { value: "林夏" } });
		fireEvent.change(screen.getByLabelText("remake.character.visualPrompt"), {
			target: { value: "短发风衣" },
		});

		fireEvent.click(screen.getByRole("button", { name: "remake.scene.add" }));
		fireEvent.change(screen.getByLabelText("remake.scene.name"), { target: { value: "雨夜街口" } });

		fireEvent.change(screen.getByLabelText("remake.shot.title"), { target: { value: "重逢" } });
		fireEvent.change(screen.getByLabelText("remake.shot.scene"), { target: { value: screen.getByRole("option", { name: "雨夜街口" }).getAttribute("value") ?? "" } });
		fireEvent.click(screen.getAllByRole("checkbox")[0]!);
		fireEvent.change(screen.getByLabelText("remake.shot.camera"), { target: { value: "中景" } });
		fireEvent.change(screen.getByLabelText("remake.shot.visualPrompt"), { target: { value: "雨中对视" } });
		fireEvent.change(screen.getByLabelText("remake.shot.motionPrompt"), { target: { value: "撑伞走近" } });

		fireEvent.click(screen.getByRole("button", { name: "remake.line.add" }));
		fireEvent.change(screen.getByLabelText("remake.line.speaker"), { target: { value: "林夏" } });
		fireEvent.change(screen.getByLabelText("remake.line.text"), { target: { value: "好久不见" } });
		fireEvent.change(screen.getByLabelText("remake.line.start"), { target: { value: "0.5" } });
		fireEvent.change(screen.getByLabelText("remake.line.end"), { target: { value: "1.8" } });

		await waitFor(
			() => {
				expect(save).toHaveBeenCalledWith(
					"C:/project",
					expect.arrayContaining([
						expect.objectContaining({
							plan: expect.objectContaining({
								characters: [expect.objectContaining({ name: "林夏", visualPrompt: "短发风衣" })],
								scenes: [expect.objectContaining({ name: "雨夜街口" })],
								shots: [
									expect.objectContaining({
										title: "重逢",
										camera: "中景",
										characterIds: [expect.any(String)],
										lines: [expect.objectContaining({ speakerName: "林夏", text: "好久不见" })],
									}),
								],
							}),
						}),
					]),
				);
			},
			{ timeout: 1500 },
		);

		fireEvent.click(screen.getByRole("button", { name: "remake.apply" }));
		await waitFor(() => expect(applyRemakePlan).toHaveBeenCalledOnce());
		expect(applyRemakePlan).toHaveBeenCalledWith(
			"C:/project",
			expect.objectContaining({
				adaptedTitle: "remake.defaultName",
				shots: [expect.objectContaining({ title: "重逢", sceneId: expect.any(String) })],
			}),
			expect.objectContaining({ idPrefix: expect.stringContaining("remake-") }),
		);
		expect(screen.getByText('remake.apply.done:{"nodes":7,"edges":8}')).toBeTruthy();

		fireEvent.click(screen.getByRole("button", { name: "remake.generate" }));
		await waitFor(() =>
			expect(prepareRemakeGenerationRun).toHaveBeenCalledWith("C:/project", [
				"remake-1-character-1",
				"remake-1-scene-1",
				"remake-1-shot-1-video",
			]),
		);
	}, 15_000);

	it("supports the shot filmstrip: add, select, duplicate, move and delete with autosave", async () => {
		const save = vi.fn().mockResolvedValue(undefined);
		const runtime = {
			remakePlans: { load: vi.fn().mockResolvedValue([]), save },
			generation: { listModels: () => [{ outputKind: "video", durations: [5, 8] }] },
			applyRemakePlan: vi.fn(),
			prepareRemakeGenerationRun: vi.fn(),
			notifyError: vi.fn(),
		} as unknown as ContentCreationPluginRuntime;
		const { container } = render(<RemakeWorkbench runtime={runtime} />);
		await waitFor(() => expect(screen.getByRole("button", { name: "remake.new" })).toBeTruthy());
		fireEvent.click(screen.getByRole("button", { name: "remake.new" }));

		const strip = screen.getByTestId("remake-shot-strip");
		expect(strip.className).toContain("rmk-strip");
		expect(strip.querySelectorAll(".rmk-shot")).toHaveLength(1);
		// The number and duration share one meta row above the title, matching the upstream card.
		const meta = strip.querySelector(".rmk-shot-meta") as HTMLElement;
		expect(meta.querySelector(".rmk-shot-no")?.textContent).toBe("#1");
		expect(meta.querySelector(".rmk-shot-time")?.textContent).toBe("5s");
		// No tone-less status dot on the shot card, and the actions use the icon set instead of text glyphs.
		expect(strip.querySelector(".rmk-dot")).toBeNull();
		const firstAction = strip.querySelector(".rmk-shot-action") as HTMLElement;
		expect(firstAction.innerHTML).toContain("lucide--arrow-left");
		const singleDelete = strip.querySelector(".rmk-shot-action[aria-label='remake.shot.remove']") as HTMLButtonElement;
		expect(singleDelete.disabled).toBe(true);

		fireEvent.click(strip.querySelector(".rmk-shot-add")!);
		expect(strip.querySelectorAll(".rmk-shot")).toHaveLength(2);
		expect(strip.querySelectorAll(".rmk-shot")[1]?.getAttribute("aria-current")).toBe("true");

		fireEvent.click(strip.querySelectorAll(".rmk-shot-main")[0]!);
		expect(strip.querySelectorAll(".rmk-shot")[0]?.getAttribute("aria-current")).toBe("true");
		fireEvent.click(strip.querySelectorAll(".rmk-shot-action[aria-label='remake.shot.duplicate']")[0]!);
		expect(strip.querySelectorAll(".rmk-shot")).toHaveLength(3);
		expect(strip.querySelectorAll(".rmk-shot-title")[1]?.textContent).toContain("remake.shot.copySuffix");
		expect(strip.querySelectorAll(".rmk-shot")[1]?.getAttribute("aria-current")).toBe("true");

		const firstTitle = strip.querySelectorAll(".rmk-shot-title")[0]?.textContent;
		const secondTitle = strip.querySelectorAll(".rmk-shot-title")[1]?.textContent;
		fireEvent.click(strip.querySelectorAll(".rmk-shot-action[aria-label='remake.shot.moveLeft']")[1]!);
		expect(strip.querySelectorAll(".rmk-shot-title")[0]?.textContent).toBe(secondTitle);
		expect(strip.querySelectorAll(".rmk-shot-title")[1]?.textContent).toBe(firstTitle);

		fireEvent.click(strip.querySelectorAll(".rmk-shot-action[aria-label='remake.shot.remove']")[0]!);
		expect(strip.querySelectorAll(".rmk-shot")).toHaveLength(2);
		await waitFor(() =>
			expect(save).toHaveBeenCalledWith(
				"C:/project",
				expect.arrayContaining([
					expect.objectContaining({ plan: expect.objectContaining({ shots: expect.any(Array) }) }),
				]),
			),
		);
	});

	it("renders adp-cast character cards with initial, role, voice and selection", () => {
		const runtime = {
			remakePlans: { load: vi.fn().mockResolvedValue([]), save: vi.fn().mockResolvedValue(undefined) },
			generation: { listModels: () => [{ outputKind: "video", durations: [5] }] },
			applyRemakePlan: vi.fn(),
			prepareRemakeGenerationRun: vi.fn(),
			notifyError: vi.fn(),
		} as unknown as ContentCreationPluginRuntime;
		const { container } = render(<RemakeWorkbench runtime={runtime} />);
		return waitFor(() => expect(screen.getByRole("button", { name: "remake.new" })).toBeTruthy()).then(() => {
			fireEvent.click(screen.getByRole("button", { name: "remake.new" }));
			fireEvent.click(screen.getByRole("button", { name: "remake.character.add" }));
			fireEvent.change(screen.getByLabelText("remake.character.name"), { target: { value: "林夏" } });
			fireEvent.change(screen.getByLabelText("remake.character.role"), { target: { value: "侦探" } });
			fireEvent.change(screen.getByLabelText("remake.character.voiceStyle"), { target: { value: "冷静" } });

			const card = container.querySelector(".adp-cast") as HTMLElement;
			expect(card).toBeTruthy();
			expect(card.querySelector(".adp-cast-photo")?.textContent).toBe("林");
			expect(card.querySelector(".adp-cast-name")?.textContent).toBe("林夏");
			expect(card.textContent).toContain("侦探");
			expect(card.textContent).toContain("冷静");
			expect(card.getAttribute("data-active")).toBe("true");

			fireEvent.click(screen.getByRole("button", { name: "remake.character.add" }));
			const cards = container.querySelectorAll(".adp-cast");
			expect(cards).toHaveLength(2);
			fireEvent.click(cards[0]!.querySelector(".adp-cast-card-main")!);
			expect(cards[0]!.getAttribute("data-active")).toBe("true");
			fireEvent.click(cards[0]!.querySelector(".adp-cast-remove")!);
			expect(container.querySelectorAll(".adp-cast")).toHaveLength(1);

			const shotChip = container.querySelector("button.adp-select-chip") as HTMLElement;
			expect(shotChip).toBeTruthy();
			expect(shotChip.getAttribute("aria-pressed")).toBe("true");
			expect(shotChip.className).not.toContain("rounded-md");
			expect(shotChip.className).not.toContain("border-border");
			// Scene pickers use their own chip class instead of borrowing the cast-card wrapper.
			expect(container.querySelector("button.adp-cast")).toBeNull();
		});
	});

	it("renders the production stage, loads applied node statuses and refreshes", async () => {
		const applyRemakePlan = vi.fn().mockResolvedValue({
			projectId: "project",
			revision: 4,
			nodeCount: 5,
			edgeCount: 4,
			nodeIds: ["remake-1-shot-1-video"],
		});
		const prepareRemakeGenerationRun = vi.fn().mockResolvedValue(undefined);
		const project = {
			projectId: "project",
			graph: {
				nodes: [
					{
						id: "remake-1-shot-1-video",
						kind: "video-generator",
						name: "Shot video",
						position: { x: 0, y: 0 },
						status: "failed",
						data: {},
					},
				],
				edges: [],
			},
			jobs: [{ id: "job-1", nodeId: "remake-1-shot-1-video", status: "failed", error: "boom", progress: 0, createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z" }],
			timeline: { tracks: [] },
			assets: [],
		};
		const load = vi.fn().mockResolvedValue(project);
		const runtime = {
			remakePlans: { load: vi.fn().mockResolvedValue([]), save: vi.fn().mockResolvedValue(undefined) },
			generation: { listModels: () => [{ outputKind: "video", durations: [5] }] },
			workspace: { load },
			applyRemakePlan,
			prepareRemakeGenerationRun,
			notifyError: vi.fn(),
		} as unknown as ContentCreationPluginRuntime;

		render(<RemakeWorkbench runtime={runtime} />);
		await waitFor(() => expect(screen.getByRole("button", { name: "remake.new" })).toBeTruthy());
		const newPlanButton = screen.getByRole("button", { name: "remake.new" });
		expect(newPlanButton.className).toContain("rmk-header-btn-primary");
		expect(newPlanButton.className).toContain("rmk-header-btn");
		fireEvent.click(newPlanButton);
		fireEvent.click(screen.getByRole("button", { name: "remake.scene.add" }));
		fireEvent.change(screen.getByLabelText("remake.shot.scene"), {
			target: { value: screen.getByRole("option", { name: "remake.newScene" }).getAttribute("value") ?? "" },
		});
		expect(document.querySelector(".adp-cast-grid > button.adp-select-chip")).toBeTruthy();
		expect(document.querySelector(".adp-cast-grid > button.adp-select-chip")?.getAttribute("aria-pressed")).toBe("true");
		expect(screen.getByTestId("remake-stage-not-applied")).toBeTruthy();

		fireEvent.click(screen.getByTestId("remake-stage-apply"));
		await waitFor(() => expect(applyRemakePlan).toHaveBeenCalledOnce());
		await waitFor(() => expect(screen.getByText("boom")).toBeTruthy());
		const stage = screen.getByTestId("remake-production-stage");
		// The production stage sits in the same panel card as the validation and take panels.
		expect(screen.getByTestId("remake-workbench-stage").className).toContain("rmk-workbench-panel");
		// The progress bar only appears while a batch is running; the phase bar shows numbered phases.
		expect(stage.querySelector(".rmk-stage-progress-bar")).toBeNull();
		expect(Array.from(stage.querySelectorAll(".rmk-formula-num")).map((el) => el.textContent)).toEqual([
			"01",
			"02",
			"03",
			"04",
		]);
		expect(stage.textContent).toContain("remake.stage.status.failed");
		expect(stage.textContent).toContain("remake.stage.summaryCharacters");
		expect(stage.textContent).toContain("remake.stage.summaryEditor");

		const loadCalls = load.mock.calls.length;
		fireEvent.click(screen.getByTestId("remake-stage-refresh"));
		await waitFor(() => expect(load.mock.calls.length).toBeGreaterThan(loadCalls));

		fireEvent.click(screen.getByTestId("remake-stage-prepare"));
		await waitFor(() =>
			expect(prepareRemakeGenerationRun).toHaveBeenCalledWith("C:/project", ["remake-1-shot-1-video"]),
		);
	});

	it("runs all ready nodes sequentially, continues after failures, reports errors and retries one shot", async () => {
		const sceneNodeId = "remake-1-scene-1";
		const shotNodeId = "remake-1-shot-1-video";
		const applyRemakePlan = vi.fn().mockResolvedValue({
			projectId: "project",
			revision: 5,
			nodeCount: 5,
			edgeCount: 4,
			nodeIds: [sceneNodeId, shotNodeId],
			nodeMap: {
				characters: {},
				scenes: {},
				shotPrompts: [],
				shotVideos: [shotNodeId],
			},
		});
		let releaseGate: (() => void) | undefined;
		const gate = new Promise<void>((resolve) => {
			releaseGate = resolve;
		});
		const runNode = vi.fn(async (_cwd: string, nodeId: string) => {
			if (nodeId === sceneNodeId) {
				await gate;
				throw new Error("scene boom");
			}
			if (nodeId === shotNodeId) {
				throw new Error("shot boom");
			}
		});
		const project = {
			projectId: "project",
			graph: {
				nodes: [
					{
						id: sceneNodeId,
						kind: "image-generator",
						name: "Scene image",
						position: { x: 0, y: 0 },
						status: "idle",
						data: {},
					},
					{
						id: shotNodeId,
						kind: "video-generator",
						name: "Shot video",
						position: { x: 0, y: 0 },
						status: "failed",
						data: {},
					},
				],
				edges: [],
			},
			jobs: [],
			timeline: { tracks: [] },
			assets: [],
		};
		const load = vi.fn().mockResolvedValue(project);
		const runtime = {
			remakePlans: { load: vi.fn().mockResolvedValue([]), save: vi.fn().mockResolvedValue(undefined) },
			generation: { listModels: () => [{ outputKind: "video", durations: [5] }], runNode },
			workspace: { load },
			applyRemakePlan,
			prepareRemakeGenerationRun: vi.fn().mockResolvedValue(undefined),
			notify: vi.fn(),
			notifyError: vi.fn(),
		} as unknown as ContentCreationPluginRuntime;

		render(<RemakeWorkbench runtime={runtime} />);
		await waitFor(() => expect(screen.getByRole("button", { name: "remake.new" })).toBeTruthy());
		fireEvent.click(screen.getByRole("button", { name: "remake.new" }));
		fireEvent.click(screen.getByRole("button", { name: "remake.scene.add" }));
		fireEvent.change(screen.getByLabelText("remake.shot.scene"), {
			target: { value: screen.getByRole("option", { name: "remake.newScene" }).getAttribute("value") ?? "" },
		});
		fireEvent.click(screen.getByTestId("remake-stage-apply"));
		await waitFor(() => expect(applyRemakePlan).toHaveBeenCalledOnce());
		await waitFor(() => expect(screen.getByTestId("remake-generate-all")).toBeTruthy());
		const loadsBefore = load.mock.calls.length;

		const generateAll = screen.getByTestId("remake-generate-all") as HTMLButtonElement;
		await waitFor(() => expect(generateAll.disabled).toBe(false));
		fireEvent.click(generateAll);
		await waitFor(() => expect(runNode).toHaveBeenCalledWith("C:/project", sceneNodeId));
		expect(generateAll.disabled).toBe(true);
		expect(generateAll.textContent).toContain("remake.stage.generatingProgress");
		releaseGate?.();
		await waitFor(() => expect(runNode).toHaveBeenCalledWith("C:/project", shotNodeId));
		await waitFor(() => expect(load.mock.calls.length).toBeGreaterThan(loadsBefore));
		await waitFor(() => expect(generateAll.disabled).toBe(false));
		expect(runNode.mock.calls.map((call) => call[1])).toEqual([sceneNodeId, shotNodeId]);
		expect(screen.getAllByRole("alert").map((el) => el.textContent).join(" ")).toContain(
			"remake.stage.someFailed",
		);
		expect(screen.getByTestId("remake-stage-error-bar").textContent).toContain("remake.stage.failedBar");
		expect(screen.getByText("shot boom")).toBeTruthy();

		fireEvent.click(screen.getByTestId("remake-shot-run-0"));
		await waitFor(() => expect(runNode).toHaveBeenCalledTimes(3));
		expect(runNode.mock.calls.map((call) => call[1])).toEqual([sceneNodeId, shotNodeId, shotNodeId]);
	});

	it("records the applied workflow on the saved plan and restores it when reopened", async () => {
		const save = vi.fn().mockResolvedValue(undefined);
		let stored: unknown[] = [];
		const applyRemakePlan = vi.fn().mockResolvedValue({
			projectId: "project",
			revision: 2,
			nodeCount: 4,
			edgeCount: 3,
			nodeIds: ["remake-1-character-1", "remake-1-shot-1-video"],
		});
		const runtime = {
			remakePlans: {
				load: vi.fn().mockImplementation(async () => stored),
				save: vi.fn().mockImplementation(async (_cwd: string, plans: unknown[]) => {
					stored = plans;
					save(_cwd, plans);
				}),
			},
			generation: { listModels: () => [{ outputKind: "video", durations: [5] }] },
			workspace: { load: vi.fn().mockResolvedValue({ projectId: "project", graph: { nodes: [], edges: [] }, jobs: [], timeline: { tracks: [] }, assets: [] }) },
			applyRemakePlan,
			prepareRemakeGenerationRun: vi.fn().mockResolvedValue(undefined),
			notify: vi.fn(),
			notifyError: vi.fn(),
		} as unknown as ContentCreationPluginRuntime;

		const first = render(<RemakeWorkbench runtime={runtime} />);
		await waitFor(() => expect(screen.getByRole("button", { name: "remake.new" })).toBeTruthy());
		fireEvent.click(screen.getByRole("button", { name: "remake.new" }));
		fireEvent.click(screen.getByRole("button", { name: "remake.scene.add" }));
		fireEvent.change(screen.getByLabelText("remake.shot.scene"), {
			target: { value: screen.getByRole("option", { name: "remake.newScene" }).getAttribute("value") ?? "" },
		});
		fireEvent.click(screen.getByTestId("remake-stage-apply"));
		await waitFor(() => expect(applyRemakePlan).toHaveBeenCalledOnce());
		await waitFor(
			() => {
				const record = stored[0] as {
					workflow?: { nodeIds?: string[]; nodeCount?: number; appliedAt?: string };
					runs?: Array<{ status?: string; workflow?: unknown }>;
				};
				expect(record?.workflow?.nodeIds).toEqual(["remake-1-character-1", "remake-1-shot-1-video"]);
				expect(record?.workflow?.nodeCount).toBe(4);
				expect(record?.workflow?.appliedAt).toEqual(expect.any(String));
				expect(record?.runs?.[0]?.status).toBe("ready");
				expect(record?.runs?.[0]?.workflow).toEqual(record?.workflow);
			},
			{ timeout: 1500 },
		);

		// Applying the same plan again must not reuse node ids (node.add rejects existing ids).
		fireEvent.click(screen.getByTestId("remake-stage-apply"));
		await waitFor(() => expect(applyRemakePlan).toHaveBeenCalledTimes(2));
		expect(applyRemakePlan.mock.calls[0]?.[2]).not.toMatchObject({ idPrefix: applyRemakePlan.mock.calls[1]?.[2]?.idPrefix });

		// Reopening the workbench restores the applied state from the stored workflow.
		first.unmount();
		render(<RemakeWorkbench runtime={runtime} />);
		await waitFor(() => expect(screen.getByRole("button", { name: "remake.new" })).toBeTruthy());
		await waitFor(() => expect(screen.queryByTestId("remake-stage-not-applied")).toBeNull());
		expect((screen.getByTestId("remake-stage-prepare") as HTMLButtonElement).disabled).toBe(false);
	});

	it("shows the character portrait image when a character already has one", async () => {
		const plan = {
			adaptedTitle: "雨夜重逢",
			logline: "",
			aspectRatio: "9:16",
			characters: [
				{ id: "character-1", name: "林夏", visualPrompt: "", photoUrl: "https://x/linxia.png" },
				{ id: "character-2", name: "周野", visualPrompt: "" },
			],
			scenes: [],
			shots: [{ index: 1, title: "重逢", sceneId: "", characterIds: [], durationSec: 5, camera: "", visualPrompt: "", motionPrompt: "", lines: [] }],
		};
		const runtime = {
			remakePlans: {
				load: vi.fn().mockResolvedValue([
					{ id: "plan-1", name: "雨夜重逢", plan, updatedAt: "2026-12-22T00:00:00.000Z" },
				]),
				save: vi.fn().mockResolvedValue(undefined),
			},
			generation: { listModels: () => [{ outputKind: "video", durations: [5] }] },
			applyRemakePlan: vi.fn(),
			prepareRemakeGenerationRun: vi.fn(),
			notifyError: vi.fn(),
		} as unknown as ContentCreationPluginRuntime;
		const { container } = render(<RemakeWorkbench runtime={runtime} />);
		await waitFor(() => expect(screen.getByRole("button", { name: "remake.new" })).toBeTruthy());
		const cards = container.querySelectorAll(".adp-cast");
		expect(cards).toHaveLength(2);
		expect(cards[0]?.querySelector(".adp-cast-photo img")?.getAttribute("src")).toBe("https://x/linxia.png");
		expect(cards[0]?.querySelector(".adp-cast-photo")?.getAttribute("data-empty")).toBeNull();
		expect(cards[1]?.querySelector(".adp-cast-photo img")).toBeNull();
		expect(cards[1]?.querySelector(".adp-cast-photo")?.getAttribute("data-empty")).toBe("true");
		expect(cards[1]?.querySelector(".adp-cast-photo")?.textContent).toBe("周");
	});

	it("keeps the active run plan in step with workbench edits and applies the stored model settings", async () => {
		const oldPlan = {
			adaptedTitle: "旧标题",
			logline: "旧梗概",
			aspectRatio: "9:16",
			characters: [],
			scenes: [{ id: "scene-1", name: "主场景", visualPrompt: "" }],
			shots: [
				{
					index: 1,
					title: "旧镜头",
					sceneId: "scene-1",
					characterIds: [],
					durationSec: 5,
					camera: "",
					visualPrompt: "",
					motionPrompt: "",
					lines: [],
				},
			],
		};
		const save = vi.fn().mockResolvedValue(undefined);
		const applyRemakePlan = vi.fn().mockResolvedValue({
			projectId: "project",
			revision: 1,
			nodeCount: 3,
			edgeCount: 2,
			nodeIds: [],
		});
		const runtime = {
			remakePlans: {
				load: vi.fn().mockResolvedValue([
					{
						id: "plan-1",
						name: "雨夜重逢",
						plan: oldPlan,
						updatedAt: "2026-12-22T00:00:00.000Z",
						runs: [
							{
								runId: "run-a",
								adaptedTitle: "旧标题",
								createdAt: "2026-12-22T00:00:00.000Z",
								plan: oldPlan,
								status: "draft",
							},
						],
						activeRunId: "run-a",
						settings: {
							imageModel: { providerId: "p-img", modelId: "img-1" },
							videoModel: { providerId: "p-vid", modelId: "vid-1" },
							shotSource: "text-to-video",
						},
					},
				]),
				save,
			},
			generation: { listModels: () => [{ outputKind: "video", durations: [5] }] },
			applyRemakePlan,
			prepareRemakeGenerationRun: vi.fn(),
			notifyError: vi.fn(),
		} as unknown as ContentCreationPluginRuntime;
		render(<RemakeWorkbench runtime={runtime} />);
		await waitFor(() => expect(screen.getByLabelText("remake.shot.title")).toBeTruthy());
		fireEvent.change(screen.getByLabelText("remake.shot.title"), { target: { value: "新镜头" } });
		await waitFor(
			() => {
				const saved = save.mock.calls.at(-1)?.[1] as Array<{
					plan: { shots: Array<{ title: string }> };
					runs?: Array<{ plan?: { shots: Array<{ title: string }> } }>;
				}>;
				expect(saved[0]?.plan.shots[0]?.title).toBe("新镜头");
				expect(saved[0]?.runs?.[0]?.plan?.shots[0]?.title).toBe("新镜头");
			},
			{ timeout: 1500 },
		);

		fireEvent.click(screen.getByRole("button", { name: "remake.apply" }));
		await waitFor(() => expect(applyRemakePlan).toHaveBeenCalledOnce());
		const options = applyRemakePlan.mock.calls[0]?.[2] as {
			models?: { image?: unknown; video?: unknown };
			shotSource?: string;
		};
		expect(options.models).toEqual({
			image: { providerId: "p-img", modelId: "img-1" },
			video: { providerId: "p-vid", modelId: "vid-1" },
		});
		expect(options.shotSource).toBe("text-to-video");
	});

	it("writes a director adjustment back to the plan and restores it when the re-shoot fails", async () => {
		const plan = {
			adaptedTitle: "雨夜重逢",
			logline: "",
			aspectRatio: "9:16",
			characters: [],
			scenes: [{ id: "scene-1", name: "主场景", visualPrompt: "" }],
			shots: [
				{
					index: 1,
					title: "重逢",
					sceneId: "scene-1",
					characterIds: [],
					durationSec: 5,
					camera: "中景",
					visualPrompt: "原画面",
					motionPrompt: "原运动",
					lines: [],
				},
			],
		};
		const workflow = {
			projectId: "project",
			nodeCount: 2,
			appliedAt: "2026-12-22T00:00:00.000Z",
			nodeIds: ["n-shot-1-video"],
			nodeMap: {
				characters: {},
				scenes: {},
				shotPrompts: ["n-shot-1-prompt"],
				shotVideos: ["n-shot-1-video"],
			},
		};
		const project = {
			projectId: "project",
			assets: [],
			graph: {
				nodes: [
					{
						id: "n-shot-1-video",
						kind: "video-generator",
						name: "Shot 1",
						position: { x: 0, y: 0 },
						status: "idle",
						data: {},
					},
				],
				edges: [],
			},
			jobs: [],
			timeline: { tracks: [] },
		};
		const save = vi.fn().mockResolvedValue(undefined);
		const runNode = vi.fn().mockResolvedValue(project);
		const dispatch = vi.fn().mockResolvedValue(undefined);
		const completeRemakeText = vi.fn().mockResolvedValue({
			text: JSON.stringify({ visualPrompt: "新画面", motionPrompt: "新运动" }),
			modelKey: "m1",
		});
		const runtime = {
			remakePlans: {
				load: vi.fn().mockResolvedValue([
					{
						id: "plan-1",
						name: "雨夜重逢",
						plan,
						updatedAt: "2026-12-22T00:00:00.000Z",
						workflow,
						runs: [
							{
								runId: "plan-1",
								adaptedTitle: plan.adaptedTitle,
								createdAt: "2026-12-22T00:00:00.000Z",
								plan,
								status: "ready",
								workflow,
							},
						],
						activeRunId: "plan-1",
					},
				]),
				save,
			},
			generation: { listModels: () => [{ outputKind: "video", durations: [5] }], runNode },
			workspace: { load: vi.fn().mockResolvedValue(project), dispatch },
			applyRemakePlan: vi.fn(),
			prepareRemakeGenerationRun: vi.fn(),
			completeRemakeText,
			notify: vi.fn(),
			notifyError: vi.fn(),
		} as unknown as ContentCreationPluginRuntime;
		render(<RemakeWorkbench runtime={runtime} />);
		await waitFor(() => expect(screen.getByTestId("remake-shot-direction-0")).toBeTruthy());
		fireEvent.click(screen.getByTestId("remake-shot-direction-0"));
		fireEvent.change(screen.getByTestId("remake-shot-revision-note"), { target: { value: "加强雨夜氛围" } });
		fireEvent.click(screen.getByTestId("remake-shot-revision-suggest"));
		fireEvent.click(await screen.findByTestId("remake-shot-revision-adopt"));
		await waitFor(
			() => {
				const saved = save.mock.calls.at(-1)?.[1] as Array<{ plan: { shots: Array<{ visualPrompt: string }> } }>;
				expect(saved[0]?.plan.shots[0]?.visualPrompt).toBe("新画面");
			},
			{ timeout: 1500 },
		);
		await waitFor(() => expect(runNode).toHaveBeenCalledWith("C:/project", "n-shot-1-video"));

		// A failed re-shoot restores the plan that was in place before this revision.
		completeRemakeText.mockResolvedValueOnce({
			text: JSON.stringify({ visualPrompt: "失败画面", motionPrompt: "失败运动" }),
			modelKey: "m1",
		});
		runNode.mockRejectedValueOnce(new Error("video node failed"));
		fireEvent.click(screen.getByTestId("remake-shot-direction-0"));
		fireEvent.change(screen.getByTestId("remake-shot-revision-note"), { target: { value: "再改一次" } });
		fireEvent.click(screen.getByTestId("remake-shot-revision-suggest"));
		fireEvent.click(await screen.findByTestId("remake-shot-revision-adopt"));
		const error = await screen.findByTestId("remake-shot-revision-error");
		expect(error.textContent).toContain("video node failed");
		await waitFor(
			() => {
				const saved = save.mock.calls.at(-1)?.[1] as Array<{ plan: { shots: Array<{ visualPrompt: string }> } }>;
				expect(saved[0]?.plan.shots[0]?.visualPrompt).toBe("新画面");
			},
			{ timeout: 1500 },
		);
	});

	it("prepares only applied nodes that still exist and reports a stale workflow", async () => {
		const plan = {
			adaptedTitle: "改编标题",
			logline: "",
			aspectRatio: "9:16",
			characters: [],
			scenes: [],
			shots: [
				{
					index: 1,
					title: "镜头 1",
					sceneId: "",
					characterIds: [],
					durationSec: 5,
					camera: "",
					visualPrompt: "",
					motionPrompt: "",
					lines: [],
				},
			],
		};
		const storedPlan = (nodeIds: string[]) => ({
			id: "story-1",
			name: "计划一",
			plan,
			updatedAt: "2026-12-22T00:00:00.000Z",
			workflow: { projectId: "project", nodeCount: nodeIds.length, appliedAt: "2026-12-22T00:00:00.000Z", nodeIds },
		});
		const project = {
			projectId: "project",
			graph: {
				nodes: [
					{
						id: "remake-1-shot-1-video",
						kind: "video-generator",
						name: "Shot video",
						position: { x: 0, y: 0 },
						status: "succeeded",
						data: {},
					},
				],
				edges: [],
			},
			jobs: [],
			timeline: { tracks: [] },
			assets: [],
		};
		const runtimeFor = (nodeIds: string[]) => {
			const prepareRemakeGenerationRun = vi.fn().mockResolvedValue(undefined);
			const notify = vi.fn();
			const runtime = {
				remakePlans: { load: vi.fn().mockResolvedValue([storedPlan(nodeIds)]), save: vi.fn().mockResolvedValue(undefined) },
				generation: { listModels: () => [{ outputKind: "video", durations: [5] }] },
				workspace: { load: vi.fn().mockResolvedValue(project) },
				applyRemakePlan: vi.fn(),
				prepareRemakeGenerationRun,
				notify,
				notifyError: vi.fn(),
			} as unknown as ContentCreationPluginRuntime;
			return { runtime, prepareRemakeGenerationRun, notify };
		};

		const partial = runtimeFor(["remake-gone-character-1", "remake-1-shot-1-video"]);
		render(<RemakeWorkbench runtime={partial.runtime} />);
		const generate = await screen.findByRole("button", { name: "remake.generate" });
		await waitFor(() => expect((generate as HTMLButtonElement).disabled).toBe(false));
		fireEvent.click(generate);
		await waitFor(() =>
			expect(partial.prepareRemakeGenerationRun).toHaveBeenCalledWith("C:/project", ["remake-1-shot-1-video"]),
		);
		// One stale id was skipped and the user is told how many were dropped.
		expect(partial.notify).toHaveBeenCalledWith('remake.error.skippedNodes:{"count":1}');
		cleanup();

		// Every applied node is gone (canvas switched or nodes deleted): show a friendly notice
		// instead of letting prepareRun throw "node not found".
		const stale = runtimeFor(["remake-gone-character-1"]);
		render(<RemakeWorkbench runtime={stale.runtime} />);
		const staleGenerate = await screen.findByRole("button", { name: "remake.generate" });
		await waitFor(() => expect((staleGenerate as HTMLButtonElement).disabled).toBe(false));
		fireEvent.click(staleGenerate);
		await waitFor(() => expect(stale.notify).toHaveBeenCalledWith("remake.error.staleWorkflow"));
		expect(stale.prepareRemakeGenerationRun).not.toHaveBeenCalled();
		expect(screen.getByText("remake.error.staleWorkflow")).toBeTruthy();
	});

	it("imports the sample media when applying a sample-sourced plan to the project", async () => {
		const { STUDIO_SAMPLES } = await import("../src/studio/sample-workflows");
		const sample = STUDIO_SAMPLES[0]!;
		vi.stubGlobal(
			"fetch",
			vi.fn(async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(3) })),
		);
		const importTemplateMediaAssets = vi.fn(
			async (_cwd: string | null, files: ReadonlyArray<{ name: string }>) =>
				Object.fromEntries(files.map((file) => [file.name, `asset:${file.name}`])),
		);
		const applyRemakePlan = vi.fn().mockResolvedValue({
			projectId: "project",
			revision: 2,
			nodeCount: 6,
			edgeCount: 5,
			nodeIds: ["remake-1-shot-1-video"],
		});
		const record = {
			id: "sample-plan",
			name: sample.title,
			plan: sample.plan,
			updatedAt: "2026-12-22T00:00:00.000Z",
			source: {
				kind: "sample" as const,
				title: sample.title,
				summary: sample.sourceSummary,
				aspectRatio: sample.aspectRatio,
				sampleId: sample.id,
			},
		};
		const runtime = {
			remakePlans: { load: vi.fn().mockResolvedValue([record]), save: vi.fn().mockResolvedValue(undefined) },
			generation: { listModels: () => [{ outputKind: "video", durations: [5] }] },
			applyRemakePlan,
			importTemplateMediaAssets,
			prepareRemakeGenerationRun: vi.fn(),
			notifyError: vi.fn(),
		} as unknown as ContentCreationPluginRuntime;
		render(<RemakeWorkbench runtime={runtime} />);
		const apply = await screen.findByRole("button", { name: "remake.apply" });
		fireEvent.click(apply);
		await waitFor(() => expect(applyRemakePlan).toHaveBeenCalledOnce());
		expect(importTemplateMediaAssets).toHaveBeenCalledOnce();
		expect(applyRemakePlan.mock.calls[0]?.[2]).toMatchObject({
			media: { outputVideo: expect.stringMatching(/^asset:/) },
		});
		vi.unstubAllGlobals();
	});

	it("groups the top bar actions and opens the shooting prompt in a modal", async () => {
		const plan = {
			adaptedTitle: "雨夜重逢",
			logline: "",
			aspectRatio: "9:16",
			characters: [],
			scenes: [{ id: "scene-1", name: "主场景", visualPrompt: "" }],
			shots: [
				{
					index: 1,
					title: "重逢",
					sceneId: "scene-1",
					characterIds: [],
					durationSec: 5,
					camera: "中景",
					visualPrompt: "雨夜长街",
					motionPrompt: "镜头缓缓推近",
					lines: [],
				},
			],
		};
		const workflow = {
			projectId: "project",
			nodeCount: 3,
			appliedAt: "2026-12-22T00:00:00.000Z",
			nodeIds: ["remake-1-shot-1-video"],
			nodeMap: {
				characters: {},
				scenes: {},
				shotPrompts: [],
				shotVideos: ["remake-1-shot-1-video"],
			},
		};
		const runtime = {
			remakePlans: {
				load: vi.fn().mockResolvedValue([
					{
						id: "plan-1",
						name: "雨夜重逢",
						plan,
						updatedAt: "2026-12-22T00:00:00.000Z",
						workflow,
						runs: [
							{
								runId: "plan-1",
								adaptedTitle: plan.adaptedTitle,
								createdAt: "2026-12-22T00:00:00.000Z",
								plan,
								status: "ready",
								workflow,
							},
						],
						activeRunId: "plan-1",
					},
				]),
				save: vi.fn().mockResolvedValue(undefined),
			},
			generation: { listModels: () => [{ outputKind: "video", durations: [5] }] },
			workspace: {
				load: vi.fn().mockResolvedValue({
					projectId: "project",
					graph: { nodes: [], edges: [] },
					jobs: [],
					timeline: { tracks: [] },
					assets: [],
				}),
			},
			applyRemakePlan: vi.fn(),
			prepareRemakeGenerationRun: vi.fn(),
			notify: vi.fn(),
			notifyError: vi.fn(),
		} as unknown as ContentCreationPluginRuntime;

		render(<RemakeWorkbench runtime={runtime} />);
		const trigger = await screen.findByTestId("remake-shot-prompt-0");

		// Top bar: title block plus one non-wrapping action group holding all five actions.
		const header = document.querySelector(".rmk-workbench-header") as HTMLElement;
		const actions = header.querySelector(".rmk-workbench-actions") as HTMLElement;
		expect(actions).toBeTruthy();
		expect(actions.querySelectorAll("button")).toHaveLength(5);
		expect(header.querySelector(".rmk-workbench-title")?.textContent).toBe("remake.title");
		// Three panes share the workbench main grid: plans rail, editor and side rail.
		const panes = Array.from(document.querySelectorAll(".rmk-workbench-main > *"));
		expect(panes.map((pane) => pane.className)).toEqual([
			expect.stringContaining("rmk-workbench-plans"),
			expect.stringContaining("rmk-workbench-editor"),
			expect.stringContaining("rmk-workbench-side"),
		]);

		expect(screen.queryByTestId("remake-shot-prompt-modal")).toBeNull();
		fireEvent.click(trigger);
		const modal = screen.getByTestId("remake-shot-prompt-modal");
		expect(modal.getAttribute("role")).toBe("dialog");
		expect(modal.textContent).toContain("雨夜长街");
		expect(modal.textContent).toContain("镜头缓缓推近");
		expect(modal.textContent).toContain("S01");
		fireEvent.click(screen.getByTestId("remake-shot-prompt-close"));
		expect(screen.queryByTestId("remake-shot-prompt-modal")).toBeNull();
	});
	it("binds a portrait from the local character library to the selected character", async () => {
		const save = vi.fn().mockResolvedValue(undefined);
		const runtime = {
			remakePlans: { load: vi.fn().mockResolvedValue([]), save },
			generation: { listModels: () => [{ outputKind: "video", durations: [5, 8] }] },
			applyRemakePlan: vi.fn(),
			prepareRemakeGenerationRun: vi.fn(),
			notifyError: vi.fn(),
			readPluginJson: vi.fn().mockResolvedValue({
				version: 1,
				items: [
					{
						id: "lib-1",
						name: "旧角",
						imageUrl: "data:image/png;base64,AAAA",
						source: "upload",
						createdAt: "2026-01-01T00:00:00.000Z",
					},
				],
			}),
			writePluginJson: vi.fn().mockResolvedValue(undefined),
		} as unknown as ContentCreationPluginRuntime;

		render(<RemakeWorkbench runtime={runtime} />);
		await waitFor(() => expect(screen.getByRole("button", { name: "remake.new" })).toBeTruthy());
		fireEvent.click(screen.getByRole("button", { name: "remake.new" }));
		fireEvent.click(screen.getByRole("button", { name: "remake.character.add" }));

		const select = await waitFor(() => screen.getByLabelText("studio.remake.ws.libraryOpen") as HTMLSelectElement);
		expect(select.querySelectorAll("option")).toHaveLength(2);
		fireEvent.change(select, { target: { value: "lib-1" } });
		expect(screen.getByRole("button", { name: "studio.remake.ws.castUpload" })).toBeTruthy();
		await waitFor(
			() =>
				expect(save).toHaveBeenCalledWith(
					"C:/project",
					expect.arrayContaining([
						expect.objectContaining({
							plan: expect.objectContaining({
								characters: [
									expect.objectContaining({
										photoUrl: "data:image/png;base64,AAAA",
										libraryItemId: "lib-1",
									}),
								],
							}),
						}),
					]),
				),
			{ timeout: 1500 },
		);
	});

	it("shows overview stats and edits the selected shot from the right inspector", async () => {
		const save = vi.fn().mockResolvedValue(undefined);
		const runtime = {
			remakePlans: { load: vi.fn().mockResolvedValue([]), save },
			generation: { listModels: () => [{ outputKind: "video", durations: [5, 8] }] },
			applyRemakePlan: vi.fn(),
			prepareRemakeGenerationRun: vi.fn(),
			notifyError: vi.fn(),
		} as unknown as ContentCreationPluginRuntime;

		render(<RemakeWorkbench runtime={runtime} />);
		await waitFor(() => expect(screen.getByRole("button", { name: "remake.new" })).toBeTruthy());
		fireEvent.click(screen.getByRole("button", { name: "remake.new" }));

		const overview = screen.getByTestId("remake-workbench-overview");
		expect(overview.textContent).toContain("remake.workbench.overview");
		expect(overview.textContent).toContain("remake.workbench.shots");
		expect(overview.textContent).toContain("remake.workbench.seconds");

		const inspector = screen.getByTestId("remake-workbench-inspector");
		expect(inspector.textContent).toContain("remake.workbench.inspector");
		const titleInput = screen.getByLabelText(
			"remake.workbench.inspector · remake.shot.title",
		) as HTMLInputElement;
		fireEvent.change(titleInput, { target: { value: "开场对峙" } });
		await waitFor(
			() =>
				expect(save).toHaveBeenCalledWith(
					"C:/project",
					expect.arrayContaining([
						expect.objectContaining({
							plan: expect.objectContaining({
								shots: [expect.objectContaining({ title: "开场对峙" })],
							}),
						}),
					]),
				),
			{ timeout: 1500 },
		);
	});

	it("links the right inspector tabs to character, scene and shot selections", async () => {
		const save = vi.fn().mockResolvedValue(undefined);
		const runtime = {
			remakePlans: { load: vi.fn().mockResolvedValue([]), save },
			generation: { listModels: () => [{ outputKind: "video", durations: [5, 8] }] },
			applyRemakePlan: vi.fn(),
			prepareRemakeGenerationRun: vi.fn(),
			notifyError: vi.fn(),
		} as unknown as ContentCreationPluginRuntime;

		render(<RemakeWorkbench runtime={runtime} />);
		await waitFor(() => expect(screen.getByRole("button", { name: "remake.new" })).toBeTruthy());
		fireEvent.click(screen.getByRole("button", { name: "remake.new" }));

		const shotTab = screen.getByTestId("remake-inspector-tab-shot");
		const characterTab = screen.getByTestId("remake-inspector-tab-character");
		const sceneTab = screen.getByTestId("remake-inspector-tab-scene");
		expect(shotTab.getAttribute("aria-selected")).toBe("true");
		expect(characterTab.getAttribute("aria-selected")).toBe("false");

		fireEvent.click(screen.getByRole("button", { name: "remake.character.add" }));
		expect(characterTab.getAttribute("aria-selected")).toBe("true");
		const inspectorName = screen.getByLabelText(
			"remake.workbench.inspector · remake.character.name",
		) as HTMLInputElement;
		fireEvent.change(inspectorName, { target: { value: "林夏" } });
		expect(screen.getByLabelText("remake.character.name")).toHaveProperty("value", "林夏");

		fireEvent.click(screen.getByRole("button", { name: "remake.scene.add" }));
		expect(sceneTab.getAttribute("aria-selected")).toBe("true");
		const inspectorScene = screen.getByLabelText(
			"remake.workbench.inspector · remake.scene.name",
		) as HTMLInputElement;
		fireEvent.change(inspectorScene, { target: { value: "雨夜街口" } });
		expect(screen.getByLabelText("remake.scene.name")).toHaveProperty("value", "雨夜街口");

		// Selecting the character card from the middle column focuses the character inspector.
		fireEvent.click(screen.getByTestId(/^remake-cast-/).querySelector(".adp-cast-card-main")!);
		expect(characterTab.getAttribute("aria-selected")).toBe("true");

		fireEvent.click(shotTab);
		expect(shotTab.getAttribute("aria-selected")).toBe("true");
		expect(screen.getByLabelText("remake.workbench.inspector · remake.shot.title")).toBeTruthy();
	});

});

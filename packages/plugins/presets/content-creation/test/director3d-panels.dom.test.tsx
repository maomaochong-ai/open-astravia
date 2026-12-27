// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Director3DWorkbench } from "../src/studio/Director3DWorkbench";

vi.mock("@astravia-org/plugin-sdk", () => ({
	useTranslation: () => ({ t: (key: string) => key, locale: "zh" }),
}));

describe("Director3DWorkbench upstream panels (ADR-0128)", () => {
	afterEach(cleanup);

	it("renders header groups, six-tab rail, inspector, prompt bar and viewport overlays", () => {
		const onApplyPrompt = vi.fn();
		const { container } = render(<Director3DWorkbench onApplyPrompt={onApplyPrompt} onClose={vi.fn()} />);

		expect(container.querySelector(".cc-d3d-header-left")).toBeTruthy();
		expect(container.querySelector(".cc-d3d-header-center")).toBeTruthy();
		expect(container.querySelector(".cc-d3d-header-right")).toBeTruthy();

		const root = container.querySelector(".cc-d3d-root") as HTMLElement;
		expect(root).toBeTruthy();
		const rail = container.querySelector(".cc-d3d-rail") as HTMLElement;
		expect(rail).toBeTruthy();
		// Rail is a full-width tab row directly under the header, not nested in the left drawer.
		expect(rail.parentElement).toBe(root);
		expect(container.querySelector(".cc-d3d-left-drawer .cc-d3d-rail")).toBeNull();
		const body = container.querySelector(".cc-d3d-body") as HTMLElement;
		expect(body.parentElement).toBe(root);
		expect(body.children[0]?.classList.contains("cc-d3d-left-drawer")).toBe(true);
		expect(body.children[1]?.classList.contains("cc-d3d-center")).toBe(true);
		expect(body.children[2]?.classList.contains("cc-d3d-inspector")).toBe(true);
		expect(body.querySelector(".cc-d3d-center .cc-d3d-bottom-dock")).toBeTruthy();
		const railButtons = container.querySelectorAll(".cc-d3d-rail-btn");
		expect(railButtons).toHaveLength(6);
		for (const button of railButtons) {
			expect(button.querySelector(".cc-d3d-rail-icon")).toBeTruthy();
			expect(button.querySelector(".cc-d3d-rail-label")).toBeTruthy();
		}
		expect(screen.getByTestId("d3d-rail-scene")).toBeTruthy();
		expect(screen.getByTestId("d3d-rail-snapshots")).toBeTruthy();

		expect(container.querySelector(".cc-d3d-search-box .cc-d3d-input-bare")).toBeTruthy();
		expect(container.querySelector(".cc-d3d-left-drawer .cc-d3d-tree-group")).toBeTruthy();
		expect(container.querySelector(".cc-d3d-left-drawer .cc-d3d-tree-group-title")).toBeTruthy();
		expect(container.querySelectorAll(".cc-d3d-left-drawer .cc-d3d-tree-row").length).toBeGreaterThan(0);
		expect(container.querySelectorAll(".cc-d3d-left-drawer .cc-d3d-tree-label").length).toBeGreaterThan(0);
		expect(container.querySelector(".cc-d3d-inspector")).toBeTruthy();
		expect(container.querySelector(".cc-d3d-inspector-head")).toBeTruthy();

		expect(container.querySelector(".cc-d3d-bottom-dock")).toBeTruthy();
		expect(container.querySelector(".cc-d3d-prompt-bar")).toBeTruthy();
		expect(container.querySelector(".cc-d3d-prompt-icon")).toBeTruthy();
		const promptInput = screen.getByTestId("d3d-prompt-input") as HTMLTextAreaElement;
		expect(promptInput.className).toContain("cc-d3d-prompt-input");

		expect(container.querySelector(".cc-d3d-viewfinder-layer")).toBeTruthy();
		expect(container.querySelector(".cc-d3d-viewfinder-hud")).toBeTruthy();
		expect(container.querySelector(".cc-d3d-viewfinder-hint")).toBeTruthy();
		expect(container.querySelector(".cc-d3d-cinema-gate")).toBeTruthy();
		expect(container.querySelector(".cc-d3d-rec-dot")).toBeTruthy();
		expect(container.querySelector(".cc-d3d-hud-sep")).toBeTruthy();
		expect(container.querySelector(".cc-d3d-axis-gizmo .cc-d3d-axis-row")).toBeTruthy();
		expect(container.querySelectorAll(".cc-d3d-axis-btn")).toHaveLength(3);
		expect(container.querySelector(".cc-d3d-axis-x")).toBeTruthy();
		expect(container.querySelector(".cc-d3d-axis-y")).toBeTruthy();
		expect(container.querySelector(".cc-d3d-axis-z")).toBeTruthy();
	});

	it("toggles thirds grid and switches rail tabs while keeping inspector fields", () => {
		const { container } = render(<Director3DWorkbench onApplyPrompt={vi.fn()} onClose={vi.fn()} />);
		expect(container.querySelector(".cc-d3d-thirds-grid")).toBeNull();
		fireEvent.click(screen.getByRole("button", { name: "studio.d3d.thirdsShort" }));
		expect(container.querySelector(".cc-d3d-thirds-grid")).toBeTruthy();
		expect(container.querySelector(".cc-d3d-thirds-v1")).toBeTruthy();
		expect(container.querySelector(".cc-d3d-thirds-v2")).toBeTruthy();
		expect(container.querySelector(".cc-d3d-thirds-h1")).toBeTruthy();
		expect(container.querySelector(".cc-d3d-thirds-h2")).toBeTruthy();

		fireEvent.click(screen.getByTestId("d3d-rail-actors"));
		expect(screen.getByTestId("d3d-rail-actors").getAttribute("aria-pressed")).toBe("true");
		expect(screen.getByTestId("d3d-rail-scene").getAttribute("aria-pressed")).toBe("false");
		const actorRow = container.querySelector(".cc-d3d-left-drawer .cc-d3d-tree-row");
		expect(actorRow).toBeTruthy();
		expect(actorRow?.querySelector(".cc-d3d-tree-label")).toBeTruthy();
		fireEvent.click(container.querySelector(".cc-d3d-left-drawer .cc-d3d-tree-select")!);
		expect(container.querySelector(".cc-d3d-inspector .cc-d3d-slider-field .cc-d3d-slider-head")).toBeTruthy();
		expect(container.querySelector(".cc-d3d-inspector .cc-d3d-mono")).toBeTruthy();
		expect(container.querySelector(".cc-d3d-inspector .cc-d3d-swatches")).toBeTruthy();
		expect(container.querySelectorAll(".cc-d3d-inspector .cc-d3d-swatch-btn").length).toBeGreaterThan(0);

		fireEvent.click(screen.getByTestId("d3d-rail-light"));
		expect(container.querySelectorAll(".cc-d3d-left-drawer .cc-d3d-slider-field").length).toBe(2);
		expect(container.querySelectorAll(".cc-d3d-left-drawer .cc-d3d-slider-head").length).toBe(2);
		expect(container.querySelector(".cc-d3d-left-drawer .cc-d3d-mono")).toBeTruthy();

		fireEvent.click(screen.getByTestId("d3d-rail-snapshots"));
		expect(container.querySelector(".cc-d3d-snap-grid")).toBeTruthy();
		expect(container.querySelector(".cc-d3d-left-drawer .cc-d3d-muted-note")).toBeTruthy();
		fireEvent.click(screen.getByRole("button", { name: "studio.d3d.capture" }));
		expect(container.querySelector(".cc-d3d-snap-card")).toBeTruthy();
		expect(container.querySelector(".cc-d3d-snap-card .cc-d3d-snap-thumb-btn")).toBeTruthy();
		expect(container.querySelector(".cc-d3d-snap-card .cc-d3d-snap-meta")).toBeTruthy();
		expect(container.querySelector(".cc-d3d-snap-card .cc-d3d-snap-label")).toBeTruthy();

		fireEvent.click(screen.getByTestId("d3d-rail-cameras"));
		expect(container.querySelector(".cc-d3d-left-drawer .cc-d3d-field")).toBeTruthy();
		expect(container.querySelector(".cc-d3d-left-drawer .cc-d3d-ab-row")).toBeTruthy();
		const cameraSelect = screen.getByLabelText("studio.d3d.activeCamera") as HTMLSelectElement;
		const options = Array.from(cameraSelect.options);
		const targetOption = options.find((option) => option.value !== cameraSelect.value) ?? options[0]!;
		fireEvent.change(cameraSelect, { target: { value: targetOption.value } });
		expect(container.querySelector(".cc-d3d-inspector .cc-d3d-xyz-grid")).toBeTruthy();
		expect(container.querySelectorAll(".cc-d3d-inspector .cc-d3d-xyz-tag")).toHaveLength(2);
		expect(container.querySelector(".cc-d3d-inspector .cc-d3d-slider-field .cc-d3d-slider-head")).toBeTruthy();
	});

	it("keeps sync/model-code/apply callbacks and typed prompt value", async () => {
		const onApplyPrompt = vi.fn();
		const { container } = render(<Director3DWorkbench onApplyPrompt={onApplyPrompt} onClose={vi.fn()} />);
		expect(screen.getByRole("button", { name: "studio.d3d.syncCameras" })).toBeTruthy();
		expect(screen.getByRole("button", { name: "studio.d3d.recordMove" })).toBeTruthy();
		expect(screen.getByRole("button", { name: "studio.d3d.capture" })).toBeTruthy();

		const promptInput = screen.getByTestId("d3d-prompt-input") as HTMLTextAreaElement;
		fireEvent.change(promptInput, { target: { value: "Custom director prompt" } });
		fireEvent.click(screen.getByRole("button", { name: "studio.d3d.apply" }));
		expect(onApplyPrompt).toHaveBeenCalledOnce();
		expect(onApplyPrompt.mock.calls[0]?.[1]).toBe("Custom director prompt");

		fireEvent.click(screen.getByTestId("d3d-open-model-code"));
		await waitFor(() => expect(screen.getByTestId("d3d-model-dialog")).toBeTruthy());
		const dialog = screen.getByTestId("d3d-model-dialog");
		expect(dialog.className).toContain("cc-d3d-model-dialog");
		expect(dialog.querySelector(".cc-d3d-model-dialog-panel")).toBeTruthy();
		expect(dialog.querySelector(".cc-d3d-model-dialog-textarea")).toBeTruthy();
		expect(dialog.querySelector(".cc-d3d-model-dialog-actions")).toBeTruthy();
		expect(dialog.querySelector('[class*="rounded-2xl"]')).toBeNull();
		expect(dialog.querySelector(".rounded-xl.border")).toBeNull();
		expect(dialog.querySelector(".rounded-lg.border")).toBeNull();

		await waitFor(() => expect(container.querySelector(".cc-d3d-webgl-error")).toBeTruthy());
	});

	it("builds a real GLB model from modeling code, adds it to the stage and persists it", async () => {
		const onApplyPrompt = vi.fn();
		render(<Director3DWorkbench onApplyPrompt={onApplyPrompt} onClose={vi.fn()} />);
		fireEvent.click(screen.getByTestId("d3d-open-model-code"));
		const textarea = (await screen.findByTestId("d3d-model-textarea")) as HTMLTextAreaElement;
		// Opening the studio starts with real modeling code, not a stage snapshot.
		expect(textarea.value).toContain("parts");
		fireEvent.change(textarea, {
			target: {
				value: `export default {
					name: "test-lamp",
					parts: [
						{ type: "box", size: [1, 0.2, 1], at: [0, 0.1, 0] },
						{ type: "cylinder", radius: 0.1, height: 2, at: [0, 1.2, 0], segs: 16 },
						{ type: "sphere", radius: 0.3, at: [0, 2.4, 0], emissive: "#fbbf24" },
					],
				};`,
			},
		});
		fireEvent.click(screen.getByTestId("d3d-model-build"));
		const result = await screen.findByTestId("d3d-model-result");
		expect(result.textContent).toContain("studio.d3d.scultaBuilt");

		fireEvent.click(screen.getByTestId("d3d-model-apply"));
		await waitFor(() => expect(screen.queryByTestId("d3d-model-dialog")).toBeNull());
		const prompt = screen.getByTestId("d3d-prompt-input") as HTMLTextAreaElement;
		expect(prompt.value).toContain("test-lamp");

		fireEvent.click(screen.getByRole("button", { name: "studio.d3d.apply" }));
		const stageData = onApplyPrompt.mock.calls[0]?.[3] as {
			props: Array<{ kind: string; name: string }>;
			modelAssets?: Record<string, { format: string; dataBase64: string }>;
		};
		expect(stageData.props.some((prop) => prop.kind === "model" && prop.name === "test-lamp")).toBe(true);
		const stored = Object.values(stageData.modelAssets ?? {})[0];
		expect(stored?.format).toBe("glb");
		expect(stored?.dataBase64.length).toBeGreaterThan(20);

		// Reopening the stage from its persisted node data keeps the generated model prop.
		cleanup();
		render(<Director3DWorkbench onApplyPrompt={vi.fn()} onClose={vi.fn()} initialStageData={stageData} />);
		expect((screen.getByTestId("d3d-prompt-input") as HTMLTextAreaElement).value).toContain("test-lamp");
	});

	it("applies the exported stage snapshot code and closes the modeling dialog", async () => {
		render(<Director3DWorkbench onApplyPrompt={vi.fn()} onClose={vi.fn()} />);
		fireEvent.click(screen.getByTestId("d3d-open-model-code"));
		const textarea = (await screen.findByTestId("d3d-model-textarea")) as HTMLTextAreaElement;
		fireEvent.change(textarea, {
			target: {
				value: JSON.stringify({
					actors: [
						{
							id: "actor-x",
							name: "测试角色",
							x: 30,
							y: 30,
							yaw: 12,
							scale: 1,
							color: "#fff",
							pose: "standing",
							visible: true,
						},
					],
					props: [{ id: "prop-x", name: "测试道具", kind: "box", x: 20, y: 20, scale: 1, color: "#fff", visible: true }],
					cameras: [{ id: "cam-x", label: "Cam X", x: 50, y: 80, height: 1.5, yaw: 0, focal: 50, aspect: "16:9" }],
					lighting: { mood: "night", keyLightAngle: 10, ambientIntensity: 0.5 },
				}),
			},
		});
		fireEvent.click(screen.getByRole("button", { name: "studio.d3d.scultaApply" }));
		await waitFor(() => expect(screen.queryByTestId("d3d-model-dialog")).toBeNull());
		const prompt = screen.getByTestId("d3d-prompt-input") as HTMLTextAreaElement;
		expect(prompt.value).toContain("测试角色");
		expect(prompt.value).toContain("测试道具");
		expect(prompt.value).toContain("Cam X");
		expect(prompt.value).toContain("studio.d3d.mood.night");
	});
});

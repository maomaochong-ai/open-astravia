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

		expect(container.querySelector(".otv-d3d-header-left")).toBeTruthy();
		expect(container.querySelector(".otv-d3d-header-center")).toBeTruthy();
		expect(container.querySelector(".otv-d3d-header-right")).toBeTruthy();

		const root = container.querySelector(".otv-d3d-root") as HTMLElement;
		expect(root).toBeTruthy();
		const rail = container.querySelector(".otv-d3d-rail") as HTMLElement;
		expect(rail).toBeTruthy();
		// Rail is a full-width tab row directly under the header, not nested in the left drawer.
		expect(rail.parentElement).toBe(root);
		expect(container.querySelector(".otv-d3d-left-drawer .otv-d3d-rail")).toBeNull();
		const body = container.querySelector(".otv-d3d-body") as HTMLElement;
		expect(body.parentElement).toBe(root);
		expect(body.children[0]?.classList.contains("otv-d3d-left-drawer")).toBe(true);
		expect(body.children[1]?.classList.contains("otv-d3d-center")).toBe(true);
		expect(body.children[2]?.classList.contains("otv-d3d-inspector")).toBe(true);
		expect(body.querySelector(".otv-d3d-center .otv-d3d-bottom-dock")).toBeTruthy();
		const railButtons = container.querySelectorAll(".otv-d3d-rail-btn");
		expect(railButtons).toHaveLength(6);
		for (const button of railButtons) {
			expect(button.querySelector(".otv-d3d-rail-icon")).toBeTruthy();
			expect(button.querySelector(".otv-d3d-rail-label")).toBeTruthy();
		}
		expect(screen.getByTestId("d3d-rail-scene")).toBeTruthy();
		expect(screen.getByTestId("d3d-rail-snapshots")).toBeTruthy();

		expect(container.querySelector(".otv-d3d-search-box .otv-d3d-input-bare")).toBeTruthy();
		expect(container.querySelector(".otv-d3d-left-drawer .otv-d3d-tree-group")).toBeTruthy();
		expect(container.querySelector(".otv-d3d-left-drawer .otv-d3d-tree-group-title")).toBeTruthy();
		expect(container.querySelectorAll(".otv-d3d-left-drawer .otv-d3d-tree-row").length).toBeGreaterThan(0);
		expect(container.querySelectorAll(".otv-d3d-left-drawer .otv-d3d-tree-label").length).toBeGreaterThan(0);
		expect(container.querySelector(".otv-d3d-inspector")).toBeTruthy();
		expect(container.querySelector(".otv-d3d-inspector-head")).toBeTruthy();

		expect(container.querySelector(".otv-d3d-bottom-dock")).toBeTruthy();
		expect(container.querySelector(".otv-d3d-prompt-bar")).toBeTruthy();
		expect(container.querySelector(".otv-d3d-prompt-icon")).toBeTruthy();
		const promptInput = screen.getByTestId("d3d-prompt-input") as HTMLTextAreaElement;
		expect(promptInput.className).toContain("otv-d3d-prompt-input");

		expect(container.querySelector(".otv-d3d-viewfinder-layer")).toBeTruthy();
		expect(container.querySelector(".otv-d3d-viewfinder-hud")).toBeTruthy();
		expect(container.querySelector(".otv-d3d-viewfinder-hint")).toBeTruthy();
		expect(container.querySelector(".otv-d3d-cinema-gate")).toBeTruthy();
		expect(container.querySelector(".otv-d3d-rec-dot")).toBeTruthy();
		expect(container.querySelector(".otv-d3d-hud-sep")).toBeTruthy();
		expect(container.querySelector(".otv-d3d-axis-gizmo .otv-d3d-axis-row")).toBeTruthy();
		expect(container.querySelectorAll(".otv-d3d-axis-btn")).toHaveLength(3);
		expect(container.querySelector(".otv-d3d-axis-x")).toBeTruthy();
		expect(container.querySelector(".otv-d3d-axis-y")).toBeTruthy();
		expect(container.querySelector(".otv-d3d-axis-z")).toBeTruthy();
	});

	it("toggles thirds grid and switches rail tabs while keeping inspector fields", () => {
		const { container } = render(<Director3DWorkbench onApplyPrompt={vi.fn()} onClose={vi.fn()} />);
		expect(container.querySelector(".otv-d3d-thirds-grid")).toBeNull();
		fireEvent.click(screen.getByRole("button", { name: "studio.d3d.thirdsShort" }));
		expect(container.querySelector(".otv-d3d-thirds-grid")).toBeTruthy();
		expect(container.querySelector(".otv-d3d-thirds-v1")).toBeTruthy();
		expect(container.querySelector(".otv-d3d-thirds-v2")).toBeTruthy();
		expect(container.querySelector(".otv-d3d-thirds-h1")).toBeTruthy();
		expect(container.querySelector(".otv-d3d-thirds-h2")).toBeTruthy();

		fireEvent.click(screen.getByTestId("d3d-rail-actors"));
		expect(screen.getByTestId("d3d-rail-actors").getAttribute("aria-pressed")).toBe("true");
		expect(screen.getByTestId("d3d-rail-scene").getAttribute("aria-pressed")).toBe("false");
		const actorRow = container.querySelector(".otv-d3d-left-drawer .otv-d3d-tree-row");
		expect(actorRow).toBeTruthy();
		expect(actorRow?.querySelector(".otv-d3d-tree-label")).toBeTruthy();
		fireEvent.click(container.querySelector(".otv-d3d-left-drawer .otv-d3d-tree-select")!);
		expect(container.querySelector(".otv-d3d-inspector .otv-d3d-slider-field .otv-d3d-slider-head")).toBeTruthy();
		expect(container.querySelector(".otv-d3d-inspector .otv-d3d-mono")).toBeTruthy();
		expect(container.querySelector(".otv-d3d-inspector .otv-d3d-swatches")).toBeTruthy();
		expect(container.querySelectorAll(".otv-d3d-inspector .otv-d3d-swatch-btn").length).toBeGreaterThan(0);

		fireEvent.click(screen.getByTestId("d3d-rail-light"));
		expect(container.querySelectorAll(".otv-d3d-left-drawer .otv-d3d-slider-field").length).toBe(2);
		expect(container.querySelectorAll(".otv-d3d-left-drawer .otv-d3d-slider-head").length).toBe(2);
		expect(container.querySelector(".otv-d3d-left-drawer .otv-d3d-mono")).toBeTruthy();

		fireEvent.click(screen.getByTestId("d3d-rail-snapshots"));
		expect(container.querySelector(".otv-d3d-snap-grid")).toBeTruthy();
		expect(container.querySelector(".otv-d3d-left-drawer .otv-d3d-muted-note")).toBeTruthy();
		fireEvent.click(screen.getByRole("button", { name: "studio.d3d.capture" }));
		expect(container.querySelector(".otv-d3d-snap-card")).toBeTruthy();
		expect(container.querySelector(".otv-d3d-snap-card .otv-d3d-snap-thumb-btn")).toBeTruthy();
		expect(container.querySelector(".otv-d3d-snap-card .otv-d3d-snap-meta")).toBeTruthy();
		expect(container.querySelector(".otv-d3d-snap-card .otv-d3d-snap-label")).toBeTruthy();

		fireEvent.click(screen.getByTestId("d3d-rail-cameras"));
		expect(container.querySelector(".otv-d3d-left-drawer .otv-d3d-field")).toBeTruthy();
		expect(container.querySelector(".otv-d3d-left-drawer .otv-d3d-ab-row")).toBeTruthy();
		const cameraSelect = screen.getByLabelText("studio.d3d.activeCamera") as HTMLSelectElement;
		const options = Array.from(cameraSelect.options);
		const targetOption = options.find((option) => option.value !== cameraSelect.value) ?? options[0]!;
		fireEvent.change(cameraSelect, { target: { value: targetOption.value } });
		expect(container.querySelector(".otv-d3d-inspector .otv-d3d-xyz-grid")).toBeTruthy();
		expect(container.querySelectorAll(".otv-d3d-inspector .otv-d3d-xyz-tag")).toHaveLength(2);
		expect(container.querySelector(".otv-d3d-inspector .otv-d3d-slider-field .otv-d3d-slider-head")).toBeTruthy();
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
		expect(dialog.className).toContain("otv-d3d-model-dialog");
		expect(dialog.querySelector(".otv-d3d-model-dialog-panel")).toBeTruthy();
		expect(dialog.querySelector(".otv-d3d-model-dialog-textarea")).toBeTruthy();
		expect(dialog.querySelector(".otv-d3d-model-dialog-actions")).toBeTruthy();
		expect(dialog.querySelector('[class*="rounded-2xl"]')).toBeNull();
		expect(dialog.querySelector(".rounded-xl.border")).toBeNull();
		expect(dialog.querySelector(".rounded-lg.border")).toBeNull();

		await waitFor(() => expect(container.querySelector(".otv-d3d-webgl-error")).toBeTruthy());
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

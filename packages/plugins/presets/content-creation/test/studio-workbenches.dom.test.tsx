// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ContentNodeEditor } from "../src/node/ContentNodeEditor";
import { getContentNodeDefinition } from "../src/node/definitions";
import { CanvasCreateMenu } from "../src/canvas/NodeLibrary";
import { Director3DWorkbench } from "../src/studio/Director3DWorkbench";

vi.mock("@astravia-org/plugin-sdk", () => ({
	useTranslation: () => ({ t: (key: string) => key }),
	ModelPicker: ({ value, onChange, ariaLabel }: { value: string | null; onChange: (key: string | null) => void; ariaLabel?: string }) => (
		<button type="button" data-testid="director-model-picker" aria-label={ariaLabel} onClick={() => onChange("provider/model-b")}>
			{value ?? "none"}
		</button>
	),
}));

vi.mock("../src/node/PromptRichTextInput", () => ({
	PromptRichTextInput: () => <div data-testid="prompt-rich-text" />,
}));

vi.mock("../src/prompt-optimization/usePromptOptimization", () => ({
	usePromptOptimization: () => ({
		selectedModelKey: null,
		setSelectedModelKey: vi.fn(),
		optimizePrompt: vi.fn(),
		reportError: vi.fn(),
	}),
}));

describe("node workbenches", () => {
	afterEach(cleanup);

	it("applies a 3D scene prompt built from preset and camera", () => {
		const onApplyPrompt = vi.fn();
		const onClose = vi.fn();
		render(<Director3DWorkbench onApplyPrompt={onApplyPrompt} onClose={onClose} />);

		fireEvent.click(screen.getByRole("button", { name: "studio.d3d.preset.pavilion" }));
		fireEvent.click(screen.getByRole("button", { name: "studio.d3d.apply" }));
		expect(onApplyPrompt).toHaveBeenCalledWith(
			"studio.d3d.nodeName",
			expect.stringContaining("studio.d3d.promptSuffix"),
			undefined,
			expect.objectContaining({ presetId: "ancient-pavilion" }),
			undefined,
		);
		expect(onClose).toHaveBeenCalled();
	});

	it("shows editor, 3D studio and AI director entries in the canvas create menu", () => {
		const onSelect = vi.fn();
		render(<CanvasCreateMenu left={10} top={20} onSelect={onSelect} />);
		fireEvent.click(screen.getByRole("button", { name: /connectionMenu\.item\.editor/ }));
		expect(onSelect).toHaveBeenCalledWith("editor", "studio.editor.nodeName");
		fireEvent.click(screen.getByRole("button", { name: /connectionMenu\.item\.studio3d/ }));
		expect(onSelect).toHaveBeenCalledWith("stage3d", "studio.d3d.nodeName");
		fireEvent.click(screen.getByRole("button", { name: /connectionMenu\.item\.director/ }));
		expect(onSelect).toHaveBeenCalledWith("director", "connectionMenu.item.directorNode");
	});

	it("keeps director actions in the card and shows only model/ratio settings in the dock", async () => {
		const onUpdate = vi.fn().mockResolvedValue(undefined);
		const definition = getContentNodeDefinition("director");
		render(
			<ContentNodeEditor
				kind="director"
				name="director"
				status="idle"
				data={{ prompt: "雨夜惊喜", modelKey: "provider/model-a" }}
				properties={definition.properties}
				models={[]}
				assets={[]}
				connectedAssets={[]}
				connectedPrompts={[]}
				mentionAssets={[]}
				keyframeReferences={[]}
				referenceAssets={[]}
				focusPromptRequest={0}
				onUpdate={onUpdate}
				onRename={vi.fn().mockResolvedValue(undefined)}
				onRunNode={vi.fn().mockResolvedValue(undefined)}
				onImportAssets={vi.fn().mockResolvedValue(undefined)}
				onImportReferences={vi.fn().mockResolvedValue(undefined)}
				onSetKeyframeSource={vi.fn().mockResolvedValue(undefined)}
				onClearKeyframeSource={vi.fn().mockResolvedValue(undefined)}
			/>,
		);
		expect(screen.queryByRole("button", { name: "director.breakdown" })).toBeNull();
		expect(screen.queryByRole("button", { name: "director.extractCharacters" })).toBeNull();
		expect(screen.queryByRole("checkbox")).toBeNull();
		expect(screen.queryByLabelText("nodeEditor.quality")).toBeNull();
		const picker = screen.getByTestId("director-model-picker");
		expect(picker.textContent).toBe("provider/model-a");
		fireEvent.click(picker);
		await vi.waitFor(() =>
			expect(onUpdate).toHaveBeenCalledWith(expect.objectContaining({ modelKey: "provider/model-b" })),
		);
		fireEvent.change(screen.getByLabelText("nodeEditor.aspectRatio"), { target: { value: "16:9" } });
		await vi.waitFor(() =>
			expect(onUpdate).toHaveBeenLastCalledWith(expect.objectContaining({ aspectRatio: "16:9" })),
		);
	});
	it("runs the director from the dock footer with the selected model, ratio and auto-build state", async () => {
		const onDirectorAction = vi.fn().mockResolvedValue(undefined);
		const definition = getContentNodeDefinition("director");
		render(
			<ContentNodeEditor
				kind="director"
				name="director"
				status="idle"
				data={{
					prompt: "雨夜重逢",
					aspectRatio: "16:9",
					modelKey: "provider/model-a",
					autoCreateWorkflow: false,
				}}
				properties={definition.properties}
				models={[]}
				assets={[]}
				connectedAssets={[]}
				connectedPrompts={[]}
				mentionAssets={[]}
				keyframeReferences={[]}
				referenceAssets={[]}
				focusPromptRequest={0}
				onUpdate={vi.fn().mockResolvedValue(undefined)}
				onRename={vi.fn().mockResolvedValue(undefined)}
				onRunNode={vi.fn().mockResolvedValue(undefined)}
				onImportAssets={vi.fn().mockResolvedValue(undefined)}
				onImportReferences={vi.fn().mockResolvedValue(undefined)}
				onSetKeyframeSource={vi.fn().mockResolvedValue(undefined)}
				onClearKeyframeSource={vi.fn().mockResolvedValue(undefined)}
				onDirectorAction={onDirectorAction}
			/>,
		);
		expect(screen.getByTestId("director-prompt-count").textContent).toBe("4");
		fireEvent.click(screen.getByTestId("dock-director-run-btn"));
		await vi.waitFor(() =>
			expect(onDirectorAction).toHaveBeenCalledWith(
				"breakdown",
				"雨夜重逢",
				expect.objectContaining({
					autoBuild: false,
					aspectRatio: "16:9",
					modelKey: "provider/model-a",
				}),
			),
		);
	});

	it("opens the editor workbench from an output node action", () => {
		const onOpenNodeWorkbench = vi.fn();
		const definition = getContentNodeDefinition("output");
		render(
			<ContentNodeEditor
				kind="output"
				name="剪辑器"
				status="idle"
				data={{ assetIds: [] }}
				properties={definition.properties}
				models={[]}
				assets={[]}
				connectedAssets={[]}
				connectedPrompts={[]}
				mentionAssets={[]}
				keyframeReferences={[]}
				referenceAssets={[]}
				focusPromptRequest={0}
				onUpdate={vi.fn().mockResolvedValue(undefined)}
				onRename={vi.fn().mockResolvedValue(undefined)}
				onRunNode={vi.fn().mockResolvedValue(undefined)}
				onImportAssets={vi.fn().mockResolvedValue(undefined)}
				onImportReferences={vi.fn().mockResolvedValue(undefined)}
				onSetKeyframeSource={vi.fn().mockResolvedValue(undefined)}
				onClearKeyframeSource={vi.fn().mockResolvedValue(undefined)}
				onOpenNodeWorkbench={onOpenNodeWorkbench}
			/>,
		);
		fireEvent.click(screen.getByRole("button", { name: "node.action.openEditor" }));
		expect(onOpenNodeWorkbench).toHaveBeenCalledWith("editor");
	});

	it("uses upstream header and segmented-control classes in the 3D workbench", () => {
		const { container } = render(<Director3DWorkbench onApplyPrompt={vi.fn()} onClose={vi.fn()} />);
		expect(container.querySelector(".otv-d3d-header")).toBeTruthy();
		expect(container.querySelectorAll(".otv-d3d-segmented .otv-d3d-seg-btn").length).toBe(2);
	});

	it("uses upstream director3d inner panel classes instead of rounded border cards", () => {
		const { container } = render(<Director3DWorkbench onApplyPrompt={vi.fn()} onClose={vi.fn()} />);
		expect(container.querySelector(".otv-d3d-left-drawer")).toBeTruthy();
		expect(container.querySelector(".otv-d3d-inspector")).toBeTruthy();
		expect(container.querySelectorAll(".otv-d3d-panel-scroll").length).toBeGreaterThanOrEqual(2);
		expect(container.querySelectorAll(".otv-d3d-section-label").length).toBeGreaterThan(0);
		expect(container.querySelectorAll("label.otv-d3d-field").length).toBeGreaterThan(0);
		expect(container.querySelectorAll("label.otv-d3d-input").length).toBe(0);
		expect(container.innerHTML).not.toContain("rounded-2xl border border-border/70");
	});
});

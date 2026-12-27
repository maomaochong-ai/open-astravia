// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createContext, type ComponentProps, type ReactNode, useContext } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ContentGeneratorComposer } from "./ContentGeneratorComposer";
import { ContentPromptEditor } from "./ContentPromptEditor";

vi.mock("@astravia-org/plugin-sdk", () => ({
	useTranslation: () => ({
		t: (key: string) => key,
	}),
	ModelPicker: () => <div data-testid="model-picker" />,
}));

interface MockButtonProps extends ComponentProps<"button"> {
	size?: string;
	variant?: string;
}

vi.mock("@astravia-org/ui", () => ({
	Button: ({ children, size: _size, variant: _variant, ...props }: MockButtonProps) => (
		<button {...props}>{children}</button>
	),
	Popover: ({ children, open }: { children: ReactNode; open: boolean }) => (
		<PopoverOpenContext.Provider value={open}>{children}</PopoverOpenContext.Provider>
	),
	PopoverAnchor: ({ children }: { children: ReactNode }) => children,
	PopoverTrigger: ({ children }: { children: ReactNode }) => children,
	PopoverContent: ({ children }: { children: ReactNode }) =>
		useContext(PopoverOpenContext) ? <div data-testid="popover-content">{children}</div> : null,
}));

const PopoverOpenContext = createContext(false);

vi.mock("./ContentGenerationControls", () => ({
	ContentGenerationControls: ({
		canGenerate,
		onSubmit,
	}: {
		canGenerate?: boolean;
		onSubmit?: () => void;
	}) => (
		<button type="button" disabled={!canGenerate} onClick={onSubmit}>
			generate
		</button>
	),
}));

vi.mock("./ContentReferenceInput", () => ({
	ContentReferenceInput: () => null,
}));

vi.mock("../prompt-optimization/PromptOptimizationControl", () => ({
	PromptOptimizationControl: () => null,
}));

vi.mock("../prompt-optimization/usePromptOptimization", () => ({
	usePromptOptimization: () => ({
		selectedModelKey: "",
		setSelectedModelKey: () => undefined,
	}),
}));

describe("node editor interaction boundary", () => {
	afterEach(cleanup);

	it("keeps prompt editor pointer events away from the React Flow pane", () => {
		const onPanePointerDown = vi.fn();
		render(
			<div onPointerDown={onPanePointerDown}>
				<ContentPromptEditor
					data={{ prompt: "" }}
					focusPromptRequest={0}
					mentionAssets={[]}
					onImportReferences={vi.fn()}
					onUpdate={vi.fn().mockResolvedValue(undefined)}
					referenceAssets={[]}
				/>
			</div>,
		);

		const editor = screen.getByRole("textbox");
		const panel = editor.closest<HTMLElement>("[data-node-editor-panel]");
		expect(panel?.classList.contains("select-none")).toBe(true);
		expect(panel?.classList.contains("nopan")).toBe(false);
		expect(editor.classList.contains("select-text")).toBe(true);
		expect(editor.classList.contains("nopan")).toBe(true);
		expect(editor.classList.contains("max-h-72")).toBe(true);
		expect(editor.classList.contains("overflow-y-auto")).toBe(true);

		fireEvent.pointerDown(editor);
		expect(onPanePointerDown).not.toHaveBeenCalled();

		const panelHint = screen.getByText("nodeEditor.prompt.mention.inlineHint");
		fireEvent.pointerDown(panelHint);
		expect(onPanePointerDown).toHaveBeenCalledOnce();
	});

	it("opens media suggestions after typing @ and renders image previews", () => {
		render(
			<ContentPromptEditor
				data={{ prompt: "" }}
				focusPromptRequest={0}
				mentionAssets={[
					{
						origin: "project",
						asset: {
							id: "mood",
							blobId: "mood",
							kind: "image",
							name: "Mood board",
							mimeType: "image/png",
							previewUrl: "astravia-media://mood",
							createdAt: "2026-01-01T00:00:00.000Z",
						},
					},
				]}
				onImportReferences={vi.fn()}
				onUpdate={vi.fn().mockResolvedValue(undefined)}
				referenceAssets={[]}
			/>,
		);

		const editor = screen.getByRole("textbox");
		editor.textContent = "@";
		const range = document.createRange();
		range.selectNodeContents(editor);
		range.collapse(false);
		window.getSelection()?.removeAllRanges();
		window.getSelection()?.addRange(range);
		fireEvent.input(editor);

		expect(screen.getByTestId("popover-content")).toBeTruthy();
		const optionPreview = screen.getByRole("img", { name: "Mood board" });
		expect(optionPreview.getAttribute("src")).toBe("astravia-media://mood");
		fireEvent.click(screen.getByText("Mood board"));
		expect(editor.querySelector("img")?.getAttribute("src")).toBe("astravia-media://mood");
	});

	it("preserves an active prompt draft across stale parent refreshes", () => {
		const onUpdate = vi.fn().mockResolvedValue(undefined);
		const onImportReferences = vi.fn();
		const view = render(
			<ContentPromptEditor
				data={{ prompt: "" }}
				focusPromptRequest={0}
				mentionAssets={[]}
				onImportReferences={onImportReferences}
				onUpdate={onUpdate}
				referenceAssets={[]}
			/>,
		);

		const editor = screen.getByRole("textbox");
		editor.focus();
		expect(document.activeElement).toBe(editor);
		editor.textContent = "Local prompt draft";
		fireEvent.input(editor);

		view.rerender(
			<ContentPromptEditor
				data={{ prompt: "" }}
				focusPromptRequest={0}
				mentionAssets={[]}
				onImportReferences={onImportReferences}
				onUpdate={onUpdate}
				referenceAssets={[]}
			/>,
		);

		expect(editor.textContent).toBe("Local prompt draft");
		fireEvent.blur(editor);
		expect(onUpdate).toHaveBeenCalledWith(expect.objectContaining({ prompt: "Local prompt draft" }));
	});

	it("clears a stale prompt optimization when the dock prompt is edited", () => {
		const onUpdate = vi.fn().mockResolvedValue(undefined);
		render(
			<ContentPromptEditor
				data={{
					prompt: "rainy rooftop",
					promptOptimization: { text: "optimized wording", modelKey: "m", createdAt: "2026-01-01T00:00:00.000Z" },
				}}
				focusPromptRequest={0}
				mentionAssets={[]}
				onImportReferences={vi.fn()}
				onUpdate={onUpdate}
				referenceAssets={[]}
			/>,
		);

		const editor = screen.getByRole("textbox");
		editor.textContent = "sunny rooftop";
		fireEvent.input(editor);
		fireEvent.blur(editor);

		expect(onUpdate).toHaveBeenCalledWith(
			expect.objectContaining({ prompt: "sunny rooftop", promptOptimization: undefined }),
		);
	});

	it("keeps generator prompt pointer events away from the React Flow pane", () => {
		const onPanePointerDown = vi.fn();
		render(
			<div onPointerDown={onPanePointerDown}>
				<ContentGeneratorComposer
					connectedAssets={[]}
					connectedPrompts={[]}
					data={{ prompt: "" }}
					kind="image-generator"
					mentionAssets={[]}
					keyframeReferences={[]}
					models={[]}
					onImportReferences={vi.fn()}
					onSetKeyframeSource={vi.fn()}
					onClearKeyframeSource={vi.fn()}
					onRunNode={vi.fn().mockResolvedValue(undefined)}
					onUpdate={vi.fn().mockResolvedValue(undefined)}
					referenceAssets={[]}
					status="idle"
				/>
			</div>,
		);

		const editor = screen.getByRole("textbox");
		expect(editor.classList.contains("nopan")).toBe(true);
		expect(editor.classList.contains("max-h-52")).toBe(true);
		expect(editor.classList.contains("overflow-y-auto")).toBe(true);

		fireEvent.pointerDown(editor);
		expect(onPanePointerDown).not.toHaveBeenCalled();
	});

	it("offers prompts and compatible media from the same generator @ menu", () => {
		const onUpdate = vi.fn().mockResolvedValue(undefined);
		render(
			<ContentGeneratorComposer
				connectedAssets={[]}
				connectedPrompts={[
					{
						nodeId: "prompt-node",
						label: "Storyboard prompt",
						prompt: "A cinematic scene",
						references: [],
					},
				]}
				data={{ prompt: "Draft" }}
				kind="image-generator"
				mentionAssets={[
					{
						origin: "project",
						asset: {
							id: "mood",
							blobId: "mood",
							kind: "image",
							name: "Mood board",
							mimeType: "image/png",
							previewUrl: "astravia-media://mood",
							createdAt: "2026-01-01T00:00:00.000Z",
						},
					},
				]}
				keyframeReferences={[]}
				models={[
					{
						providerId: "test",
						modelId: "image-model",
						displayName: "Image model",
						outputKind: "image",
						aspectRatios: ["1:1"],
						modes: [
							{
								id: "text-to-image",
								inputs: [{ id: "images", accepts: ["image"], minItems: 0, maxItems: 1 }],
							},
						],
					},
				]}
				onImportReferences={vi.fn()}
				onSetKeyframeSource={vi.fn()}
				onClearKeyframeSource={vi.fn()}
				onRunNode={vi.fn().mockResolvedValue(undefined)}
				onUpdate={onUpdate}
				referenceAssets={[]}
				status="idle"
			/>,
		);

		const editor = screen.getByRole("textbox");
		editor.textContent = "@";
		const range = document.createRange();
		range.selectNodeContents(editor);
		range.collapse(false);
		window.getSelection()?.removeAllRanges();
		window.getSelection()?.addRange(range);
		fireEvent.input(editor);

		expect(screen.getByText("Storyboard prompt")).toBeTruthy();
		expect(screen.getByText("Mood board")).toBeTruthy();
		fireEvent.click(screen.getByText("Mood board"));
		expect(editor.querySelector("img")?.getAttribute("src")).toBe("astravia-media://mood");
		expect(onUpdate).toHaveBeenCalledWith(
			expect.objectContaining({
				inputs: expect.arrayContaining([
					expect.objectContaining({ assetId: "mood", slotId: "images" }),
				]),
				promptDocument: expect.objectContaining({
					segments: expect.arrayContaining([
						expect.objectContaining({ type: "asset-reference" }),
					]),
				}),
			}),
		);
	});

	it("lets a stale text-to-video node mention a connected image and submit with the compatible mode", async () => {
		const onUpdate = vi.fn().mockResolvedValue(undefined);
		const onRunNode = vi.fn().mockResolvedValue(undefined);
		const generatedAsset = {
			id: "generated-image",
			filePath: "output/generated.png",
			kind: "image" as const,
			name: "Generated image",
			mimeType: "image/png",
			previewUrl: "astravia-media://generated",
			createdAt: "2026-01-01T00:00:00.000Z",
		};
		render(
			<ContentGeneratorComposer
				connectedAssets={[{ sourceNodeId: "image-node", asset: generatedAsset, role: "firstFrame" }]}
				connectedPrompts={[]}
				data={{
					prompt: "生成跳舞",
					providerId: "host-media",
					modelId: "video-model",
					modeId: "text-to-video",
					duration: 5,
					resolution: "720p",
				}}
				kind="video-generator"
				mentionAssets={[
					{
						origin: "connected",
						sourceNodeId: "image-node",
						slotId: "firstFrame",
						asset: generatedAsset,
					},
				]}
				keyframeReferences={[]}
				models={[
					{
						providerId: "host-media",
						modelId: "video-model",
						displayName: "Video model",
						outputKind: "video",
						aspectRatios: ["16:9"],
						durations: [5],
						resolutions: ["720p"],
						defaultResolution: "720p",
						modes: [
							{ id: "text-to-video", inputs: [] },
							{
								id: "image-to-video",
								inputs: [{ id: "firstFrame", accepts: ["image"], minItems: 1, maxItems: 1 }],
							},
						],
					},
				]}
				onImportReferences={vi.fn()}
				onSetKeyframeSource={vi.fn()}
				onClearKeyframeSource={vi.fn()}
				onRunNode={onRunNode}
				onUpdate={onUpdate}
				referenceAssets={[]}
				status="idle"
			/>,
		);

		const editor = screen.getByRole("textbox");
		editor.textContent = "@";
		const range = document.createRange();
		range.selectNodeContents(editor);
		range.collapse(false);
		window.getSelection()?.removeAllRanges();
		window.getSelection()?.addRange(range);
		fireEvent.input(editor);

		expect(screen.getByText("Generated image")).toBeTruthy();
		fireEvent.click(screen.getByText("Generated image"));
		expect(onUpdate).toHaveBeenCalledWith(
			expect.objectContaining({
				inputs: expect.arrayContaining([
					expect.objectContaining({ assetId: "generated-image", slotId: "firstFrame" }),
				]),
			}),
		);

		onUpdate.mockClear();
		const generate = screen.getByRole("button", { name: "generate" });
		expect(generate.hasAttribute("disabled")).toBe(false);
		fireEvent.click(generate);
		expect(onUpdate).toHaveBeenCalledWith(
			expect.objectContaining({ modeId: "image-to-video", providerId: "host-media", modelId: "video-model" }),
		);
		await waitFor(() => expect(onRunNode).toHaveBeenCalledOnce());
	});

	it("resolves a template video node whose firstFrame arrives as both a keyframe and a connected edge", async () => {
		const onUpdate = vi.fn().mockResolvedValue(undefined);
		const onRunNode = vi.fn().mockResolvedValue(undefined);
		const generatedAsset = {
			id: "first-frame-image",
			filePath: "output/first.png",
			kind: "image" as const,
			name: "A组04·大特写",
			mimeType: "image/png",
			previewUrl: "astravia-media://first",
			createdAt: "2026-01-01T00:00:00.000Z",
		};
		render(
			<ContentGeneratorComposer
				connectedAssets={[{ sourceNodeId: "image-node", asset: generatedAsset, role: "firstFrame" }]}
				connectedPrompts={[]}
				data={{ prompt: "以首帧为准，斗笠下的眼抬起", aspectRatio: "16:9", duration: 5, resolution: "720p" }}
				kind="video-generator"
				mentionAssets={[
					{
						origin: "connected",
						sourceNodeId: "image-node",
						slotId: "firstFrame",
						asset: generatedAsset,
					},
				]}
				keyframeReferences={[
					{
						slotId: "firstFrame",
						asset: generatedAsset,
						sourceNodeId: "image-node",
						origin: "node-output",
					},
				]}
				models={[
					{
						providerId: "host-media",
						modelId: "host-media:video:volces:doubao-seedance-2-0-260128",
						displayName: "volces · doubao-seedance-2-0-260128",
						outputKind: "video",
						aspectRatios: ["16:9"],
						durations: [5],
						resolutions: ["720p"],
						defaultResolution: "720p",
						modes: [
							{ id: "text-to-video", inputs: [] },
							{
								id: "image-to-video",
								inputs: [{ id: "firstFrame", accepts: ["image"], minItems: 1, maxItems: 1 }],
							},
							{
								id: "reference-to-video",
								inputs: [{ id: "referenceImages", accepts: ["image"], minItems: 0, maxItems: 999 }],
								minTotalItems: 1,
							},
						],
					},
				]}
				onImportReferences={vi.fn()}
				onSetKeyframeSource={vi.fn()}
				onClearKeyframeSource={vi.fn()}
				onRunNode={onRunNode}
				onUpdate={onUpdate}
				referenceAssets={[]}
				status="idle"
			/>,
		);

		expect(screen.queryByText("nodeEditor.reference.incompatible")).toBeNull();
		const generate = screen.getByRole("button", { name: "generate" });
		expect(generate.hasAttribute("disabled")).toBe(false);
		fireEvent.click(generate);
		expect(onUpdate).toHaveBeenCalledWith(
			expect.objectContaining({
				providerId: "host-media",
				modelId: "host-media:video:volces:doubao-seedance-2-0-260128",
				modeId: "image-to-video",
			}),
		);
		await waitFor(() => expect(onRunNode).toHaveBeenCalledOnce());
	});

	it("appends director presets and opens the canvas reference menu from the dock", async () => {
		const onUpdate = vi.fn().mockResolvedValue(undefined);
		render(
			<ContentPromptEditor
				data={{ prompt: "" }}
				focusPromptRequest={0}
				mentionAssets={[]}
				onImportReferences={vi.fn()}
				onUpdate={onUpdate}
				referenceAssets={[]}
				director={{ aspectRatio: "9:16" }}
			/>,
		);
		fireEvent.click(screen.getByRole("button", { name: "director.preset.suspense" }));
		await waitFor(() =>
			expect(onUpdate).toHaveBeenCalledWith(
				expect.objectContaining({ prompt: expect.stringContaining("director.presetValue.suspense") }),
			),
		);
		fireEvent.click(screen.getByRole("button", { name: "nodeEditor.prompt.chip.canvasReference" }));
		expect(screen.getByTestId("popover-content")).toBeTruthy();
		expect(screen.getByText("nodeEditor.prompt.mention.empty")).toBeTruthy();
	});

	it("lists connected canvas nodes in the mention menu and inserts a prompt reference", async () => {
		const onUpdate = vi.fn().mockResolvedValue(undefined);
		render(
			<ContentPromptEditor
				data={{ prompt: "" }}
				focusPromptRequest={0}
				mentionAssets={[]}
				connectedPrompts={[
					{ nodeId: "script-1", label: "剧本节点", prompt: "雨夜天台对峙", references: [] },
				]}
				onImportReferences={vi.fn()}
				onUpdate={onUpdate}
				referenceAssets={[]}
				director={{ aspectRatio: "9:16" }}
			/>,
		);
		fireEvent.click(screen.getByRole("button", { name: "nodeEditor.prompt.chip.canvasReference" }));
		expect(screen.getByText("剧本节点")).toBeTruthy();
		fireEvent.click(screen.getByText("剧本节点"));
		await waitFor(() =>
			expect(onUpdate).toHaveBeenCalledWith(
				expect.objectContaining({
					promptDocument: expect.objectContaining({
						segments: expect.arrayContaining([
							expect.objectContaining({ type: "prompt-reference", sourceNodeId: "script-1" }),
						]),
					}),
				}),
			),
		);
	});

	it("opens the empty mention menu from the @ button when no assets exist", () => {
		render(
			<ContentPromptEditor
				data={{ prompt: "" }}
				focusPromptRequest={0}
				mentionAssets={[]}
				onImportReferences={vi.fn()}
				onUpdate={vi.fn().mockResolvedValue(undefined)}
				referenceAssets={[]}
				director={{ aspectRatio: "9:16" }}
			/>,
		);
		const atButton = screen.getByTitle("nodeEditor.prompt.mention.manual");
		expect(atButton.hasAttribute("disabled")).toBe(false);
		fireEvent.click(atButton);
		expect(screen.getByText("nodeEditor.prompt.mention.empty")).toBeTruthy();
	});
});

// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NodeParamDock } from "../src/canvas/NodeParamDock";
import type { ContentFlowNode, ContentFlowNodeData } from "../src/node/ContentNodeCard";

const editorProps = vi.hoisted(() => ({ current: null as Record<string, unknown> | null }));

vi.mock("@astravia-org/plugin-sdk", () => ({
	useTranslation: () => ({ t: (key: string) => key, locale: "zh" }),
}));

vi.mock("../src/node/ContentNodeEditor", () => ({
	ContentNodeEditor: (props: Record<string, unknown>) => {
		editorProps.current = props;
		return <div data-testid="dock-editor" data-kind={String(props.kind)} />;
	},
}));

vi.mock("../src/node/NodeKindIcon", () => ({
	NodeKindIcon: () => null,
}));

function createNodeData(overrides: Partial<ContentFlowNodeData> = {}): ContentFlowNodeData {
	return {
		kind: "image-generator",
		name: "Image generator",
		nodeData: { prompt: "" },
		assets: [],
		connectedAssets: [],
		connectedPrompts: [],
		mentionAssets: [],
		keyframeReferences: [],
		status: "idle",
		locked: false,
		models: [],
		referenceAssets: [],
		onDelete: vi.fn(),
		onDuplicate: vi.fn(),
		onToggleLock: vi.fn(),
		onRename: vi.fn().mockResolvedValue(undefined),
		onUpdate: vi.fn().mockResolvedValue(undefined),
		onResize: vi.fn(),
		onRunNode: vi.fn().mockResolvedValue(undefined),
		onRunImageEdit: vi.fn().mockResolvedValue(undefined),
		onImportAssets: vi.fn().mockResolvedValue(undefined),
		onImportReferences: vi.fn().mockResolvedValue(undefined),
		onSetKeyframeSource: vi.fn().mockResolvedValue(undefined),
		onClearKeyframeSource: vi.fn().mockResolvedValue(undefined),
		...overrides,
	};
}

function createNode(data: ContentFlowNodeData): ContentFlowNode {
	return { id: "n1", type: "contentNode", position: { x: 0, y: 0 }, data } as unknown as ContentFlowNode;
}

describe("NodeParamDock", () => {
	afterEach(() => {
		cleanup();
		editorProps.current = null;
	});

	it("renders the upstream dock shell with state data attributes and forwards editor props", () => {
		const data = createNodeData();
		const { container } = render(<NodeParamDock node={createNode(data)} />);

		const wrap = screen.getByTestId("node-param-dock");
		expect(wrap.className).toContain("otv-param-dock-wrap");
		expect(wrap.getAttribute("data-node-id")).toBe("n1");
		expect(wrap.getAttribute("data-placement")).toBe("bottom");
		expect(wrap.getAttribute("data-expanded")).toBe("false");
		const dock = container.querySelector(".otv-param-dock");
		expect(dock).toBeTruthy();
		expect(dock?.className).toContain("otv-param-dock-slim");
		expect(container.querySelectorAll(".otv-param-dock")).toHaveLength(1);
		expect(container.querySelector(".otv-param-dock-wrap [data-node-editor-panel]")).toBeNull();
		expect(container.querySelector(".otv-dock-body")).toBeTruthy();
		expect(container.querySelector(".otv-dock-header")).toBeNull();
		expect(screen.getByTestId("dock-editor").getAttribute("data-kind")).toBe("image-generator");
		expect(editorProps.current?.kind).toBe("image-generator");
		expect(editorProps.current?.onUpdate).toBe(data.onUpdate);
		expect(editorProps.current?.onRunNode).toBe(data.onRunNode);
		expect(editorProps.current?.focusPromptRequest).toBe(0);
	});

	it("supports prompt and asset nodes", () => {
		const { rerender } = render(<NodeParamDock node={createNode(createNodeData({ kind: "prompt", name: "Prompt" }))} />);
		expect(screen.getByTestId("dock-editor").getAttribute("data-kind")).toBe("prompt");

		rerender(<NodeParamDock node={createNode(createNodeData({ kind: "asset", name: "Asset" }))} />);
		expect(screen.getByTestId("dock-editor").getAttribute("data-kind")).toBe("asset");
	});

	it("forwards the prompt focus request counter", () => {
		render(<NodeParamDock node={createNode(createNodeData({ kind: "prompt", name: "Prompt" }))} focusPromptRequest={3} />);
		expect(editorProps.current?.focusPromptRequest).toBe(3);
	});

	it("expands the prompt editor to a fullscreen overlay and saves via onUpdate", () => {
		const data = createNodeData({ kind: "prompt", name: "Prompt", nodeData: { prompt: "old prompt" } });
		render(<NodeParamDock node={createNode(data)} />);
		fireEvent.click(screen.getByTestId("dock-expand-prompt-btn"));
		expect(screen.getByTestId("node-param-dock").getAttribute("data-expanded")).toBe("true");
		const textarea = screen.getByTestId("dock-expanded-textarea") as HTMLTextAreaElement;
		expect(textarea.value).toBe("old prompt");
		fireEvent.change(textarea, { target: { value: "new prompt" } });
		fireEvent.click(screen.getByTestId("dock-expanded-save"));
		expect(data.onUpdate).toHaveBeenCalledWith({ ...data.nodeData, prompt: "new prompt" });
		expect(screen.queryByTestId("dock-expanded-backdrop")).toBeNull();
	});

	it("expands and saves a director prompt while clearing stale output text", () => {
		const data = createNodeData({
			kind: "director",
			name: "Director",
			nodeData: { prompt: "old brief", outputText: "old shots", modelKey: "provider/model" },
		});
		render(<NodeParamDock node={createNode(data)} />);
		fireEvent.click(screen.getByTestId("dock-expand-prompt-btn"));
		expect(screen.getByTestId("node-param-dock").getAttribute("data-expanded")).toBe("true");
		fireEvent.change(screen.getByTestId("dock-expanded-textarea"), { target: { value: "new brief" } });
		fireEvent.click(screen.getByTestId("dock-expanded-save"));
		expect(data.onUpdate).toHaveBeenCalledWith(
			expect.objectContaining({ prompt: "new brief", promptDocument: undefined, outputText: undefined }),
		);
		expect(screen.queryByTestId("dock-expanded-backdrop")).toBeNull();
	});

	it("cancels the expanded prompt editor without saving", () => {
		const data = createNodeData({ kind: "prompt", name: "Prompt", nodeData: { prompt: "old prompt" } });
		render(<NodeParamDock node={createNode(data)} />);
		fireEvent.click(screen.getByTestId("dock-expand-prompt-btn"));
		fireEvent.change(screen.getByTestId("dock-expanded-textarea"), { target: { value: "changed" } });
		fireEvent.click(screen.getByTestId("dock-expanded-cancel"));
		expect(data.onUpdate).not.toHaveBeenCalled();
		expect(screen.queryByTestId("dock-expanded-backdrop")).toBeNull();
	});

	it("stage3d dock cycles lighting, adds a figure and opens the workbench tab", () => {
		const onUpdate = vi.fn().mockResolvedValue(undefined);
		const onStage3DAction = vi.fn();
		const onOpenNodeWorkbench = vi.fn();
		const data = createNodeData({
			kind: "stage3d",
			name: "3D",
			nodeData: { prompt: "", stage3d: { lightMood: "neon", actors: [], prompt: "" } },
			onUpdate,
			onStage3DAction,
			onOpenNodeWorkbench,
		});
		render(<NodeParamDock node={createNode(data)} />);

		fireEvent.click(screen.getByTitle("node.stage3d.lightingHint"));
		expect(onUpdate).toHaveBeenCalledWith(
			expect.objectContaining({ stage3d: expect.objectContaining({ lightMood: "golden" }) }),
		);

		fireEvent.click(screen.getByTitle("studio.d3d.addActor"));
		expect(onUpdate).toHaveBeenCalledWith(
			expect.objectContaining({
				stage3d: expect.objectContaining({
					actors: expect.arrayContaining([expect.objectContaining({ pose: "standing" })]),
				}),
			}),
		);

		fireEvent.click(screen.getByTitle("studio.d3d.modelCode"));
		expect(onStage3DAction).toHaveBeenCalledWith("modelingCode");

		fireEvent.click(screen.getByTitle("studio.d3d.uploadModel"));
		expect(onOpenNodeWorkbench).toHaveBeenCalledWith("director3d", { initialTab: "props" });
	});

	it("sends the stage3d brief to the host Agent from the dock", async () => {
		const onStage3DAIBuild = vi.fn().mockResolvedValue(undefined);
		const data = createNodeData({
			kind: "stage3d",
			name: "3D",
			nodeData: { prompt: "", stage3d: { lightMood: "neon", actors: [], prompt: "a small cabin" } },
			onStage3DAIBuild,
		});
		render(<NodeParamDock node={createNode(data)} />);

		const buildButton = screen.getByTestId("stage3d-ai-build-btn");
		expect((buildButton as HTMLButtonElement).disabled).toBe(false);
		fireEvent.click(buildButton);
		expect(onStage3DAIBuild).toHaveBeenCalledWith("a small cabin");
	});

	it("disables the AI build button until a brief is entered", () => {
		const data = createNodeData({
			kind: "stage3d",
			name: "3D",
			nodeData: { prompt: "", stage3d: { lightMood: "neon", actors: [], prompt: "  " } },
			onStage3DAIBuild: vi.fn(),
		});
		render(<NodeParamDock node={createNode(data)} />);
		expect((screen.getByTestId("stage3d-ai-build-btn") as HTMLButtonElement).disabled).toBe(true);
	});

	it("switches between generation takes in the dock", () => {
		const onUpdate = vi.fn().mockResolvedValue(undefined);
		const data = createNodeData({
			kind: "image-generator",
			nodeData: { prompt: "", assetId: "a2" },
			generationTakes: [
				{ assetId: "a1", createdAt: "2026-01-01T00:00:00Z" },
				{ assetId: "a2", createdAt: "2026-01-01T00:01:00Z" },
			],
			onUpdate,
		});
		render(<NodeParamDock node={createNode(data)} />);
		expect(screen.getByTestId("dock-take-2").getAttribute("aria-pressed")).toBe("true");
		fireEvent.click(screen.getByTestId("dock-take-1"));
		expect(onUpdate).toHaveBeenCalledWith(expect.objectContaining({ assetId: "a1" }));
	});

	it("renders the stage3d dock and the editor workbench dock", () => {
		const { rerender } = render(
			<NodeParamDock node={createNode(createNodeData({ kind: "stage3d", name: "3D" }))} />,
		);
		expect(screen.getByTestId("stage3d-param-dock")).toBeTruthy();
		expect(screen.getByTestId("stage3d-ai-prompt-input")).toBeTruthy();
		const stageDock = screen.getByTestId("stage3d-param-dock");
		expect(stageDock.getAttribute("data-placement")).toBe("bottom");
		expect(stageDock.getAttribute("data-expanded")).toBe("false");
		expect(stageDock.querySelectorAll(".otv-param-dock")).toHaveLength(1);
		const openWorkbenchButton = screen.getByTitle("studio.d3d.openHint");
		expect(openWorkbenchButton.textContent).toContain("studio.d3d.openEditor");

		const onEditorAction = vi.fn();
		rerender(
			<NodeParamDock
				node={createNode(
					createNodeData({
						kind: "editor",
						name: "Editor",
						editorSummary: {
							visualCount: 2,
							audioCount: 1,
							clipCount: 3,
							subtitleCount: 1,
							aspectRatio: "9:16",
							resolution: "1080P",
						},
						onEditorAction,
					}),
				)} />,
		);
		const editorDock = screen.getByTestId("editor-param-dock");
		expect(editorDock.getAttribute("data-placement")).toBe("bottom");
		expect(editorDock.getAttribute("data-expanded")).toBe("false");
		expect(editorDock.textContent).toContain("9:16");
		expect(editorDock.textContent).toContain("studio.editor.chip.clips");
		expect(editorDock.querySelectorAll(".otv-param-dock")).toHaveLength(1);
		fireEvent.click(screen.getByTestId("dock-open-video-editor-btn"));
		expect(onEditorAction).toHaveBeenCalledWith("open");
		fireEvent.click(screen.getByTestId("dock-editor-quick-compose"));
		expect(onEditorAction).toHaveBeenCalledWith("quickCompose");
	});

	it("applies the upstream anchor position, placement and popover direction", () => {
		const { container } = render(
			<NodeParamDock
				node={createNode(createNodeData())}
				placement="top"
				popoverDirection="down"
				anchorStyle={{ left: "560px", top: "200px", bottom: "auto", transform: "translate(-50%, -100%)" }}
			/>,
		);
		const wrap = screen.getByTestId("node-param-dock");
		expect(wrap.getAttribute("data-placement")).toBe("top");
		expect(wrap.getAttribute("data-popover-direction")).toBe("down");
		expect(wrap.style.left).toBe("560px");
		expect(wrap.style.top).toBe("200px");
		expect(wrap.style.bottom).toBe("auto");
		expect(wrap.style.transform).toBe("translate(-50%, -100%)");
		// Editor / Stage3D dock variants receive the same anchor frame.
		container.remove();
		const editor = render(
			<NodeParamDock node={createNode(createNodeData({ kind: "editor", name: "Editor" }))} placement="top" anchorStyle={{ left: "10px" }} />,
		);
		const editorWrap = screen.getByTestId("editor-param-dock");
		expect(editorWrap.getAttribute("data-placement")).toBe("top");
		expect(editorWrap.style.left).toBe("10px");
		editor.unmount();
	});
});

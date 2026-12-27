// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { NodeProps } from "@xyflow/react";
import type { ComponentProps, ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ContentNodeCard, type ContentFlowNode, type ContentFlowNodeData } from "../src/node/ContentNodeCard";

const surfaceRender = vi.hoisted(() => vi.fn());
const nodeToolbarRender = vi.hoisted(() => vi.fn());
const nodeDefinition = vi.hoisted(() => ({
	category: "generation",
	descriptionKey: "node.description.image-generator",
	inputs: [],
	outputs: [],
	properties: [{ key: "prompt" }],
}));

interface MockButtonProps extends ComponentProps<"button"> {
	size?: string;
	variant?: string;
}

vi.mock("@xyflow/react", () => ({
	NodeResizer: () => null,
	NodeToolbar: ({ children, isVisible }: { children: ReactNode; isVisible?: boolean }) => {
		nodeToolbarRender();
		return isVisible ? <div>{children}</div> : null;
	},
	Position: { Bottom: "bottom", Left: "left", Right: "right", Top: "top" },
	useStore: (selector: (state: Record<string, unknown>) => unknown) =>
		selector({ transform: [0, 0, 1], nodeLookup: new Map(), width: 1200, height: 800 }),
}));

vi.mock("@astravia-org/plugin-sdk", () => ({
	useTranslation: () => ({ t: (key: string) => key }),
}));

vi.mock("@astravia-org/ui", () => ({
	Button: ({ children, size: _size, variant: _variant, ...props }: MockButtonProps) => (
		<button {...props}>{children}</button>
	),
}));

vi.mock("../src/canvas/ContentCanvasSelectionContext", () => ({
	useContentCanvasSelectionCount: () => 1,
}));

vi.mock("../src/node/definitions", () => ({
	getContentNodeDefinition: () => nodeDefinition,
}));

vi.mock("../src/node/ContentNodeHandle", () => ({
	ContentNodeHandle: () => null,
	getContentNodePortChannel: () => "text",
}));

vi.mock("../src/node/ContentNodeHeader", () => ({
	ContentNodeHeader: () => null,
}));

vi.mock("../src/node/ContentNodeSurface", async () => {
	const { memo } = await import("react");
	return {
		ContentNodeSurface: memo(() => {
			surfaceRender();
			return null;
		}),
	};
});

function createNodeData(): ContentFlowNodeData {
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
	};
}

function createNodeProps(
	data: ContentFlowNodeData,
	overrides: Partial<NodeProps<ContentFlowNode>> = {},
): NodeProps<ContentFlowNode> {
	return {
		id: "image-node",
		data,
		type: "contentNode",
		dragging: false,
		zIndex: 1,
		selectable: true,
		deletable: true,
		selected: true,
		draggable: true,
		isConnectable: true,
		positionAbsoluteX: 0,
		positionAbsoluteY: 0,
		...overrides,
	};
}

describe("ContentNodeCard render boundary", () => {
	afterEach(() => {
		cleanup();
		surfaceRender.mockClear();
		nodeToolbarRender.mockClear();
	});

	it("keeps the node surface stable across selection chrome updates", () => {
		const data = createNodeData();
		const props = createNodeProps(data);
		const view = render(<ContentNodeCard {...props} />);

		expect(surfaceRender).toHaveBeenCalledTimes(1);

		view.rerender(<ContentNodeCard {...props} dragging />);
		view.rerender(<ContentNodeCard {...props} dragging={false} />);

		expect(surfaceRender).toHaveBeenCalledTimes(1);
	});

	it("skips re-rendering when a rebuilt node payload is semantically unchanged", () => {
		const data = createNodeData();
		const view = render(<ContentNodeCard {...createNodeProps(data)} />);
		expect(surfaceRender).toHaveBeenCalledTimes(1);

		view.rerender(<ContentNodeCard {...createNodeProps(createNodeData())} />);
		expect(surfaceRender).toHaveBeenCalledTimes(1);

		view.rerender(
			<ContentNodeCard {...createNodeProps({ ...createNodeData(), nodeData: { prompt: "changed" } })} />,
		);
		expect(surfaceRender).toHaveBeenCalledTimes(2);
	});

	it("renders the 3d stage card and fires stage actions without crashing", () => {
		const onStage3DAction = vi.fn();
		const onOpenNodeWorkbench = vi.fn();
		const data: ContentFlowNodeData = {
			...createNodeData(),
			kind: "stage3d",
			name: "3D 场景",
			stage3d: {
				presetId: "neon-street",
				lightMood: "neon",
				actors: [{ id: "a1" }],
				cameras: [{ id: "cam-1" }],
				props: [],
				snapshotUrl: "data:image/png;base64,AAAA",
			},
			onStage3DAction,
			onOpenNodeWorkbench,
		};
		render(<ContentNodeCard {...createNodeProps(data)} />);
		fireEvent.click(screen.getByRole("button", { name: "studio.d3d.openEditor" }));
		expect(onOpenNodeWorkbench).toHaveBeenCalledWith("director3d");
		fireEvent.click(screen.getByRole("button", { name: "studio.d3d.syncCameras" }));
		expect(onStage3DAction).toHaveBeenCalledWith("syncCameras");
		fireEvent.click(screen.getByRole("button", { name: "studio.d3d.modelCode" }));
		expect(onStage3DAction).toHaveBeenCalledWith("modelingCode");
	});

	it("does not mount invisible React Flow toolbars for an unselected node", () => {
		const data = createNodeData();
		const props = createNodeProps(data, { selected: false });

		render(<ContentNodeCard {...props} />);

		expect(nodeToolbarRender).not.toHaveBeenCalled();
	});

	it("disables deleting a locked node from the floating toolbar", () => {
		const onDelete = vi.fn();
		const data = { ...createNodeData(), locked: true, onDelete };
		render(<ContentNodeCard {...createNodeProps(data)} />);
		const deleteButton = screen.getByTitle("action.lockedNodeDeleteHint") as HTMLButtonElement;
		expect(deleteButton.disabled).toBe(true);
		expect(deleteButton.getAttribute("aria-label")).toBe("action.lockedNodeDeleteHint");
		fireEvent.click(deleteButton);
		expect(onDelete).not.toHaveBeenCalled();
	});

});

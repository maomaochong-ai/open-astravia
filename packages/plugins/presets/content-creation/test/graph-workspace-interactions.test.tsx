// @vitest-environment jsdom

import { act, cleanup, createEvent, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createContentProject } from "../src/project/types";
import { GraphWorkspace } from "../src/canvas/GraphWorkspace";

const reactFlowCapture = vi.hoisted(() => ({
	props: null as Record<string, unknown> | null,
}));
const projectMenuCapture = vi.hoisted(() => ({
	props: null as Record<string, unknown> | null,
}));
const minimapCapture = vi.hoisted(() => ({
	props: null as Record<string, unknown> | null,
}));
const shortcutScopeCapture = vi.hoisted(() => ({
	options: [] as Record<string, unknown>[],
}));
const selectionToolbarCapture = vi.hoisted(() => ({
	props: null as Record<string, unknown> | null,
}));
const alignmentGuidesCapture = vi.hoisted(() => ({
	update: vi.fn(),
	clear: vi.fn(),
}));
const overlayCapture = vi.hoisted(() => ({
	props: null as Record<string, unknown> | null,
}));

vi.mock("@xyflow/react", () => ({
	Background: () => null,
	BackgroundVariant: { Dots: "dots", Lines: "lines", Cross: "cross" },
	MiniMap: (props: Record<string, unknown>) => {
		minimapCapture.props = props;
		return null;
	},
	Controls: ({ children }: { children?: unknown }) => <>{children}</>,
	ControlButton: ({ children }: { children?: ReactNode }) => <button type="button">{children}</button>,
	useStore: (
		selector: (state: {
			transform: [number, number, number];
			minZoom: number;
			maxZoom: number;
		}) => unknown,
	) => selector({ transform: [0, 0, 1], minZoom: 0.1, maxZoom: 4 }),
	useReactFlow: () => ({
		zoomTo: vi.fn(),
		zoomIn: vi.fn(),
		zoomOut: vi.fn(),
		fitView: vi.fn(),
	}),
	SelectionMode: { Partial: "partial" },
	ReactFlow: (props: Record<string, unknown>) => {
		reactFlowCapture.props = props;
		return <div data-testid="react-flow-mock">{props.children as never}</div>;
	},
}));

vi.mock("@astravia-org/plugin-sdk", () => ({
	usePluginShortcutScope: (_register: unknown, options: Record<string, unknown>) => {
		shortcutScopeCapture.options.push(options);
	},
	useTranslation: () => ({ locale: "en", t: (key: string) => key }),
}));

vi.mock("../src/node/ContentNodeCard", () => ({
	ContentNodeCard: () => null,
}));

vi.mock("../src/canvas/AlignmentGuidesLayer", async () => {
	const { forwardRef, useImperativeHandle } = await vi.importActual<typeof import("react")>("react");
	return {
		AlignmentGuidesLayer: forwardRef((_props, ref) => {
			useImperativeHandle(ref, () => alignmentGuidesCapture, []);
			return null;
		}),
	};
});

vi.mock("../src/canvas/SelectionToolbar", () => ({
	SelectionToolbar: (props: Record<string, unknown>) => {
		selectionToolbarCapture.props = props;
		const nodeIds = props.nodeIds as readonly string[];
		return nodeIds.length > 1 ? (
			<div data-testid="selection-toolbar-mock" className="otv-multiselect-bar" data-count={nodeIds.length} />
		) : null;
	},
}));

vi.mock("../src/canvas/GraphOverlayLayer", () => ({
	GraphOverlayLayer: (props: Record<string, unknown>) => {
		overlayCapture.props = props;
		return null;
	},
}));

vi.mock("../src/canvas/CanvasSubBar", () => ({
	CanvasSubBar: (props: Record<string, unknown>) => {
		projectMenuCapture.props = props;
		return null;
	},
}));

describe("GraphWorkspace mouse interactions", () => {
	beforeEach(() => {
		localStorage.clear();
		reactFlowCapture.props = null;
		selectionToolbarCapture.props = null;
		projectMenuCapture.props = null;
		minimapCapture.props = null;
		overlayCapture.props = null;
		shortcutScopeCapture.options = [];
		alignmentGuidesCapture.update.mockClear();
		alignmentGuidesCapture.clear.mockClear();
	});
	afterEach(() => {
		cleanup();
		vi.restoreAllMocks();
	});

	it("renders the canvas bottom bar inside the rail/drawer-shifted flow container", () => {
		const { container } = render(
			<GraphWorkspace
				project={createContentProject("C:\\project")}
				assetPreviewUrls={new Map()}
				models={[]}
				onDispatch={async () => undefined}
				onRunNode={async () => undefined}
				onImportAssets={async () => undefined}
				onImportReferences={async () => undefined}
				onSelectedNodeIdsChange={() => undefined}
				onOpenSettings={() => undefined}
			/>,
		);

		const bar = container.querySelector(".otv-flow-wrap .otv-canvas-bottom-bar");
		expect(bar).toBeTruthy();
		const shifted = (bar as HTMLElement).closest('[style*="margin-left"]');
		expect(shifted).toBeTruthy();
	});

	it("shows the upstream drop overlay while files are dragged over the canvas", () => {
		const { container } = render(
			<GraphWorkspace
				project={createContentProject("C:\\project")}
				assetPreviewUrls={new Map()}
				models={[]}
				onDispatch={async () => undefined}
				onRunNode={async () => undefined}
				onImportAssets={async () => undefined}
				onImportReferences={async () => undefined}
				onSelectedNodeIdsChange={() => undefined}
				onOpenSettings={() => undefined}
			/>,
		);
		const flow = container.querySelector(".otv-flow-wrap") as HTMLElement;
		fireEvent.dragEnter(flow, { dataTransfer: { types: ["Files"] } });
		expect(container.querySelector(".otv-canvas-drop-overlay")).toBeTruthy();
		expect(container.querySelector(".otv-canvas-drop-pill")).toBeTruthy();
	});

	it("holds Space to temporarily pan the canvas", () => {
		const { container } = render(
			<GraphWorkspace
				project={createContentProject("C:\\project")}
				assetPreviewUrls={new Map()}
				models={[]}
				onDispatch={async () => undefined}
				onRunNode={async () => undefined}
				onImportAssets={async () => undefined}
				onImportReferences={async () => undefined}
				onSelectedNodeIdsChange={() => undefined}
				onOpenSettings={() => undefined}
			/>,
		);

		const rects = vi
			.spyOn(HTMLElement.prototype, "getClientRects")
			.mockReturnValue([{ width: 900, height: 600 }] as unknown as DOMRectList);
		try {
			const flow = container.querySelector(".otv-flow-wrap") as HTMLElement;
			expect(flow.className).not.toContain("otv-space-panning");
			fireEvent.keyDown(window, { code: "Space" });
			expect(flow.className).toContain("otv-space-panning");
			expect(reactFlowCapture.props?.panOnDrag).toBe(true);
			expect(reactFlowCapture.props?.selectionOnDrag).toBe(false);
			fireEvent.keyUp(window, { code: "Space" });
			expect(flow.className).not.toContain("otv-space-panning");

			// Interactive controls keep their native Space activation.
			const button = document.createElement("button");
			flow.appendChild(button);
			fireEvent.keyDown(button, { code: "Space" });
			expect(flow.className).not.toContain("otv-space-panning");
			button.remove();
		} finally {
			rects.mockRestore();
		}
	});

	it("toggles the minimap from the canvas bottom bar", () => {
		render(
			<GraphWorkspace
				project={createContentProject("C:\\project")}
				assetPreviewUrls={new Map()}
				models={[]}
				onDispatch={async () => undefined}
				onRunNode={async () => undefined}
				onImportAssets={async () => undefined}
				onImportReferences={async () => undefined}
				onSelectedNodeIdsChange={() => undefined}
				onOpenSettings={() => undefined}
			/>,
		);

		const readMinimap = () => minimapCapture.props as Record<string, unknown> | null;
		expect(readMinimap()?.className).toContain("otv-minimap");
		minimapCapture.props = null;
		fireEvent.click(screen.getByTestId("canvas-dock-zoom-trigger"));
		fireEvent.click(screen.getByTestId("canvas-dock-minimap-toggle"));
		expect(readMinimap()).toBeNull();
		fireEvent.click(screen.getByTestId("canvas-dock-minimap-toggle"));
		expect(readMinimap()?.className).toContain("otv-minimap");
	});

	it("persists the minimap visibility preference in localStorage", () => {
		localStorage.setItem("astravia.content.minimapVisible", "false");
		const first = render(
			<GraphWorkspace
				project={createContentProject("C:\\project")}
				assetPreviewUrls={new Map()}
				models={[]}
				onDispatch={async () => undefined}
				onRunNode={async () => undefined}
				onImportAssets={async () => undefined}
				onImportReferences={async () => undefined}
				onSelectedNodeIdsChange={() => undefined}
				onOpenSettings={() => undefined}
			/>,
		);
		expect(minimapCapture.props).toBeNull();
		fireEvent.click(screen.getByTestId("canvas-dock-zoom-trigger"));
		fireEvent.click(screen.getByTestId("canvas-dock-minimap-toggle"));
		expect(localStorage.getItem("astravia.content.minimapVisible")).toBe("true");
		first.unmount();
		localStorage.clear();
	});

	it("does not intercept Space while the canvas surface is hidden", () => {
		const rects = vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([] as unknown as DOMRectList);
		try {
			const { container } = render(
				<GraphWorkspace
					project={createContentProject("C:\\project")}
					assetPreviewUrls={new Map()}
					models={[]}
					onDispatch={async () => undefined}
					onRunNode={async () => undefined}
					onImportAssets={async () => undefined}
					onImportReferences={async () => undefined}
					onSelectedNodeIdsChange={() => undefined}
					onOpenSettings={() => undefined}
				/>,
			);
			const flow = container.querySelector(".otv-flow-wrap") as HTMLElement;
			fireEvent.keyDown(window, { code: "Space" });
			expect(flow.className).not.toContain("otv-space-panning");
		} finally {
			rects.mockRestore();
		}
	});

	it("refits the viewport with content-fit zoom bounds when the canvas becomes visible again", () => {
		const project = createContentProject("C:\\project");
		project.graph.nodes.push({ id: "n1", kind: "prompt", position: { x: 120, y: 80 }, status: "idle", data: {} });
		render(
			<GraphWorkspace
				project={project}
				assetPreviewUrls={new Map()}
				models={[]}
				onDispatch={async () => undefined}
				onRunNode={async () => undefined}
				onImportAssets={async () => undefined}
				onImportReferences={async () => undefined}
				onSelectedNodeIdsChange={() => undefined}
				onOpenSettings={() => undefined}
			/>,
		);
		const fitView = vi.fn().mockResolvedValue(true);
		(reactFlowCapture.props?.onInit as (instance: Record<string, unknown>) => void)({
			setNodes: vi.fn(),
			setEdges: vi.fn(),
			setViewport: vi.fn(),
			fitView,
		});
		fitView.mockClear();
		const rects = vi
			.spyOn(HTMLElement.prototype, "getClientRects")
			.mockReturnValue([{ width: 900, height: 600 }] as unknown as DOMRectList);
		try {
			fireEvent.focus(window);
			expect(fitView).toHaveBeenCalledWith({ padding: 0.16, duration: 180, minZoom: 0.1, maxZoom: 1 });
		} finally {
			rects.mockRestore();
		}
	});

	it("refits the canvas when returning from a workbench or studio overlay", async () => {
		const project = createContentProject("C:\\project");
		project.graph.nodes.push({ id: "n1", kind: "prompt", position: { x: 120, y: 80 }, status: "idle", data: {} });
		const baseProps = {
			project,
			assetPreviewUrls: new Map(),
			models: [],
			onDispatch: async () => undefined,
			onRunNode: async () => undefined,
			onImportAssets: async () => undefined,
			onImportReferences: async () => undefined,
			onSelectedNodeIdsChange: () => undefined,
			onOpenSettings: () => undefined,
		};
		const rects = vi
			.spyOn(HTMLElement.prototype, "getClientRects")
			.mockReturnValue([{ width: 900, height: 600 }] as unknown as DOMRectList);
		try {
			const { rerender } = render(<GraphWorkspace {...baseProps} canvasActive={false} />);
			const fitView = vi.fn().mockResolvedValue(true);
			(reactFlowCapture.props?.onInit as (instance: Record<string, unknown>) => void)({
				setNodes: vi.fn(),
				setEdges: vi.fn(),
				setViewport: vi.fn(),
				fitView,
			});
			fitView.mockClear();
			rerender(<GraphWorkspace {...baseProps} canvasActive={true} />);
			await waitFor(() =>
				expect(fitView).toHaveBeenCalledWith({ padding: 0.16, duration: 180, minZoom: 0.1, maxZoom: 1 }),
			);
		} finally {
			rects.mockRestore();
		}
	});

	it("accepts a material-preset drag-over on the canvas", () => {
		const { container } = render(
			<GraphWorkspace
				project={createContentProject("C:\\project")}
				assetPreviewUrls={new Map()}
				models={[]}
				onDispatch={async () => undefined}
				onRunNode={async () => undefined}
				onImportAssets={async () => undefined}
				onImportReferences={async () => undefined}
				onSelectedNodeIdsChange={() => undefined}
				onOpenSettings={() => undefined}
			/>,
		);

		const flow = container.querySelector(".otv-flow-wrap") as HTMLElement;
		const dataTransfer = { types: ["application/x-astravia-material-preset"], dropEffect: "" };
		const notCancelled = fireEvent.dragOver(flow, { dataTransfer });
		expect(notCancelled).toBe(false);
		expect(dataTransfer.dropEffect).toBe("copy");
	});

	it("creates a localized prompt node at the drop point for a material preset", async () => {
		const onDispatch = vi.fn(async () => undefined);
		const { container } = render(
			<GraphWorkspace
				project={createContentProject("C:\\project")}
				assetPreviewUrls={new Map()}
				models={[]}
				onDispatch={onDispatch}
				onRunNode={async () => undefined}
				onImportAssets={async () => undefined}
				onImportReferences={async () => undefined}
				onSelectedNodeIdsChange={() => undefined}
				onOpenSettings={() => undefined}
			/>,
		);
		const screenToFlowPosition = vi.fn(({ x, y }: { x: number; y: number }) => ({ x: x - 100, y: y - 50 }));
		act(() => {
			(reactFlowCapture.props?.onInit as (instance: Record<string, unknown>) => void)({
				setNodes: vi.fn(),
				setEdges: vi.fn(),
				fitView: vi.fn(),
				setViewport: vi.fn(),
				screenToFlowPosition,
				getNodes: () => [],
			});
		});

		const flow = container.querySelector(".otv-flow-wrap") as HTMLElement;
		const dataTransfer = {
			types: ["application/x-astravia-material-preset"],
			getData: (type: string) => (type === "application/x-astravia-material-preset" ? "char-linye-detective" : ""),
		};
		const dropEvent = createEvent.drop(flow, { dataTransfer });
		Object.defineProperty(dropEvent, "clientX", { value: 400 });
		Object.defineProperty(dropEvent, "clientY", { value: 300 });
		fireEvent(flow, dropEvent);

		await waitFor(() => expect(onDispatch).toHaveBeenCalledTimes(1));
		expect(screenToFlowPosition).toHaveBeenCalledWith({ x: 400, y: 300 });
		const commands = (onDispatch.mock.calls[0] as unknown[])[0] as Array<{ type: string; node: Record<string, unknown> }>;
		const command = commands[0];
		expect(command.type).toBe("node.add");
		expect(command.node).toMatchObject({
			kind: "prompt",
			name: "Lin Ye · Neon Detective",
			position: { x: 110, y: 126 },
			data: expect.objectContaining({ aspectRatio: "9:16" }),
		});
		expect(String((command.node.data as { prompt?: string }).prompt)).toContain("Chinese young man");
	});

	it("ignores a dropped preset id that is not an official preset", async () => {
		const onDispatch = vi.fn(async () => undefined);
		const { container } = render(
			<GraphWorkspace
				project={createContentProject("C:\\project")}
				assetPreviewUrls={new Map()}
				models={[]}
				onDispatch={onDispatch}
				onRunNode={async () => undefined}
				onImportAssets={async () => undefined}
				onImportReferences={async () => undefined}
				onSelectedNodeIdsChange={() => undefined}
				onOpenSettings={() => undefined}
			/>,
		);
		act(() => {
			(reactFlowCapture.props?.onInit as (instance: Record<string, unknown>) => void)({
				setNodes: vi.fn(),
				setEdges: vi.fn(),
				fitView: vi.fn(),
				setViewport: vi.fn(),
				screenToFlowPosition: ({ x, y }: { x: number; y: number }) => ({ x, y }),
				getNodes: () => [],
			});
		});
		const flow = container.querySelector(".otv-flow-wrap") as HTMLElement;
		const dropEvent = createEvent.drop(flow, {
			dataTransfer: {
				types: ["application/x-astravia-material-preset"],
				getData: () => "user-unknown-preset",
			},
		});
		Object.defineProperty(dropEvent, "clientX", { value: 400 });
		Object.defineProperty(dropEvent, "clientY", { value: 300 });
		fireEvent(flow, dropEvent);
		await Promise.resolve();
		expect(onDispatch).not.toHaveBeenCalled();
	});

	it("renders the upstream-styled minimap inside the flow", () => {
		render(
			<GraphWorkspace
				project={createContentProject("C:\\project")}
				assetPreviewUrls={new Map()}
				models={[]}
				onDispatch={async () => undefined}
				onRunNode={async () => undefined}
				onImportAssets={async () => undefined}
				onImportReferences={async () => undefined}
				onSelectedNodeIdsChange={() => undefined}
				onOpenSettings={() => undefined}
			/>,
		);
		expect(minimapCapture.props?.className).toContain("otv-minimap");
		expect(minimapCapture.props?.pannable).toBe(true);
		expect(minimapCapture.props?.zoomable).toBe(true);
		expect(minimapCapture.props?.ariaLabel).toBe("canvas.minimap.aria");
		expect(minimapCapture.props?.maskStrokeWidth).toBe(2);
		const setCenter = vi.fn().mockResolvedValue(true);
		(reactFlowCapture.props?.onInit as (instance: Record<string, unknown>) => void)({
			setCenter,
			getZoom: () => 1.25,
			getNodes: () => [],
			getEdges: () => [],
			setNodes: vi.fn(),
			setEdges: vi.fn(),
			fitView: vi.fn(),
			setViewport: vi.fn(),
			screenToFlowPosition: ({ x, y }: { x: number; y: number }) => ({ x, y }),
		});
		const onClick = minimapCapture.props?.onClick as ((event: unknown, point: { x: number; y: number }) => void);
		onClick({}, { x: 120, y: 260 });
		expect(setCenter).toHaveBeenCalledWith(120, 260, { zoom: 1.25 });
	});

	it("switches between the node canvas and the read-only storyboard view", () => {
		const project = createContentProject("C:\\project");
		project.graph.nodes = [
			{
				id: "img1",
				kind: "image-generator",
				position: { x: 0, y: 0 },
				status: "succeeded",
				data: { assetId: "asset-1" },
			},
		];
		const { container } = render(
			<GraphWorkspace
				project={project}
				assetPreviewUrls={new Map([["asset-1", "data:image/png;base64,AA=="]])}
				models={[]}
				onDispatch={async () => undefined}
				onRunNode={async () => undefined}
				onImportAssets={async () => undefined}
				onImportReferences={async () => undefined}
				onSelectedNodeIdsChange={() => undefined}
				onOpenSettings={() => undefined}
			/>,
		);

		expect(container.querySelector(".otv-storyboard-view")).toBeNull();
		fireEvent.click(screen.getByTestId("canvas-dock-view-trigger"));
		fireEvent.click(screen.getByTestId("canvas-view-storyboard"));
		expect(screen.getByTestId("storyboard-view")).toBeTruthy();
		expect(container.querySelector(".otv-sb-stage")).toBeTruthy();
		expect(screen.getByTestId("storyboard-card-img1")).toBeTruthy();
		expect(screen.queryByTestId("canvas-run-all-btn")).toBeNull();
		fireEvent.click(screen.getByTestId("storyboard-back-to-canvas"));
		expect(container.querySelector(".otv-storyboard-view")).toBeNull();
	});

	it("switches to the storyboard view when the runtime requests it and back to the canvas", () => {
		const project = createContentProject("C:\\project");
		const baseProps = {
			project,
			assetPreviewUrls: new Map(),
			models: [],
			onDispatch: async () => undefined,
			onRunNode: async () => undefined,
			onImportAssets: async () => undefined,
			onImportReferences: async () => undefined,
			onSelectedNodeIdsChange: () => undefined,
			onOpenSettings: () => undefined,
		};
		const { container, rerender } = render(
			<GraphWorkspace {...baseProps} viewModeRequest={{ mode: "storyboard", seq: 1 }} />,
		);
		expect(screen.getByTestId("storyboard-view")).toBeTruthy();
		rerender(<GraphWorkspace {...baseProps} viewModeRequest={{ mode: "canvas", seq: 2 }} />);
		expect(container.querySelector(".otv-storyboard-view")).toBeNull();
	});

	it("defaults to box selection with right-button panning and switches with the pan tool", () => {
		renderToStaticMarkup(
			<GraphWorkspace
				project={createContentProject("C:\\project")}
				assetPreviewUrls={new Map()}
				models={[]}
				onDispatch={async () => undefined}
				onRunNode={async () => undefined}
				onImportAssets={async () => undefined}
				onImportReferences={async () => undefined}
				onSelectedNodeIdsChange={() => undefined}
				onOpenSettings={() => undefined}
			/>,
		);

		expect(reactFlowCapture.props?.selectionOnDrag).toBe(true);
		expect(reactFlowCapture.props?.selectionKeyCode).toBe(null);
		expect(reactFlowCapture.props?.selectionMode).toBe("partial");
		expect(reactFlowCapture.props?.panOnDrag).toEqual([1]);
		expect(reactFlowCapture.props?.minZoom).toBe(0.1);
		expect(reactFlowCapture.props?.maxZoom).toBe(4);
	});

	it("applies an injected viewport range and uses its default zoom for reset", () => {
		renderToStaticMarkup(
			<GraphWorkspace
				project={createContentProject("C:\\project")}
				assetPreviewUrls={new Map()}
				models={[]}
				onDispatch={async () => undefined}
				onRunNode={async () => undefined}
				onImportAssets={async () => undefined}
				onImportReferences={async () => undefined}
				onSelectedNodeIdsChange={() => undefined}
				onOpenSettings={() => undefined}
				viewportConfig={{ minZoom: 0.2, maxZoom: 3, defaultZoom: 1.25 }}
			/>,
		);

		expect(reactFlowCapture.props?.minZoom).toBe(0.2);
		expect(reactFlowCapture.props?.maxZoom).toBe(3);
		expect(reactFlowCapture.props?.fitView).toBeUndefined();
		expect(reactFlowCapture.props?.defaultViewport).toEqual({ x: 0, y: 0, zoom: 1.25 });

		const zoomTo = vi.fn().mockResolvedValue(true);
		const setViewport = vi.fn().mockResolvedValue(true);
		(reactFlowCapture.props?.onInit as (instance: Record<string, unknown>) => void)({
			setNodes: vi.fn(),
			setEdges: vi.fn(),
			zoomTo,
			setViewport,
			fitView: vi.fn(),
		});
		// Empty project opens at default zoom without auto-fitting scale.
		expect(setViewport).toHaveBeenCalledWith({ x: 0, y: 0, zoom: 1.25 });
		(projectMenuCapture.props?.onResetZoom as () => void)();

		expect(zoomTo).toHaveBeenCalledWith(1.25, { duration: 180 });
	});

	it("centers existing nodes at default zoom on init without auto-scaling", () => {
		const project = createContentProject("C:\\project");
		project.graph.nodes.push({
			id: "n1",
			kind: "prompt",
			position: { x: 120, y: 80 },
			status: "idle",
			data: {},
		});

		renderToStaticMarkup(
			<GraphWorkspace
				project={project}
				assetPreviewUrls={new Map()}
				models={[]}
				onDispatch={async () => undefined}
				onRunNode={async () => undefined}
				onImportAssets={async () => undefined}
				onImportReferences={async () => undefined}
				onSelectedNodeIdsChange={() => undefined}
				onOpenSettings={() => undefined}
			/>,
		);

		const fitView = vi.fn().mockResolvedValue(true);
		(reactFlowCapture.props?.onInit as (instance: Record<string, unknown>) => void)({
			setNodes: vi.fn(),
			setEdges: vi.fn(),
			setViewport: vi.fn(),
			fitView,
		});

		expect(fitView).toHaveBeenCalledWith({ minZoom: 0.1, maxZoom: 1, padding: 0.16 });
	});

	it("hydrates current asset previews when React Flow initializes after preview resolution", () => {
		const project = createContentProject("C:\\project");
		const assetId = "generated-image";
		const previewUrl = "astravia-media://local/generated-image";
		project.assets = [
			{
				id: assetId,
				blobId: "generated-image-blob",
				kind: "image",
				name: "Generated image",
				mimeType: "image/png",
				createdAt: "2026-08-07T00:00:00.000Z",
			},
		];
		project.graph.nodes = [
			{
				id: "asset-node",
				kind: "asset",
				position: { x: 0, y: 0 },
				status: "idle",
				data: { assetIds: [assetId] },
			},
			{
				id: "image-node",
				kind: "image-generator",
				position: { x: 420, y: 0 },
				status: "succeeded",
				data: { assetId },
			},
		];

		renderToStaticMarkup(
			<GraphWorkspace
				project={project}
				assetPreviewUrls={new Map([[assetId, previewUrl]])}
				models={[]}
				onDispatch={async () => undefined}
				onRunNode={async () => undefined}
				onImportAssets={async () => undefined}
				onImportReferences={async () => undefined}
				onSelectedNodeIdsChange={() => undefined}
				onOpenSettings={() => undefined}
			/>,
		);

		const onInit = reactFlowCapture.props?.onInit;
		const setNodes = vi.fn();
		const setEdges = vi.fn();
		expect(typeof onInit).toBe("function");
		(onInit as (instance: { setNodes: typeof setNodes; setEdges: typeof setEdges }) => void)({
			setNodes,
			setEdges,
			fitView: vi.fn(),
			setViewport: vi.fn(),
		} as never);

		expect(setNodes).toHaveBeenCalledWith(
			expect.arrayContaining([
				expect.objectContaining({
					id: "asset-node",
					data: expect.objectContaining({
						assets: [expect.objectContaining({ id: assetId, previewUrl })],
					}),
				}),
				expect.objectContaining({
					id: "image-node",
					data: expect.objectContaining({ assetUrl: previewUrl }),
				}),
			]),
		);
	});

	it("routes project menu view actions through the current React Flow instance", () => {
		const project = createContentProject("C:\\project");
		project.graph.nodes = [
			{ id: "first", kind: "prompt", position: { x: 0, y: 0 }, status: "idle", data: {} },
			{ id: "second", kind: "image-generator", position: { x: 400, y: 0 }, status: "running", data: {} },
		];
		const onOpenSettings = vi.fn();
		renderToStaticMarkup(
			<GraphWorkspace
				project={project}
				assetPreviewUrls={new Map()}
				models={[]}
				onDispatch={async () => undefined}
				onRunNode={async () => undefined}
				onImportAssets={async () => undefined}
				onImportReferences={async () => undefined}
				onSelectedNodeIdsChange={() => undefined}
				onOpenSettings={onOpenSettings}
			/>,
		);

		const flowNodes = [{ id: "first" }, { id: "second" }];
		const fitView = vi.fn().mockResolvedValue(true);
		const zoomTo = vi.fn().mockResolvedValue(true);
		(reactFlowCapture.props?.onInit as (instance: Record<string, unknown>) => void)({
			setNodes: vi.fn(),
			setEdges: vi.fn(),
			getNodes: () => flowNodes,
			fitView,
			zoomTo,
		});

		(projectMenuCapture.props?.onFitContent as () => void)();
		expect(fitView).toHaveBeenLastCalledWith({ duration: 240, padding: 0.16 });

		(projectMenuCapture.props?.onFocusNodes as (nodeIds: readonly string[]) => void)(["second"]);
		expect(fitView).toHaveBeenLastCalledWith({ nodes: [flowNodes[1]], duration: 240, padding: 0.28 });

		(projectMenuCapture.props?.onResetZoom as () => void)();
		expect(zoomTo).toHaveBeenCalledWith(1, { duration: 180 });

		(projectMenuCapture.props?.onOpenSettings as () => void)();
		expect(onOpenSettings).toHaveBeenCalledOnce();
	});

	it("registers mod+a and selects every React Flow node while the canvas surface is visible", async () => {
		const project = createContentProject("C:\\project");
		project.graph.nodes = [
			{ id: "first", kind: "prompt", position: { x: 0, y: 0 }, status: "idle", data: {} },
			{
				id: "locked",
				kind: "image-generator",
				position: { x: 400, y: 0 },
				locked: true,
				status: "idle",
				data: {},
			},
		];
		const visibleRects = [{ width: 900, height: 600 }] as unknown as DOMRectList;
		const rects = vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue(visibleRects);
		const onSelectedNodeIdsChange = vi.fn();
		render(
			<GraphWorkspace
				project={project}
				assetPreviewUrls={new Map()}
				models={[]}
				onDispatch={async () => undefined}
				onRunNode={async () => undefined}
				onImportAssets={async () => undefined}
				onImportReferences={async () => undefined}
				onSelectedNodeIdsChange={onSelectedNodeIdsChange}
				onOpenSettings={() => undefined}
			/>,
		);

		let flowNodes: Array<{ id: string; selected?: boolean }> = [];
		const setNodes = vi.fn((next: typeof flowNodes | ((nodes: typeof flowNodes) => typeof flowNodes)) => {
			flowNodes = typeof next === "function" ? next(flowNodes) : next;
		});
		act(() => {
			(reactFlowCapture.props?.onInit as (instance: Record<string, unknown>) => void)({
				setNodes,
				setEdges: vi.fn(),
				fitView: vi.fn(),
				setViewport: vi.fn(),
			});
		});

		const selectAllScope = shortcutScopeCapture.options.find((options) => options.id === "graph-select-all");
		expect(selectAllScope).toBeDefined();
		expect((selectAllScope?.enabled as () => boolean)()).toBe(true);
		const binding = (selectAllScope?.bindings as Array<Record<string, unknown>>)[0];
		expect(binding).toMatchObject({ key: "mod+a", when: "not-editable" });

		act(() => {
			(binding?.run as (event: KeyboardEvent) => void)({} as KeyboardEvent);
		});

		expect(flowNodes.map((node) => ({ id: node.id, selected: node.selected }))).toEqual([
			{ id: "first", selected: true },
			{ id: "locked", selected: true },
		]);
		await waitFor(() => expect(onSelectedNodeIdsChange).toHaveBeenLastCalledWith(["first", "locked"]));

		rects.mockReturnValue([] as unknown as DOMRectList);
		expect((selectAllScope?.enabled as () => boolean)()).toBe(false);
	});

	it("registers scoped undo and redo shortcuts outside editable fields", () => {
		const project = createContentProject("C:\\project");
		const onUndo = vi.fn(async () => undefined);
		const onRedo = vi.fn(async () => undefined);
		render(
			<GraphWorkspace
				project={project}
				assetPreviewUrls={new Map()}
				models={[]}
				onDispatch={async () => undefined}
				history={{ canUndo: true, canRedo: true }}
				onUndo={onUndo}
				onRedo={onRedo}
				onRunNode={async () => undefined}
				onImportAssets={async () => undefined}
				onImportReferences={async () => undefined}
				onSelectedNodeIdsChange={() => undefined}
				onOpenSettings={() => undefined}
			/>,
		);

		const historyScope = shortcutScopeCapture.options.find((options) => options.id === "graph-history");
		expect(historyScope).toBeDefined();
		const bindings = historyScope?.bindings as Array<Record<string, unknown>>;
		expect(bindings.map(({ key, when }) => ({ key, when }))).toEqual([
			{ key: "mod+z", when: "not-editable" },
			{ key: "mod+shift+z", when: "not-editable" },
			{ key: "mod+y", when: "not-editable" },
		]);
		(bindings[0]?.run as (event: KeyboardEvent) => void)({} as KeyboardEvent);
		(bindings[1]?.run as (event: KeyboardEvent) => void)({} as KeyboardEvent);
		expect(onUndo).toHaveBeenCalledOnce();
		expect(onRedo).toHaveBeenCalledOnce();
	});

	it("commits box selection once after the drag instead of rebuilding nodes on every move", async () => {
		const project = createContentProject("C:\\project");
		project.graph.nodes = [
			{ id: "first", kind: "prompt", position: { x: 0, y: 0 }, status: "idle", data: {} },
			{ id: "second", kind: "image-generator", position: { x: 400, y: 0 }, status: "idle", data: {} },
		];
		const onSelectedNodeIdsChange = vi.fn();
		render(
			<GraphWorkspace
				project={project}
				assetPreviewUrls={new Map()}
				models={[]}
				onDispatch={async () => undefined}
				onRunNode={async () => undefined}
				onImportAssets={async () => undefined}
				onImportReferences={async () => undefined}
				onSelectedNodeIdsChange={onSelectedNodeIdsChange}
				onOpenSettings={() => undefined}
			/>,
		);

		let flowNodes = [
			{ id: "first", selected: false },
			{ id: "second", selected: false },
		];
		const setNodes = vi.fn();
		const setEdges = vi.fn();
		act(() => {
			(reactFlowCapture.props?.onInit as (instance: Record<string, unknown>) => void)({
				setNodes,
				setEdges,
				getNodes: () => flowNodes,
				fitView: vi.fn(),
				setViewport: vi.fn(),
			});
		});
		await waitFor(() => expect(onSelectedNodeIdsChange).toHaveBeenCalledWith([]));
		onSelectedNodeIdsChange.mockClear();
		setNodes.mockClear();
		setEdges.mockClear();
		const defaultNodes = reactFlowCapture.props?.defaultNodes;

		act(() => {
			(reactFlowCapture.props?.onSelectionStart as () => void)();
			(reactFlowCapture.props?.onSelectionChange as (selection: Record<string, unknown>) => void)({
				nodes: [{ id: "first" }],
			});
			(reactFlowCapture.props?.onSelectionChange as (selection: Record<string, unknown>) => void)({
				nodes: [{ id: "first" }, { id: "second" }],
			});
		});

		expect(onSelectedNodeIdsChange).not.toHaveBeenCalled();
		expect(setNodes).not.toHaveBeenCalled();
		expect(setEdges).not.toHaveBeenCalled();
		expect(reactFlowCapture.props?.defaultNodes).toBe(defaultNodes);

		flowNodes = [
			{ id: "first", selected: true },
			{ id: "second", selected: true },
		];
		act(() => {
			(reactFlowCapture.props?.onSelectionEnd as () => void)();
		});

		await waitFor(() => expect(onSelectedNodeIdsChange).toHaveBeenCalledTimes(1));
		expect(onSelectedNodeIdsChange).toHaveBeenLastCalledWith(["first", "second"]);
		expect(setNodes).not.toHaveBeenCalled();
		expect(setEdges).toHaveBeenCalledTimes(1);
	});

	it("coalesces alignment-guide work to one calculation per animation frame", () => {
		const project = createContentProject("C:\\project");
		project.graph.nodes = [
			{ id: "active", kind: "prompt", position: { x: 0, y: 0 }, width: 100, height: 80, status: "idle", data: {} },
			{ id: "target", kind: "prompt", position: { x: 100, y: 100 }, width: 100, height: 80, status: "idle", data: {} },
		];
		const scheduledFrames = new Map<number, FrameRequestCallback>();
		let nextFrameId = 0;
		const requestFrame = vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
			const frameId = ++nextFrameId;
			scheduledFrames.set(frameId, callback);
			return frameId;
		});
		const cancelFrame = vi.spyOn(window, "cancelAnimationFrame").mockImplementation((frameId) => {
			scheduledFrames.delete(frameId);
		});
		const onDispatch = vi.fn(async () => undefined);

		render(
			<GraphWorkspace
				project={project}
				assetPreviewUrls={new Map()}
				models={[]}
				onDispatch={onDispatch}
				onRunNode={async () => undefined}
				onImportAssets={async () => undefined}
				onImportReferences={async () => undefined}
				onSelectedNodeIdsChange={() => undefined}
				onOpenSettings={() => undefined}
			/>,
		);

		const flowNodes = [
			{ id: "active", position: { x: 102, y: 18 }, width: 100, height: 80, data: { kind: "prompt", nodeData: {} } },
			{ id: "target", position: { x: 100, y: 100 }, width: 100, height: 80, data: { kind: "prompt", nodeData: {} } },
		];
		const getNodes = vi.fn(() => flowNodes);
		act(() => {
			(reactFlowCapture.props?.onInit as (instance: Record<string, unknown>) => void)({
				setNodes: vi.fn(),
				setEdges: vi.fn(),
				getNodes,
				getZoom: () => 1,
				fitView: vi.fn(),
				setViewport: vi.fn(),
			});
		});
		getNodes.mockClear();

		act(() => {
			(reactFlowCapture.props?.onNodeDrag as (event: unknown, node: unknown) => void)({}, flowNodes[0]);
			(reactFlowCapture.props?.onNodeDrag as (event: unknown, node: unknown) => void)({}, flowNodes[0]);
			(reactFlowCapture.props?.onNodeDrag as (event: unknown, node: unknown) => void)({}, flowNodes[0]);
		});

		expect(requestFrame).toHaveBeenCalledTimes(1);
		expect(getNodes).not.toHaveBeenCalled();
		expect(alignmentGuidesCapture.update).not.toHaveBeenCalled();

		const frame = scheduledFrames.values().next().value;
		expect(frame).toBeTypeOf("function");
		act(() => frame?.(0));

		expect(getNodes).toHaveBeenCalledTimes(1);
		expect(alignmentGuidesCapture.update).toHaveBeenCalledTimes(1);
		expect(alignmentGuidesCapture.update).toHaveBeenCalledWith({
			vertical: { x: 100, top: 18, bottom: 180 },
			horizontal: { y: 100, left: 100, right: 202 },
		});

		act(() => {
			(reactFlowCapture.props?.onNodeDrag as (event: unknown, node: unknown) => void)({}, flowNodes[0]);
			(reactFlowCapture.props?.onNodeDragStop as (event: unknown, node: unknown, nodes: unknown[]) => void)(
				{},
				flowNodes[0],
				[flowNodes[0]],
			);
		});

		expect(cancelFrame).toHaveBeenCalledOnce();
		expect(alignmentGuidesCapture.clear).toHaveBeenCalledOnce();
	});

	it("marks the canvas stage as space-panning while the pan tool is active", () => {
		const visibleRects = [{ width: 900, height: 600 }] as unknown as DOMRectList;
		const rects = vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue(visibleRects);
		const onDispatch = vi.fn(async () => undefined);
		const { container } = render(
			<GraphWorkspace
				project={createContentProject("C:\\project")}
				assetPreviewUrls={new Map()}
				models={[]}
				onDispatch={onDispatch}
				onRunNode={async () => undefined}
				onImportAssets={async () => undefined}
				onImportReferences={async () => undefined}
				onSelectedNodeIdsChange={() => undefined}
				onOpenSettings={() => undefined}
			/>,
		);

		const flow = container.querySelector(".otv-flow-wrap") as HTMLElement;
		expect(flow.className).not.toContain("otv-space-panning");

		const toolScope = shortcutScopeCapture.options.find((options) => options.id === "graph-tools");
		const bindings = (toolScope?.bindings as Array<Record<string, unknown>>) ?? [];
		const panBinding = bindings.find((binding) => binding.key === "h");
		expect(panBinding).toBeDefined();
		act(() => {
			(panBinding?.run as (event: KeyboardEvent) => void)({} as KeyboardEvent);
		});
		expect((container.querySelector(".otv-flow-wrap") as HTMLElement).className).toContain("otv-space-panning");
		rects.mockRestore();
	});

	it("renders the multi-select toolbar in the workspace layer outside React Flow and clears selection", async () => {
		const project = createContentProject("C:\\project");
		project.graph.nodes = [
			{ id: "a", kind: "stage3d", position: { x: 0, y: 0 }, status: "idle", data: {} },
			{ id: "b", kind: "stage3d", position: { x: 260, y: 0 }, status: "idle", data: {} },
		];
		const onSelectedNodeIdsChange = vi.fn();
		const { container } = render(
			<GraphWorkspace
				project={project}
				assetPreviewUrls={new Map()}
				models={[]}
				onDispatch={async () => undefined}
				onRunNode={async () => undefined}
				onImportAssets={async () => undefined}
				onImportReferences={async () => undefined}
				onSelectedNodeIdsChange={onSelectedNodeIdsChange}
				onOpenSettings={() => undefined}
			/>,
		);

		const onSelectionChange = reactFlowCapture.props?.onSelectionChange as (selection: unknown) => void;
		expect(typeof onSelectionChange).toBe("function");

		act(() => {
			onSelectionChange({ nodes: [{ id: "a" }], edges: [] });
		});
		expect(screen.queryByTestId("selection-toolbar-mock")).toBeNull();
		expect(selectionToolbarCapture.props?.nodeIds).toEqual(["a"]);

		act(() => {
			onSelectionChange({ nodes: [{ id: "a" }, { id: "b" }], edges: [] });
		});
		const toolbar = container.querySelector(".otv-flow-wrap .otv-multiselect-bar") as HTMLElement;
		expect(toolbar).toBeTruthy();
		expect(toolbar.getAttribute("data-count")).toBe("2");
		expect(container.querySelector('[data-testid="react-flow-mock"] .otv-multiselect-bar')).toBeNull();
		expect(typeof selectionToolbarCapture.props?.onClearSelection).toBe("function");

		act(() => {
			(selectionToolbarCapture.props?.onClearSelection as () => void)();
		});
		await waitFor(() => expect(onSelectedNodeIdsChange).toHaveBeenLastCalledWith([]));
		await waitFor(() => expect(screen.queryByTestId("selection-toolbar-mock")).toBeNull());
	});

	it("tunes React Flow rendering for large graphs and toggles the box-selecting class", () => {
		const renderWorkspace = (project: ReturnType<typeof createContentProject>) =>
			render(
				<GraphWorkspace
					project={project}
					assetPreviewUrls={new Map()}
					models={[]}
					onDispatch={async () => undefined}
					onRunNode={async () => undefined}
					onImportAssets={async () => undefined}
					onImportReferences={async () => undefined}
					onSelectedNodeIdsChange={() => undefined}
					onOpenSettings={() => undefined}
				/>,
			);

		const small = renderWorkspace(createContentProject("C:\\project"));
		// Element virtualization is off: React Flow remounted heavy node cards on every pan/zoom step.
		// Off-screen subtrees are skipped through CSS content-visibility instead.
		expect(reactFlowCapture.props?.onlyRenderVisibleElements ?? false).toBe(false);
		expect(reactFlowCapture.props?.elevateNodesOnSelect).toBe(false);
		expect(reactFlowCapture.props?.elevateEdgesOnSelect).toBe(false);

		const flowWrap = small.container.querySelector(".otv-flow-wrap") as HTMLElement;
		act(() => {
			(reactFlowCapture.props?.onSelectionStart as (event: unknown) => void)({});
		});
		expect(flowWrap.className).toContain("is-box-selecting");
		act(() => {
			(reactFlowCapture.props?.onSelectionEnd as (event: unknown) => void)({});
		});
		expect(flowWrap.className).not.toContain("is-box-selecting");
		small.unmount();

		const bigProject = createContentProject("C:\\project");
		bigProject.graph.nodes = Array.from({ length: 25 }, (_, index) => ({
			id: `node-${index}`,
			kind: "prompt" as const,
			name: `Node ${index}`,
			position: { x: index * 20, y: 0 },
			status: "idle" as const,
			data: {},
		})) as never;
		renderWorkspace(bigProject);
		expect(reactFlowCapture.props?.onlyRenderVisibleElements ?? false).toBe(false);
	});

	const renderBase = (overrides: Record<string, unknown> = {}) => {
		const project = (overrides.project as ReturnType<typeof createContentProject> | undefined) ?? createContentProject("C:\\\\project");
		const onDispatch = (overrides.onDispatch as ((commands: readonly unknown[], history?: unknown) => Promise<void>) | undefined) ??
			vi.fn(async () => undefined);
		const onRunNode = (overrides.onRunNode as ((nodeId: string) => Promise<void>) | undefined) ?? vi.fn(async () => undefined);
		const result = render(
			<GraphWorkspace
				project={project}
				assetPreviewUrls={new Map()}
				models={[]}
				onDispatch={onDispatch}
				onRunNode={onRunNode}
				onImportAssets={async () => undefined}
				onImportReferences={async () => undefined}
				onSelectedNodeIdsChange={() => undefined}
				onOpenSettings={() => undefined}
				{...overrides}
			/>,
		);
		return { ...result, project, onDispatch, onRunNode };
	};

	it("drives the canvas left offset from structured drawer layout and storyboard mode", () => {
		const { container } = renderBase();
		const shifted = () => container.querySelector('[style*="margin-left"]') as HTMLElement;
		expect(shifted().style.marginLeft).toBe("var(--otv-rail-w)");

		act(() => {
			(overlayCapture.props?.onSidePanelLayoutChange as (layout: unknown) => void)({
				open: true,
				pinned: false,
				expanded: false,
			});
		});
		expect(shifted().style.marginLeft).toBe("var(--otv-rail-w)");

		act(() => {
			(overlayCapture.props?.onSidePanelLayoutChange as (layout: unknown) => void)({
				open: true,
				pinned: true,
				expanded: false,
			});
		});
		expect(shifted().style.marginLeft).toContain("var(--otv-drawer-w)");

		act(() => {
			(overlayCapture.props?.onSidePanelLayoutChange as (layout: unknown) => void)({
				open: true,
				pinned: true,
				expanded: true,
			});
		});
		expect(shifted().style.marginLeft).toContain("var(--otv-drawer-expanded-w, 540px)");

		fireEvent.click(screen.getByTestId("canvas-dock-view-trigger"));
		fireEvent.click(screen.getByTestId("canvas-view-storyboard"));
		expect(shifted().style.marginLeft).toBe("0px");
	});

	it("places newly created nodes at the requested center without node-count drift", async () => {
		const project = createContentProject("C:\\\\project");
		project.graph.nodes = Array.from({ length: 20 }, (_, index) => ({
			id: `existing-${index}`,
			kind: "prompt" as const,
			name: `Node ${index}`,
			position: { x: index * 10, y: 0 },
			status: "idle" as const,
			data: {},
		})) as never;
		const onDispatch = vi.fn(async () => undefined);
		renderBase({ project, onDispatch });
		act(() => {
			(overlayCapture.props?.onAddNode as (kind: string, center?: { x: number; y: number }) => void)(
				"image-generator",
				{ x: 1000, y: 800 },
			);
		});
		expect(onDispatch).toHaveBeenCalledTimes(1);
		const commands = onDispatch.mock.calls[0] as unknown as [Array<{ type: string; node: { position: { x: number; y: number } } }>];
		expect(commands[0][0]?.type).toBe("node.add");
		// Empty image-generator uses the compact empty size 420x263 for centering.
		expect(commands[0][0]?.node.position).toEqual({ x: 790, y: 668.5 });
	});

	it("blocks UI delete paths for locked nodes while keeping unlocked deletes", () => {
		const project = createContentProject("C:\\\\project");
		project.graph.nodes = [
			{ id: "locked", kind: "prompt", position: { x: 0, y: 0 }, locked: true, status: "idle", data: {} },
			{ id: "free", kind: "prompt", position: { x: 200, y: 0 }, status: "idle", data: {} },
		];
		const onDispatch = vi.fn(async () => undefined);
		renderBase({ project, onDispatch });

		act(() => {
			(overlayCapture.props?.onDeleteNode as (nodeId: string) => void)("locked");
		});
		expect(onDispatch).not.toHaveBeenCalled();

		act(() => {
			(overlayCapture.props?.onDeleteNode as (nodeId: string) => void)("free");
		});
		expect(onDispatch).toHaveBeenCalledWith([{ type: "node.delete", nodeId: "free" }]);
	});

	it("branches nodes from the context menu and opens branch comparison from the project menu", async () => {
		const project = createContentProject("C:\\\\project");
		project.graph.nodes = [
			{
				id: "director",
				kind: "director",
				position: { x: 0, y: 0 },
				status: "idle",
				data: {
					scriptShots: [
						{
							id: "shot-1",
							index: 1,
							title: "重逢",
							scene: "street",
							visualPrompt: "雨夜",
							durationSec: 5,
							imageNodeId: "img-current",
							videoNodeId: "vid-current",
						},
					],
				},
			},
			{ id: "img-current", kind: "image-generator", position: { x: 200, y: 0 }, status: "idle", data: {} },
			{ id: "vid-current", kind: "video-generator", position: { x: 400, y: 0 }, status: "idle", data: {} },
			{ id: "img-other", kind: "image-generator", position: { x: 200, y: 400 }, status: "idle", data: {} },
		] as never;
		project.graph.edges = [
			{ id: "e1", source: "director", target: "img-current" },
			{ id: "e2", source: "img-current", target: "vid-current" },
			{ id: "e3", source: "director", target: "img-other" },
		];
		const onDispatch = vi.fn(async () => undefined);
		renderBase({ project, onDispatch });

		await act(async () => {
			(overlayCapture.props?.onBranchNode as (nodeId: string) => void)("img-current");
			await Promise.resolve();
		});
		expect(onDispatch).toHaveBeenCalledWith([
			expect.objectContaining({ type: "node.branch", nodeId: "img-current" }),
		]);

		expect(projectMenuCapture.props?.branchCompareSummary).toEqual({ current: 2, other: 1 });
		act(() => {
			(projectMenuCapture.props?.onOpenBranchCompare as () => void)();
		});
		expect(screen.getByTestId("branch-compare-dialog")).toBeTruthy();
		expect(screen.getByTestId("branch-compare-node-img-other")).toBeTruthy();
	});

	it("clamps the context menu using its actual 228px width", () => {
		const rectSpy = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
			left: 0,
			top: 0,
			width: 500,
			height: 400,
			right: 500,
			bottom: 400,
			x: 0,
			y: 0,
			toJSON: () => ({}),
		} as DOMRect);
		try {
			renderBase();
			act(() => {
				(reactFlowCapture.props?.onNodeContextMenu as (event: unknown, node: { id: string }) => void)(
					{ preventDefault: () => undefined, clientX: 490, clientY: 390 },
					{ id: "n1" },
				);
			});
			expect(overlayCapture.props?.contextMenu).toEqual({
				type: "node",
				nodeId: "n1",
				left: 264,
				top: 260,
			});
		} finally {
			rectSpy.mockRestore();
		}
	});

	it("runs selected nodes sequentially from the multi-select toolbar", async () => {
		const project = createContentProject("C:\\\\project");
		project.graph.nodes = [
			{ id: "a", kind: "prompt", position: { x: 0, y: 0 }, status: "idle", data: {} },
			{ id: "b", kind: "image-generator", position: { x: 400, y: 0 }, status: "idle", data: {} },
		];
		const order: string[] = [];
		const onRunNode = vi.fn(async (nodeId: string) => {
			order.push(nodeId);
		});
		renderBase({ project, onRunNode });
		act(() => {
			(reactFlowCapture.props?.onSelectionChange as (selection: unknown) => void)({
				nodes: [{ id: "a" }, { id: "b" }],
			});
		});
		await act(async () => {
			(selectionToolbarCapture.props?.onRunSelected as () => void)();
			await Promise.resolve();
			await Promise.resolve();
		});
		expect(order).toEqual(["a", "b"]);
	});

	it("wires run-disabled reasons into the bottom bar", () => {
		const emptyRunProject = createContentProject("C:\\\\project");
		emptyRunProject.graph.nodes = [
			{ id: "p", kind: "prompt", position: { x: 0, y: 0 }, status: "idle", data: { prompt: "hello" } },
		];
		const first = renderBase({ project: emptyRunProject, onRunAll: vi.fn() });
		const disabledRun = screen.getByTestId("canvas-run-all-btn") as HTMLButtonElement;
		expect(disabledRun.disabled).toBe(true);
		expect(disabledRun.getAttribute("title")).toBe("error.noRunnableNodes");
		expect(screen.getByRole("status").textContent).toBe("error.noRunnableNodes");
		expect(screen.getByRole("status").className).toContain("otv-icon-tooltip");
		first.unmount();

		const runnableProject = createContentProject("C:\\\\project");
		runnableProject.graph.nodes = [
			{
				id: "g",
				kind: "image-generator",
				position: { x: 0, y: 0 },
				status: "idle",
				data: { prompt: "a cat" },
			},
		];
		renderBase({ project: runnableProject, onRunAll: vi.fn() });
		expect((screen.getByTestId("canvas-run-all-btn") as HTMLButtonElement).disabled).toBe(false);
	});

	it("enables run-all for director output fallback and drops user material presets", async () => {
		const directorOutputProject = createContentProject("C:\\\\project");
		directorOutputProject.graph.nodes = [
			{
				id: "director",
				kind: "director",
				position: { x: 0, y: 0 },
				status: "idle",
				data: { prompt: "", outputText: "已拆解的分镜" },
			},
		];
		renderBase({ project: directorOutputProject, onRunAll: vi.fn() });
		expect((screen.getByTestId("canvas-run-all-btn") as HTMLButtonElement).disabled).toBe(false);
	});

	it("creates a prompt node when dropping a user material preset", async () => {
		localStorage.setItem(
			"astravia.content.materialPresets",
			JSON.stringify([
				{
					id: "user-custom",
					category: "style",
					name: "自定义风格",
					description: "desc",
					promptSnippet: "custom style snippet",
					tags: ["custom"],
				},
			]),
		);
		try {
			const onDispatch = vi.fn(async () => undefined);
			const view = render(
				<GraphWorkspace
					project={createContentProject("C:\\\\project")}
					assetPreviewUrls={new Map()}
					models={[]}
					onDispatch={onDispatch}
					onRunNode={async () => undefined}
					onImportAssets={async () => undefined}
					onImportReferences={async () => undefined}
					onSelectedNodeIdsChange={() => undefined}
					onOpenSettings={() => undefined}
				/>,
			);
			act(() => {
				(reactFlowCapture.props?.onInit as (instance: Record<string, unknown>) => void)({
					setNodes: vi.fn(),
					setEdges: vi.fn(),
					fitView: vi.fn(),
					setViewport: vi.fn(),
					screenToFlowPosition: ({ x, y }: { x: number; y: number }) => ({ x: x - 100, y: y - 50 }),
					getNodes: () => [],
				});
			});
			const flow = view.container.querySelector(".otv-flow-wrap") as HTMLElement;
			const dataTransfer = {
				types: ["application/x-astravia-material-preset"],
				getData: (type: string) => (type === "application/x-astravia-material-preset" ? "user-custom" : ""),
			};
			const dropEvent = createEvent.drop(flow, { dataTransfer });
			Object.defineProperty(dropEvent, "clientX", { value: 400 });
			Object.defineProperty(dropEvent, "clientY", { value: 300 });
			fireEvent(flow, dropEvent);
			await waitFor(() => expect(onDispatch).toHaveBeenCalledTimes(1));
			const commands = (onDispatch.mock.calls[0] as unknown[])[0] as Array<{
				type: string;
				node: { data?: { prompt?: string } };
			}>;
			expect(commands[0]?.type).toBe("node.add");
			expect(commands[0]?.node.data?.prompt).toContain("custom style snippet");
		} finally {
			localStorage.removeItem("astravia.content.materialPresets");
		}
	});

	it("keeps empty media node sizes on aspect-ratio changes without marking manual size", async () => {
		const project = createContentProject("C:\\\\project");
		project.graph.nodes = [
			{
				id: "img",
				kind: "image-generator",
				position: { x: 100, y: 50 },
				width: 420,
				height: 263,
				status: "idle",
				data: { aspectRatio: "1:1" },
			},
		];
		const onDispatch = vi.fn(async () => undefined);
		renderBase({ project, onDispatch });
		const flowNode = (reactFlowCapture.props?.defaultNodes as Array<{ data: { nodeData: Record<string, unknown>; onUpdate: (data: unknown) => Promise<void> } }>)[0]!;
		await act(async () => {
			await flowNode.data.onUpdate({ ...flowNode.data.nodeData, aspectRatio: "16:9" });
		});
		const commands = onDispatch.mock.calls[0] as unknown as [Array<{ type: string; automatic?: boolean }>];
		expect(commands[0].map((command) => command.type)).toEqual(["node.update"]);
	});

	it("resizes non-empty media nodes with automatic flag and keeps manual sizes", async () => {
		const project = createContentProject("C:\\\\project");
		project.graph.nodes = [
			{
				id: "img",
				kind: "image-generator",
				position: { x: 100, y: 50 },
				width: 280,
				height: 280,
				status: "idle",
				data: { aspectRatio: "1:1", assetId: "a1" },
			},
		];
		const onDispatch = vi.fn(async () => undefined);
		const first = renderBase({ project, onDispatch });
		const flowNode = (reactFlowCapture.props?.defaultNodes as Array<{ data: { nodeData: Record<string, unknown>; onUpdate: (data: unknown) => Promise<void> } }>)[0]!;
		await act(async () => {
			await flowNode.data.onUpdate({ ...flowNode.data.nodeData, aspectRatio: "16:9" });
		});
		const commands = onDispatch.mock.calls[0] as unknown as [Array<Record<string, unknown>>];
		expect(commands[0][1]).toMatchObject({
			type: "node.resize",
			nodeId: "img",
			width: 344,
			height: 194,
			automatic: true,
			position: { x: 68, y: 93 },
		});
		first.unmount();

		const manualProject = createContentProject("C:\\\\project");
		manualProject.graph.nodes = [
			{
				id: "img",
				kind: "image-generator",
				position: { x: 100, y: 50 },
				width: 500,
				height: 400,
				manualSize: true,
				status: "idle",
				data: { aspectRatio: "1:1", assetId: "a1" },
			},
		];
		const secondDispatch = vi.fn(async () => undefined);
		renderBase({ project: manualProject, onDispatch: secondDispatch });
		const manualNode = (reactFlowCapture.props?.defaultNodes as Array<{ data: { nodeData: Record<string, unknown>; onUpdate: (data: unknown) => Promise<void> } }>)[0]!;
		await act(async () => {
			await manualNode.data.onUpdate({ ...manualNode.data.nodeData, aspectRatio: "16:9" });
		});
		const manualCommands = secondDispatch.mock.calls[0] as unknown as [Array<{ type: string }>];
		expect(manualCommands[0].map((command) => command.type)).toEqual(["node.update"]);
	});

	it("prefers restoring the last interactive story over opening the studio hub", () => {
		const onOpenInteractiveLast = vi.fn();
		const onOpenStudioPage = vi.fn();
		renderBase({ onOpenInteractiveLast, onOpenStudioPage });
		fireEvent.click(screen.getByTestId("canvas-dock-view-trigger"));
		fireEvent.click(screen.getByTestId("canvas-view-interactive"));
		expect(onOpenInteractiveLast).toHaveBeenCalledOnce();
		expect(onOpenStudioPage).not.toHaveBeenCalled();
	});

	it("drops stale auto-resize callbacks after the node left the project", async () => {
		const project = createContentProject("C:\\\\project");
		project.graph.nodes = [
			{ id: "prompt", kind: "prompt", position: { x: 0, y: 0 }, status: "idle", data: {} },
		];
		const onDispatch = vi.fn(async () => undefined);
		const baseProps = {
			assetPreviewUrls: new Map(),
			models: [],
			onDispatch,
			onRunNode: async () => undefined,
			onImportAssets: async () => undefined,
			onImportReferences: async () => undefined,
			onSelectedNodeIdsChange: () => undefined,
			onOpenSettings: () => undefined,
		};
		const view = render(<GraphWorkspace {...baseProps} project={project} />);
		const resizeHeight = (reactFlowCapture.props?.defaultNodes as Array<{ data: { onAutoResizeHeight?: (h: number) => void } }>)[0]?.data.onAutoResizeHeight;
		expect(resizeHeight).toBeTypeOf("function");
		const emptyProject = { ...project, graph: { nodes: [], edges: [] } };
		view.rerender(<GraphWorkspace {...baseProps} project={emptyProject} />);
		act(() => {
			resizeHeight?.(420);
		});
		expect(onDispatch).not.toHaveBeenCalled();
	});

	it("pans the canvas with a single-finger touch drag", async () => {
		const setViewport = vi.fn().mockResolvedValue(true);
		const { container } = render(
			<GraphWorkspace
				project={createContentProject("C:\\\\project")}
				assetPreviewUrls={new Map()}
				models={[]}
				onDispatch={async () => undefined}
				onRunNode={async () => undefined}
				onImportAssets={async () => undefined}
				onImportReferences={async () => undefined}
				onSelectedNodeIdsChange={() => undefined}
				onOpenSettings={() => undefined}
			/>,
		);
		(reactFlowCapture.props?.onInit as (instance: Record<string, unknown>) => void)({
			setNodes: vi.fn(),
			setEdges: vi.fn(),
			setViewport,
			getViewport: () => ({ x: 5, y: 6, zoom: 1.25 }),
			fitView: vi.fn().mockResolvedValue(true),
		});
		const flow = container.querySelector(".content-creation-flow") as HTMLElement;
		const pointer = (type: string, init: Record<string, unknown>) => {
			const event = new Event(type, { bubbles: true, cancelable: true });
			Object.assign(event, init);
			return event;
		};
		flow.dispatchEvent(
			pointer("pointerdown", { pointerType: "touch", isPrimary: true, button: 0, pointerId: 9, clientX: 100, clientY: 100 }),
		);
		flow.dispatchEvent(
			pointer("pointermove", { pointerType: "touch", isPrimary: true, button: 0, pointerId: 9, clientX: 140, clientY: 120 }),
		);
		await new Promise((resolve) => setTimeout(resolve, 32));
		expect(setViewport).toHaveBeenCalledWith({ x: 45, y: 26, zoom: 1.25 });
		window.dispatchEvent(pointer("pointerup", { pointerId: 9 }));
	});

	it("classifies generated, local and remote assets for the asset drawer", () => {
		const project = createContentProject("C:\\\\project");
		project.assets = [
			{ id: "g", kind: "image", name: "generated.png", mimeType: "image/png", filePath: "output/generated.png", createdAt: "" },
			{ id: "l", kind: "image", name: "local.png", mimeType: "image/png", blobId: "blob-local", createdAt: "" },
			{ id: "r", kind: "image", name: "remote.png", mimeType: "image/png", remoteUrl: "https://cdn.example/remote.png", createdAt: "" },
		];
		renderBase({ project });
		const assets = overlayCapture.props?.assets as Array<{ id: string; source: string; path?: string }>;
		expect(assets.find((asset) => asset.id === "g")).toMatchObject({ source: "generated", path: "output/generated.png" });
		expect(assets.find((asset) => asset.id === "l")).toMatchObject({ source: "local" });
		expect(assets.find((asset) => asset.id === "r")).toMatchObject({ source: "local" });
	});
});

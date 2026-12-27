// @vitest-environment jsdom

import { cleanup, createEvent, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GraphOverlayLayer } from "../src/canvas/GraphOverlayLayer";
import { CONTENT_ASSET_DRAG_MIME } from "../src/canvas/asset-drag";

const localeState = vi.hoisted(() => ({ locale: "zh" as string | undefined }));

vi.mock("@astravia-org/plugin-sdk", () => ({
	useTranslation: () => ({ t: (key: string) => key, locale: localeState.locale }),
}));

afterEach(() => {
	localeState.locale = "zh";
	localStorage.clear();
});

vi.mock("../src/canvas/CanvasDock", () => ({ CanvasDock: () => null }));
vi.mock("../src/canvas/ConnectionCreateMenu", () => ({ ConnectionCreateMenu: () => null }));
vi.mock("../src/canvas/CanvasContextMenu", () => ({
	EdgeCanvasContextMenu: () => null,
	NodeCanvasContextMenu: () => null,
}));
vi.mock("../src/canvas/NodeLibrary", () => ({
	CanvasCreateMenu: () => null,
	EmptyCanvasStarter: ({ onOpenAssets }: { onOpenAssets?: () => void }) => (
		<button type="button" data-testid="empty-open-assets" onClick={() => onOpenAssets?.()}>
			empty
		</button>
	),
	NodeDefinitionGrid: ({ compact }: { compact?: boolean }) => (
		<div data-testid="node-grid">{compact ? "compact" : "full"}</div>
	),
}));

function renderOverlay(overrides: Record<string, unknown> = {}) {
	const props = {
		activeTool: "select" as const,
		nodeCount: 2,
		nodes: [
			{ id: "n1", name: "Prompt", kind: "prompt" as const, status: "idle" as const },
			{ id: "n2", name: "Image", kind: "image-generator" as const, status: "running" as const },
		],
		assets: [{ id: "a1", name: "clip", kind: "video", source: "generated" as const }],
		canvasMenu: null,
		pendingMenu: null,
		contextMenu: null,
		contextNodeLocked: false,
		canUndo: false,
		canRedo: false,
		onUndo: vi.fn(),
		onRedo: vi.fn(),
		onAddNode: vi.fn(),
		onToolChange: vi.fn(),
		onCreateConnectedNode: vi.fn(),
		onOpenSettings: vi.fn(),
		onCloseCanvasMenu: vi.fn(),
		onClosePendingMenu: vi.fn(),
		onDuplicateNode: vi.fn(),
		onToggleNodeLock: vi.fn(),
		onDeleteNode: vi.fn(),
		onDeleteEdge: vi.fn(),
		onCloseContextMenu: vi.fn(),
		...overrides,
	};
	render(<GraphOverlayLayer {...props} />);
	return props;
}

describe("GraphOverlayLayer left rail and floating drawer shell", () => {
	afterEach(cleanup);

	it("renders the rail structure and toggles a drawer", () => {
		renderOverlay();

		const rail = screen.getByTestId("canvas-rail");
		expect(rail.className).toContain("cc-rail");
		expect(screen.getByTestId("rail-btn-nodes").className).toContain("cc-rail-btn");
		expect(screen.queryByTestId("canvas-drawer")).toBeNull();

		fireEvent.click(screen.getByTestId("rail-btn-nodes"));
		const drawer = screen.getByTestId("canvas-drawer");
		expect(drawer.className).toContain("cc-drawer");
		expect(drawer.className).toContain("cc-drawer-floating");
		expect(screen.getByTestId("canvas-drawer-count").textContent).toBe("2");
		expect(screen.getByText("Prompt")).toBeTruthy();
		const chips = Array.from(drawer.querySelectorAll(".cc-chip"));
		expect(chips.some((chip) => chip.innerHTML.includes("icon-[lucide--square]"))).toBe(false);
		expect(chips.some((chip) => chip.innerHTML.includes("icon-[lucide--message-circle]"))).toBe(true);
		expect(chips.some((chip) => chip.innerHTML.includes("icon-[lucide--image]"))).toBe(true);

		fireEvent.click(screen.getByTestId("rail-btn-nodes"));
		expect(screen.queryByTestId("canvas-drawer")).toBeNull();
	});

	it("opens the add drawer with the compact node grid and all-tools with workflow tools", () => {
		const onRunAllTool = vi.fn();
		const onOpenStudioPage = vi.fn();
		renderOverlay({ onRunAllTool, onOpenStudioPage });

		fireEvent.click(screen.getByTestId("rail-btn-add"));
		expect(screen.getByTestId("node-grid").textContent).toBe("compact");
		fireEvent.click(screen.getByTestId("canvas-drawer-close"));
		expect(screen.queryByTestId("canvas-drawer")).toBeNull();

		fireEvent.click(screen.getByTestId("rail-btn-all"));
		expect(screen.queryByTestId("node-grid")).toBeNull();
		expect(screen.getByTestId("all-tool-editor-workbench")).toBeTruthy();
		expect(screen.getByTestId("all-tool-short-drama")).toBeTruthy();
		fireEvent.click(screen.getByTestId("all-tool-short-drama"));
		expect(onRunAllTool).toHaveBeenCalledWith("short-drama");
		expect(screen.queryByTestId("canvas-drawer")).toBeNull();

		fireEvent.click(screen.getByTestId("rail-btn-all"));
		fireEvent.click(screen.getByTestId("all-tool-template-library"));
		expect(onOpenStudioPage).toHaveBeenCalledWith("templates");
	});

	it("filters all-tools by the search query", () => {
		renderOverlay();
		fireEvent.click(screen.getByTestId("rail-btn-all"));
		const search = screen.getByLabelText("canvas.tools.searchPlaceholder");
		fireEvent.change(search, { target: { value: "upscale" } });
		expect(screen.getByTestId("all-tool-upscale")).toBeTruthy();
		expect(screen.queryByTestId("all-tool-short-drama")).toBeNull();
		fireEvent.change(search, { target: { value: "zzzz-no-match" } });
		expect(screen.getByText("canvas.tools.empty")).toBeTruthy();
	});

	it("closes the drawer on Escape and outside pointerdown", () => {
		renderOverlay();

		fireEvent.click(screen.getByTestId("rail-btn-assets"));
		expect(screen.getByTestId("canvas-drawer")).toBeTruthy();
		fireEvent.keyDown(document, { key: "Escape" });
		expect(screen.queryByTestId("canvas-drawer")).toBeNull();

		fireEvent.click(screen.getByTestId("rail-btn-materials"));
		expect(screen.getByTestId("canvas-drawer")).toBeTruthy();
		fireEvent.pointerDown(document.body);
		expect(screen.queryByTestId("canvas-drawer")).toBeNull();
	});

	it("switches between drawers and reports side-panel open state", () => {
		const onSidePanelOpenChange = vi.fn();
		renderOverlay({ onSidePanelOpenChange });

		fireEvent.click(screen.getByTestId("rail-btn-nodes"));
		expect(onSidePanelOpenChange).toHaveBeenLastCalledWith(true);
		expect(screen.getByRole("heading", { level: 3 }).textContent).toBe("canvas.rail.nodes");

		fireEvent.click(screen.getByTestId("rail-btn-materials"));
		expect(screen.getByTestId("canvas-drawer")).toBeTruthy();
		expect(screen.getByRole("heading", { level: 3 }).textContent).toBe("canvas.rail.materialSquare");

		fireEvent.keyDown(document, { key: "Escape" });
		expect(screen.queryByTestId("canvas-drawer")).toBeNull();
		expect(onSidePanelOpenChange).toHaveBeenLastCalledWith(false);
	});

	it("does not close a drawer on Escape while a popover is open", () => {
		renderOverlay();

		fireEvent.click(screen.getByTestId("rail-btn-nodes"));
		const popover = document.createElement("div");
		popover.className = "cc-popover";
		document.body.appendChild(popover);
		fireEvent.keyDown(document, { key: "Escape" });
		expect(screen.getByTestId("canvas-drawer")).toBeTruthy();
		popover.remove();
		fireEvent.keyDown(document, { key: "Escape" });
		expect(screen.queryByTestId("canvas-drawer")).toBeNull();
	});

	it("shows six material categories with icons and a visual for each card", () => {
		renderOverlay();

		fireEvent.click(screen.getByTestId("rail-btn-materials"));
		expect(screen.getByTestId("canvas-drawer")).toBeTruthy();

		for (const category of ["character", "style", "palette", "composition", "rhythm", "camera"]) {
			const tab = screen.getByTestId(`material-category-${category}`);
			expect(tab.querySelector("span")?.className).toContain("icon-[lucide--");
		}
		expect(screen.getByTestId("material-grid").querySelectorAll("img, svg").length).toBeGreaterThan(0);

		fireEvent.keyDown(screen.getByTestId("material-category-character").parentElement as HTMLElement, { key: "ArrowRight" });
		expect(screen.getByTestId("material-category-style").getAttribute("aria-selected")).toBe("true");
		fireEvent.keyDown(screen.getByTestId("material-category-style").parentElement as HTMLElement, { key: "End" });
		expect(screen.getByTestId("material-category-camera").getAttribute("aria-selected")).toBe("true");

		for (const category of ["palette", "composition", "rhythm", "camera"]) {
			fireEvent.click(screen.getByTestId(`material-category-${category}`));
			const cards = screen.getByTestId("material-grid").querySelectorAll(".cc-material-card");
			expect(cards.length).toBeGreaterThan(0);
			for (const card of cards) {
				expect(card.querySelector(".cc-material-visual-card img, .cc-material-visual-card svg")).toBeTruthy();
			}
		}
	});

	it("opens shortcuts and help dialogs from the rail and closes them", () => {
		renderOverlay();

		fireEvent.click(screen.getByTestId("rail-btn-shortcuts"));
		expect(screen.getByTestId("canvas-info-dialog")).toBeTruthy();
		fireEvent.keyDown(window, { key: "Escape" });
		expect(screen.queryByTestId("canvas-info-dialog")).toBeNull();

		fireEvent.click(screen.getByTestId("rail-btn-help"));
		expect(screen.getByTestId("canvas-info-dialog")).toBeTruthy();
		fireEvent.pointerDown(screen.getByTestId("canvas-info-backdrop"));
		expect(screen.queryByTestId("canvas-info-dialog")).toBeNull();
	});

	it("pins and expands the drawer from its header", () => {
		renderOverlay();

		fireEvent.click(screen.getByTestId("rail-btn-nodes"));
		expect(screen.getByTestId("canvas-drawer").getAttribute("data-drawer-mode")).toBe("floating");

		fireEvent.click(screen.getByTestId("canvas-drawer-expand"));
		expect(screen.getByTestId("canvas-drawer").className).toContain("cc-drawer-expanded");
		expect(localStorage.getItem("astravia.content.drawerExpanded")).toBe("true");

		fireEvent.click(screen.getByTestId("canvas-drawer-pin"));
		expect(screen.getByTestId("canvas-drawer").getAttribute("data-drawer-mode")).toBe("pinned");
		expect(localStorage.getItem("astravia.content.drawerPinned")).toBe("true");

		fireEvent.pointerDown(document.body);
		expect(screen.getByTestId("canvas-drawer")).toBeTruthy();
	});

	it("keeps the drawer open when the shortcuts dialog backdrop is clicked", () => {
		renderOverlay();

		fireEvent.click(screen.getByTestId("rail-btn-nodes"));
		expect(screen.getByTestId("canvas-drawer")).toBeTruthy();
		fireEvent.click(screen.getByTestId("rail-btn-shortcuts"));
		expect(screen.getByTestId("canvas-info-dialog")).toBeTruthy();
		fireEvent.pointerDown(screen.getByTestId("canvas-info-backdrop"));
		expect(screen.queryByTestId("canvas-info-dialog")).toBeNull();
		expect(screen.getByTestId("canvas-drawer")).toBeTruthy();
	});

	it("applies an English preset with its English name in en locale", () => {
		localeState.locale = "en";
		const onApplyMaterialPreset = vi.fn();
		renderOverlay({ onApplyMaterialPreset });

		fireEvent.click(screen.getByTestId("rail-btn-materials"));
		fireEvent.click(screen.getByTestId("material-card-char-linye-detective"));
		expect(onApplyMaterialPreset).toHaveBeenCalledOnce();
		expect(onApplyMaterialPreset.mock.calls[0]?.[0]?.name).toBe("Lin Ye · Neon Detective");
	});

	it("exposes material cards as draggable preset sources", () => {
		renderOverlay();

		fireEvent.click(screen.getByTestId("rail-btn-materials"));
		const card = screen.getByTestId("material-card-char-linye-detective");
		expect(card.getAttribute("draggable")).toBe("true");
		const setData = vi.fn();
		fireEvent.dragStart(card, { dataTransfer: { setData, effectAllowed: "none" } });
		expect(setData).toHaveBeenCalledWith("application/x-astravia-material-preset", "char-linye-detective");
	});

	it("routes the 3D and settings rail buttons", () => {
		const props = renderOverlay();

		fireEvent.click(screen.getByTestId("rail-btn-stage3d"));
		expect(props.onAddNode).toHaveBeenCalledWith("stage3d");

		fireEvent.click(screen.getByTestId("rail-btn-settings"));
		expect(props.onOpenSettings).toHaveBeenCalledOnce();
	});

	it("matches node list search against prompt text and model id", () => {
		renderOverlay({
			nodes: [
				{ id: "n1", name: "雨夜镜头", kind: "prompt" as const, status: "idle" as const, prompt: "blue-hour lighthouse" },
				{ id: "n2", name: "封面图", kind: "image-generator" as const, status: "idle" as const, prompt: "sunset", modelId: "provider/lighthouse-model" },
			],
		});
		fireEvent.click(screen.getByTestId("rail-btn-nodes"));
		const search = screen.getByPlaceholderText("canvas.rail.searchNodes");
		fireEvent.change(search, { target: { value: "lighthouse" } });
		expect(screen.getByText("雨夜镜头")).toBeTruthy();
		expect(screen.getByText("封面图")).toBeTruthy();
		fireEvent.change(search, { target: { value: "sunset" } });
		expect(screen.queryByText("雨夜镜头")).toBeNull();
		expect(screen.getByText("封面图")).toBeTruthy();
	});

	it("styles node and asset drawer filters as chips", () => {
		renderOverlay();

		fireEvent.click(screen.getByTestId("rail-btn-nodes"));
		const nodeChips = document.querySelectorAll(".cc-chip-rail .cc-chip");
		expect(nodeChips.length).toBeGreaterThanOrEqual(11);
		expect(screen.getByRole("button", { name: "canvas.rail.filterAll" }).className).toContain("active");
		// Every node kind is filterable from the sidebar, including script / stage3d / director.
		for (const kind of ["prompt", "script", "image-generator", "video-generator", "audio-generator", "stage3d", "editor", "director", "asset", "output"]) {
			expect(screen.getByRole("button", { name: `node.kind.${kind}` })).toBeTruthy();
		}

		fireEvent.click(screen.getByTestId("rail-btn-assets"));
		expect(document.querySelectorAll(".cc-chip-rail .cc-chip").length).toBeGreaterThan(0);
		expect(screen.getByRole("button", { name: "canvas.rail.filterAll" }).className).toContain("active");
	});

	it("adds assets to the canvas instead of the timeline and keeps selection actions", () => {
		const onAddAssetToCanvas = vi.fn();
		renderOverlay({
			assets: [
				{ id: "a1", name: "clip.mp4", kind: "video", source: "generated", previewUrl: "data:video/mp4;base64,AA==" },
				{ id: "a2", name: "cover.png", kind: "image", source: "local", previewUrl: "data:image/png;base64,AA==" },
			],
			onAddAssetToCanvas,
		});

		fireEvent.click(screen.getByTestId("rail-btn-assets"));
		expect(screen.queryByText("canvas.assets.addToTimeline")).toBeNull();
		expect(screen.getAllByTitle("canvas.assets.addToCanvas").length).toBe(2);

		fireEvent.click(screen.getAllByTitle("canvas.assets.addToCanvas")[0]);
		expect(onAddAssetToCanvas).toHaveBeenCalledWith("a1");

		fireEvent.click(screen.getByLabelText("canvas.assets.select · cover.png"));
		expect(screen.getByText("canvas.assets.selected")).toBeTruthy();
		fireEvent.click(screen.getByRole("button", { name: "canvas.assets.clear" }));
		expect(screen.queryByText("canvas.assets.selected")).toBeNull();
	});

	it("renders node thumbnails and run, duplicate, delete row actions", () => {
		const onRunNode = vi.fn();
		const onDuplicateNode = vi.fn();
		const onDeleteNode = vi.fn();
		renderOverlay({
			nodes: [
				{
					id: "n1",
					name: "雨夜镜头",
					kind: "image-generator" as const,
					status: "succeeded" as const,
					thumbUrl: "data:image/png;base64,AA==",
					assetKind: "image" as const,
				},
			],
			selectedNodeIds: ["n1"],
			onRunNode,
			onDuplicateNode,
			onDeleteNode,
		});

		fireEvent.click(screen.getByTestId("rail-btn-nodes"));
		expect(document.querySelector(".cc-node-thumb img")).toBeTruthy();
		expect(document.querySelector(".cc-list-row.active")).toBeTruthy();
		fireEvent.click(screen.getByTitle("canvas.nodes.run"));
		fireEvent.click(screen.getByTitle("canvas.nodes.duplicate"));
		fireEvent.click(screen.getByTitle("canvas.nodes.delete"));
		expect(onRunNode).toHaveBeenCalledWith("n1");
		expect(onDuplicateNode).toHaveBeenCalledWith("n1");
		expect(onDeleteNode).toHaveBeenCalledWith("n1");
	});

	it("opens the asset drawer on the local tab from the empty starter", () => {
		renderOverlay({ nodeCount: 0, nodes: [] });
		fireEvent.click(screen.getByTestId("rail-btn-assets"));
		fireEvent.click(screen.getByRole("button", { name: "canvas.assets.tab.generated" }));
		expect(screen.getByRole("button", { name: "canvas.assets.tab.generated" }).getAttribute("aria-pressed")).toBe("true");
		fireEvent.click(screen.getByTestId("canvas-drawer-close"));
		fireEvent.click(screen.getByTestId("empty-open-assets"));
		expect(screen.getByTestId("canvas-drawer")).toBeTruthy();
		expect(screen.getByRole("button", { name: "canvas.assets.tab.local" }).getAttribute("aria-pressed")).toBe("true");
	});

	it("hides the empty canvas starter while storyboard mode is active", () => {
		renderOverlay({ nodeCount: 0, nodes: [], storyboardActive: true });
		expect(screen.queryByTestId("empty-open-assets")).toBeNull();
		cleanup();
		renderOverlay({ nodeCount: 0, nodes: [], storyboardActive: false });
		expect(screen.getByTestId("empty-open-assets")).toBeTruthy();
	});

	it("disables deleting locked nodes from the node list drawer", () => {
		const onDeleteNode = vi.fn();
		renderOverlay({
			nodes: [{ id: "locked", name: "Locked node", kind: "prompt" as const, status: "idle" as const, locked: true }],
			onDeleteNode,
		});
		fireEvent.click(screen.getByTestId("rail-btn-nodes"));
		const deleteButton = screen.getByTitle("action.lockedNodeDeleteHint") as HTMLButtonElement;
		expect(deleteButton.disabled).toBe(true);
		fireEvent.click(deleteButton);
		expect(onDeleteNode).not.toHaveBeenCalled();
	});

	it("searches assets by path, drags previewable cards from the preview button and prunes hidden selections", () => {
		renderOverlay({
			assets: [
				{ id: "img", name: "cover.png", kind: "image", source: "generated", path: "output/rain/cover.png", previewUrl: "data:image/png;base64,AA==" },
				{ id: "aud", name: "voice.wav", kind: "audio", source: "generated", path: "output/rain/voice.wav" },
			],
		});
		fireEvent.click(screen.getByTestId("rail-btn-assets"));

		fireEvent.change(screen.getByPlaceholderText("canvas.rail.searchAssets"), { target: { value: "output/rain" } });
		const imageTile = screen.getByTestId("canvas-asset-img");
		expect(screen.getByTestId("canvas-asset-aud")).toBeTruthy();
		expect(imageTile.getAttribute("draggable")).toBe("false");
		const preview = imageTile.querySelector(".cc-asset-tile-preview") as HTMLElement;
		expect(preview.getAttribute("draggable")).toBe("true");
		const transferred = new Map<string, string>();
		const dragStart = createEvent.dragStart(preview);
		Object.defineProperty(dragStart, "dataTransfer", {
			value: { setData: (type: string, value: string) => transferred.set(type, value), effectAllowed: "" },
		});
		fireEvent(preview, dragStart);
		expect(transferred.get(CONTENT_ASSET_DRAG_MIME)).toBe("img");
		const audioTile = screen.getByTestId("canvas-asset-aud");
		expect(audioTile.getAttribute("draggable")).toBe("true");

		fireEvent.click(screen.getByLabelText("canvas.assets.select · voice.wav"));
		expect(screen.getByText("canvas.assets.selected")).toBeTruthy();
		fireEvent.click(screen.getByTestId("asset-tab-team"));
		expect(screen.queryByText("canvas.assets.selected")).toBeNull();
	});

	it("uploads files from the asset drawer without creating a node", async () => {
		const onUploadAssets = vi.fn(async () => undefined);
		renderOverlay({ onUploadAssets });
		fireEvent.click(screen.getByTestId("rail-btn-assets"));
		const input = screen.getByTestId("canvas-asset-upload-input") as HTMLInputElement;
		const file = new File([new Uint8Array([1])], "shot.png", { type: "image/png" });
		fireEvent.change(input, { target: { files: [file] } });
		expect(onUploadAssets).toHaveBeenCalledWith([file]);
	});

	it("uses the upload tab as the single upload entry in the asset drawer", () => {
		const onUploadAssets = vi.fn(async () => undefined);
		renderOverlay({ onUploadAssets });
		fireEvent.click(screen.getByTestId("rail-btn-assets"));
		const tabs = screen.getByTestId("asset-tab-local").parentElement as HTMLElement;
		expect(tabs.className).toContain("cc-asset-tabs");
		expect(tabs.querySelectorAll(".cc-chip")).toHaveLength(4);
		expect(document.querySelector(".cc-asset-upload-btn")).toBeNull();
		const input = screen.getByTestId("canvas-asset-upload-input") as HTMLInputElement;
		const clickSpy = vi.spyOn(input, "click").mockImplementation(() => undefined);
		fireEvent.click(screen.getByTestId("asset-tab-upload"));
		expect(screen.getByTestId("asset-tab-upload").className).toContain("active");
		expect(clickSpy).toHaveBeenCalledOnce();
	});
});

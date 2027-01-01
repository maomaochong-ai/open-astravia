// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { NodeProps } from "@xyflow/react";
import type { ComponentProps, ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ContentNodeCard, type ContentFlowNode, type ContentFlowNodeData } from "../src/node/ContentNodeCard";
import { ContentCanvasConnectingProvider } from "../src/canvas/ContentCanvasConnectingContext";

vi.mock("@xyflow/react", () => ({
	NodeResizer: () => null,
	NodeToolbar: ({ children }: { children: ReactNode }) => <div>{children}</div>,
	Handle: ({ children, className, id }: { children?: ReactNode; className?: string; id?: string }) => (
		<div data-flow-handle={id} className={className}>
			{children}
		</div>
	),
	Position: { Bottom: "bottom", Left: "left", Right: "right", Top: "top" },
	useStore: (selector: (state: Record<string, unknown>) => unknown) =>
		selector({ transform: [0, 0, 1], nodeLookup: new Map(), width: 1200, height: 800 }),
}));

vi.mock("@astravia-org/plugin-sdk", () => ({
	useTranslation: () => ({ t: (key: string) => key, locale: "en" }),
}));

vi.mock("@astravia-org/ui", () => ({
	cn: (...parts: Array<string | false | null | undefined>) => parts.filter(Boolean).join(" "),
	Button: ({
		children,
		size: _size,
		variant: _variant,
		loading: _loading,
		...props
	}: ComponentProps<"button"> & { size?: string; variant?: string; loading?: boolean }) => (
		<button type="button" {...props}>
			{children}
		</button>
	),
}));

const selectionCountState = vi.hoisted(() => ({ value: 2 }));
vi.mock("../src/canvas/ContentCanvasSelectionContext", () => ({
	useContentCanvasSelectionCount: () => selectionCountState.value,
}));

vi.mock("../src/canvas/MediaLightbox", () => ({
	MediaLightbox: () => <div data-testid="media-lightbox" />,
}));

function createNodeData(overrides: Partial<ContentFlowNodeData> = {}): ContentFlowNodeData {
	return {
		kind: "editor",
		name: "Editor",
		nodeData: {},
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
		onOpenNodeWorkbench: vi.fn(),
		onStage3DAction: vi.fn(),
		onEditorAction: vi.fn(),
		...overrides,
	};
}

function nodeProps(data: ContentFlowNodeData): NodeProps<ContentFlowNode> {
	return {
		id: "node-1",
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
	};
}

describe("ContentNodeCard bodies", () => {
	afterEach(cleanup);

	it("renders the upstream editor structure, keeps actions and opens the workbench on double click", () => {
		const onEditorAction = vi.fn();
		const data = createNodeData({
			kind: "editor",
			onEditorAction,
			editorSummary: {
				visualCount: 3,
				audioCount: 1,
				clipCount: 2,
				subtitleCount: 1,
				aspectRatio: "9:16",
				resolution: "1080P",
			},
		});
		const { container } = render(<ContentNodeCard {...nodeProps(data)} />);
		const stage = container.querySelector(".cc-media-stage.cc-video-stage") as HTMLElement;
		expect(stage).toBeTruthy();
		expect(container.querySelector(".cc-editor-empty")).toBeTruthy();
		expect(container.querySelectorAll(".cc-editor-tpl-pill")).toHaveLength(3);
		expect(container.querySelector(".cc-editor-card-actions")).toBeTruthy();
		// Empty editor keeps only the empty state + card actions (no duplicate HUD).
		expect(container.querySelector(".cc-video-hud")).toBeNull();
		expect(screen.getByTestId("open-video-editor-btn")).toBeTruthy();

		fireEvent.click(container.querySelectorAll(".cc-editor-tpl-pill")[0]!);
		expect(onEditorAction).toHaveBeenCalledWith("mixCut");
		fireEvent.click(container.querySelectorAll(".cc-editor-tpl-pill")[1]!);
		expect(onEditorAction).toHaveBeenCalledWith("subtitleMode");
		fireEvent.click(container.querySelectorAll(".cc-editor-tpl-pill")[2]!);
		expect(onEditorAction).toHaveBeenCalledWith("batchDrama");
		fireEvent.click(screen.getByTestId("open-video-editor-btn"));
		expect(onEditorAction).toHaveBeenCalledWith("open");
		fireEvent.doubleClick(stage);
		expect(onEditorAction).toHaveBeenCalledTimes(5);
		expect(onEditorAction).toHaveBeenLastCalledWith("open");
		expect(container.querySelector(".cc-editor-preview-media")).toBeNull();
	});

	it("shows the final-cut preview when the editor node has an imported asset", () => {
		const data = createNodeData({
			kind: "editor",
			assetUrl: "/assets/final.mp4",
			assetKind: "video",
		});
		const { container } = render(<ContentNodeCard {...nodeProps(data)} />);
		const preview = container.querySelector("video.cc-editor-preview-media") as HTMLVideoElement;
		expect(preview).toBeTruthy();
		expect(preview.getAttribute("src")).toBe("/assets/final.mp4");
		// Upstream plays the finished film with its audio track (no muted attribute).
		expect(preview.hasAttribute("muted")).toBe(false);
		expect(preview.muted).toBe(false);
		// Media state renders media + HUD only; the empty overlay must not cover it.
		expect(container.querySelector(".cc-editor-empty")).toBeNull();
		expect(container.querySelector(".cc-editor-empty-over-media")).toBeNull();
		expect(screen.getByTestId("open-video-editor-btn")).toBeTruthy();
		// With a preview, the HUD renders a play/pause transport control.
		expect(container.querySelector(".cc-video-hud")).toBeTruthy();
		expect(container.querySelector(".cc-video-hud .cc-video-hud-btn")).toBeTruthy();
	});

	it("renders the upstream 3D stage structure and routes open/sync/model actions", () => {
		const onOpenNodeWorkbench = vi.fn();
		const onStage3DAction = vi.fn();
		const data = createNodeData({
			kind: "stage3d",
			onOpenNodeWorkbench,
			onStage3DAction,
			connectedPrompts: [{ nodeId: "p1", prompt: "rainy rooftop", label: "Brief", references: [] }],
			stage3d: {
				presetId: "rooftop",
				lightMood: "neon",
				actors: [{ id: "a1" }],
				cameras: [{ id: "c1" }],
				props: [{ id: "pr1" }],
			} as never,
		});
		const { container } = render(<ContentNodeCard {...nodeProps(data)} />);
		expect(container.querySelector(".cc-stage3d-wrap")).toBeTruthy();
		expect(container.querySelector(".cc-node-inputs-strip .cc-node-input-chip")).toBeTruthy();
		const stage = container.querySelector(".cc-stage3d-card-stage") as HTMLElement;
		expect(stage).toBeTruthy();
		expect(stage.querySelector(".cc-stage3d-iso-placeholder")).toBeTruthy();
		expect(stage.querySelector(".cc-stage3d-iso-svg")).toBeTruthy();
		expect(stage.querySelector(".cc-stage3d-iso-caption")?.textContent).toBe("studio.d3d.stageCaption");
		expect(stage.querySelector(".cc-stage3d-hud-badge")).toBeTruthy();
		expect(stage.querySelector(".cc-stage3d-preset-badge")).toBeTruthy();
		expect(container.querySelector(".cc-stage3d-stats-row")).toBeTruthy();
		expect(container.querySelector(".cc-stage3d-primary-row .cc-stage3d-open-btn")).toBeTruthy();

		fireEvent.click(screen.getByTestId("open-director-3d-btn"));
		expect(onOpenNodeWorkbench).toHaveBeenCalledWith("director3d");
		fireEvent.doubleClick(stage);
		expect(onOpenNodeWorkbench).toHaveBeenCalledTimes(2);
		const actions = container.querySelectorAll(".cc-stage3d-secondary-row .cc-stage3d-mini-btn");
		expect(actions).toHaveLength(2);
		expect(container.querySelector(".cc-stage3d-actions")).toBeNull();
		fireEvent.click(actions[0]!);
		expect(onStage3DAction).toHaveBeenCalledWith("syncCameras");
		fireEvent.click(actions[1]!);
		expect(onStage3DAction).toHaveBeenCalledWith("modelingCode");
	});

	it("falls back to a retry overlay when the editor preview media fails and remounts on retry", () => {
		const data = createNodeData({
			kind: "editor",
			assetUrl: "/assets/final.mp4",
			assetKind: "video",
		});
		const { container } = render(<ContentNodeCard {...nodeProps(data)} />);
		const media = container.querySelector("video.cc-editor-preview-media") as HTMLVideoElement;
		expect(media).toBeTruthy();
		fireEvent.error(media);
		expect(container.querySelector("video.cc-editor-preview-media")).toBeNull();
		const overlay = screen.getByTestId("editor-preview-error");
		expect(overlay.className).toContain("cc-recoverable-media");
		expect(overlay.textContent).toContain("node.media.loadFailed");
		fireEvent.click(screen.getByTestId("editor-preview-retry"));
		expect(screen.queryByTestId("editor-preview-error")).toBeNull();
		const reloaded = container.querySelector("video.cc-editor-preview-media") as HTMLVideoElement;
		expect(reloaded).toBeTruthy();
		expect(reloaded.getAttribute("src")).toBe("/assets/final.mp4?retry=1");
		// Editor callbacks stay available after the media failure.
		expect(screen.getByTestId("open-video-editor-btn")).toBeTruthy();
	});

	it("applies the upstream frameless matrix and wide class by node kind", () => {
		const { container, rerender } = render(
			<ContentNodeCard {...nodeProps(createNodeData({ kind: "audio-generator", name: "Audio", nodeData: {} }))} />,
		);
		expect(container.querySelector(".cc-node")?.className).toContain("cc-node-frameless");

		rerender(
			<ContentNodeCard
				{...nodeProps(
					createNodeData({ kind: "audio-generator", name: "Audio", assetUrl: "/assets/voice.mp3", assetKind: "audio" }),
				)}
			/>,
		);
		expect(container.querySelector(".cc-node")?.className).not.toContain("cc-node-frameless");
		expect(container.querySelector(".cc-node-surface")?.className).not.toContain("frameless");

		rerender(<ContentNodeCard {...nodeProps(createNodeData({ kind: "stage3d", name: "3D" }))} />);
		const stageRoot = container.querySelector(".cc-node") as HTMLElement;
		expect(stageRoot.className).toContain(" wide");
		expect(stageRoot.className).not.toContain("cc-node-frameless");
		expect(container.querySelector(".cc-node-surface")?.className).not.toContain("frameless");

		rerender(<ContentNodeCard {...nodeProps(createNodeData({ kind: "director", name: "Director" }))} />);
		expect(container.querySelector(".cc-node")?.className).toContain(" wide");
	});

	it("renders a node-level error strip with retry below the surface", () => {
		const onRunNode = vi.fn().mockResolvedValue(undefined);
		const data = createNodeData({
			kind: "image-generator",
			status: "failed",
			onRunNode,
			job: {
				id: "j1",
				nodeId: "node-1",
				provider: "openai",
				model: "m",
				status: "failed",
				progress: 0,
				error: "provider failed",
				createdAt: "",
				updatedAt: "",
			} as never,
		});
		const { container } = render(<ContentNodeCard {...nodeProps(data)} />);
		const strip = container.querySelector(".cc-node-error-strip") as HTMLElement;
		expect(strip).toBeTruthy();
		expect(strip.textContent).toContain("provider failed");
		const retry = strip.querySelector("button") as HTMLButtonElement;
		fireEvent.click(retry);
		expect(onRunNode).toHaveBeenCalledOnce();
	});

	it("keeps editor frameless, prompt framed with gap only, and empty prompt frameless", () => {
		const { container, rerender } = render(<ContentNodeCard {...nodeProps(createNodeData({ kind: "editor", name: "Editor" }))} />);
		expect(container.querySelector(".cc-node")?.className).toContain("cc-node-frameless");
		expect(container.querySelector(".cc-node-surface")?.className).toContain("frameless");

		rerender(<ContentNodeCard {...nodeProps(createNodeData({ kind: "prompt", name: "Prompt", nodeData: { prompt: "hello" } }))} />);
		const root = container.querySelector(".cc-node") as HTMLElement;
		const surface = container.querySelector(".cc-node-surface") as HTMLElement;
		expect(root.className).not.toContain("cc-node-frameless");
		expect(surface.className).not.toContain("frameless");
		const inner = surface.firstElementChild as HTMLElement;
		const innerStyle = inner.getAttribute("style") ?? "";
		expect(innerStyle).not.toContain("padding");
		expect(innerStyle).toContain("gap");

		rerender(<ContentNodeCard {...nodeProps(createNodeData({ kind: "prompt", name: "Prompt", nodeData: {} }))} />);
		expect(container.querySelector(".cc-node")?.className).toContain("cc-node-frameless");
		expect(container.querySelector(".cc-node-surface")?.className).toContain("frameless");
		const promptEmpty = container.querySelector(".cc-node-prompt-empty") as HTMLElement;
		expect(promptEmpty).toBeTruthy();
		expect(promptEmpty.parentElement?.classList.contains("cc-node-surface")).toBe(true);
		expect(promptEmpty.getAttribute("style") ?? "").toContain("min-height: 244px");
	});

	it("treats a script node with prompt text as framed even when its prompt document is stale and empty", () => {
		const { container } = render(
			<ContentNodeCard
				{...nodeProps(
					createNodeData({
						kind: "script",
						name: "Script",
						nodeData: {
							prompt: "雨夜霓虹街头，侦探林夜撑伞回头",
							promptDocument: { version: 1, segments: [] },
						},
					}),
				)}
			/>,
		);
		const root = container.querySelector(".cc-node") as HTMLElement;
		expect(root.className).not.toContain("cc-node-frameless");
		expect(root.className).toContain("wide");
		const surface = container.querySelector(".cc-node-surface") as HTMLElement;
		expect(surface.className).not.toContain("frameless");
		expect(surface.querySelector("textarea")?.value).toBe("雨夜霓虹街头，侦探林夜撑伞回头");
		expect(surface.querySelector(".cc-media-empty-rich")).toBeNull();
	});

	it("renders an empty audio node as a direct rich empty child so auto-height can measure it", () => {
		const { container } = render(
			<ContentNodeCard {...nodeProps(createNodeData({ kind: "audio-generator", name: "Audio" }))} />,
		);
		const surface = container.querySelector(".cc-node-surface") as HTMLElement;
		expect(surface.className).toContain("frameless");
		const empty = surface.querySelector(":scope > .cc-media-empty.cc-media-empty-rich.cc-audio-empty-rich") as HTMLElement;
		expect(empty).toBeTruthy();
		expect(empty.getAttribute("style") ?? "").toContain("min-height: 244px");
	});

	it("keeps the director card controls as direct surface children (upstream surface gap, no inner padding layer)", () => {
		const { container } = render(<ContentNodeCard {...nodeProps(createNodeData({ kind: "director", name: "Director" }))} />);
		const root = container.querySelector(".cc-node") as HTMLElement;
		expect(root.className).not.toContain("cc-node-frameless");
		const surface = container.querySelector(".cc-node-surface") as HTMLElement;
		const direct = Array.from(surface.children).map((child) => child.tagName.toLowerCase());
		expect(direct.slice(0, 3)).toEqual(["textarea", "label", "div"]);
		expect(surface.firstElementChild?.getAttribute("style") ?? "").not.toContain("padding");
		const footer = surface.querySelector(":scope > .cc-node-footer-actions") as HTMLElement;
		expect(footer).toBeTruthy();
		expect(surface.lastElementChild).toBe(footer);
		const buttons = footer.querySelectorAll("button");
		expect(buttons).toHaveLength(2);
		expect(buttons[0]?.getAttribute("style")).toContain("height: 32px");
		expect(buttons[0]?.getAttribute("style")).toContain("flex: 1 1 0");
		expect(buttons[1]?.getAttribute("style")).toContain("flex: 0 0 auto");
	});

	it("falls back to output text for director extraction and breakdown when the prompt is empty", async () => {
		const onDirectorAction = vi.fn().mockResolvedValue(undefined);
		const data = createNodeData({
			kind: "director",
			name: "Director",
			nodeData: { prompt: "", outputText: "已拆解分镜" },
			onDirectorAction,
		});
		const { container } = render(<ContentNodeCard {...nodeProps(data)} />);
		const buttons = container.querySelectorAll(".cc-node-footer-actions button");
		expect((buttons[1] as HTMLButtonElement).disabled).toBe(false);
		fireEvent.click(buttons[0] as HTMLButtonElement);
		expect(onDirectorAction).toHaveBeenCalledWith("breakdown", "已拆解分镜", { autoBuild: true });
		fireEvent.click(buttons[1] as HTMLButtonElement);
		await vi.waitFor(() =>
			expect(onDirectorAction).toHaveBeenLastCalledWith("characters", "已拆解分镜", {}),
		);
	});

	it("renders every connected reference chip and the project entity tags on the director card", () => {
		const referenceAssets = Array.from({ length: 5 }, (_, index) => ({
			binding: { id: `b-${index}`, assetId: `asset-${index}`, slotId: "reference" },
			asset: {
				id: `asset-${index}`,
				kind: "image" as const,
				name: `ref-${index}.png`,
				mimeType: "image/png",
				createdAt: "2026-01-01T00:00:00.000Z",
			},
		}));
		const { container } = render(
			<ContentNodeCard
				{...nodeProps(
					createNodeData({
						kind: "director",
						name: "Director",
						referenceAssets,
						entities: [
							{ id: "ent-1", name: "Lin", kind: "character", description: "Lead", visualPrompt: "portrait" },
							{ id: "ent-2", name: "Rooftop", kind: "scene", description: "Rainy rooftop", visualPrompt: "rooftop" },
						],
					}),
				)}
			/>,
		);
		const chips = container.querySelectorAll(".cc-node-inputs-strip .cc-node-input-chip");
		expect(chips).toHaveLength(5);
		const tags = container.querySelectorAll(".cc-node-entity-tag");
		expect(tags).toHaveLength(2);
		expect(tags[0]?.textContent).toBe("Lin");
		expect(tags[0]?.getAttribute("title")).toBe("Lead");
		expect(tags[1]?.textContent).toBe("Rooftop");
	});

	it("runs director breakdown and extraction from connected text and toggles busy state", async () => {
		let resolveBreakdown: () => void = () => undefined;
		const onDirectorAction = vi.fn(
			() =>
				new Promise<void>((resolve) => {
					resolveBreakdown = resolve;
				}),
		);
		const data = createNodeData({
			kind: "director",
			name: "Director",
			nodeData: { prompt: "", autoCreateWorkflow: false },
			connectedPrompts: [
				{
					nodeId: "script-1",
					label: "Script",
					prompt: "雨夜天台对峙",
					references: [],
				},
			],
			onDirectorAction,
		});
		const { container } = render(<ContentNodeCard {...nodeProps(data)} />);
		const buttons = container.querySelectorAll(".cc-node-footer-actions button");
		expect(buttons).toHaveLength(2);
		const breakdownButton = buttons[0] as HTMLButtonElement;
		const extractButton = buttons[1] as HTMLButtonElement;
		expect(extractButton.disabled).toBe(false);
		fireEvent.click(breakdownButton);
		expect(onDirectorAction).toHaveBeenCalledWith("breakdown", "雨夜天台对峙", { autoBuild: false });
		expect(breakdownButton.disabled).toBe(true);
		expect(breakdownButton.querySelector(".animate-spin")).toBeTruthy();
		resolveBreakdown();
		await vi.waitFor(() => expect(breakdownButton.disabled).toBe(false));
		onDirectorAction.mockResolvedValueOnce(undefined);
		fireEvent.click(extractButton);
		await vi.waitFor(() =>
			expect(onDirectorAction).toHaveBeenLastCalledWith("characters", "雨夜天台对峙", {}),
		);
	});

	it("shows the generation overlay on a running director node and disables both card actions", () => {
		const data = createNodeData({
			kind: "director",
			name: "Director",
			nodeData: { prompt: "雨夜重逢" },
			status: "running",
		});
		const { container } = render(<ContentNodeCard {...nodeProps(data)} />);
		expect(container.querySelector(".cc-node-generation-overlay")).toBeTruthy();
		expect(container.querySelector(".cc-node")?.className).toContain("running");
		const buttons = container.querySelectorAll(".cc-node-footer-actions button");
		expect((buttons[0] as HTMLButtonElement).disabled).toBe(true);
	});

	it("measures and reports the natural card height for auto-sized director nodes", () => {
		const originalRaf = window.requestAnimationFrame;
		const originalOffset = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetHeight");
		window.requestAnimationFrame = ((callback: FrameRequestCallback) => {
			callback(0);
			return 1;
		}) as typeof window.requestAnimationFrame;
		Object.defineProperty(HTMLElement.prototype, "offsetHeight", {
			configurable: true,
			get: () => 50,
		});
		try {
			const onAutoResizeHeight = vi.fn();
			const data = createNodeData({
				kind: "director",
				name: "Director",
				nodeData: { prompt: "雨夜重逢" },
				manualSize: false,
				onAutoResizeHeight,
			});
			render(<ContentNodeCard {...nodeProps(data)} />);
			expect(onAutoResizeHeight).toHaveBeenCalled();
			const measured = onAutoResizeHeight.mock.calls[0]?.[0] as number;
			expect(measured).toBeGreaterThanOrEqual(120);
		} finally {
			window.requestAnimationFrame = originalRaf;
			if (originalOffset) Object.defineProperty(HTMLElement.prototype, "offsetHeight", originalOffset);
			else delete (HTMLElement.prototype as unknown as Record<string, unknown>).offsetHeight;
		}
	});

	it("shows a director failure message with retry in the node error strip", () => {
		const data = createNodeData({
			kind: "director",
			name: "Director",
			nodeData: { prompt: "雨夜重逢", errorMessage: "模型调用失败" },
			status: "failed",
		});
		const { container } = render(<ContentNodeCard {...nodeProps(data)} />);
		const strip = container.querySelector('[data-testid="node-error-strip"]');
		expect(strip?.textContent).toContain("模型调用失败");
		const retry = strip?.querySelector(".cc-node-error-retry");
		expect(retry).toBeTruthy();
		fireEvent.click(retry as Element);
		expect(data.onRunNode).toHaveBeenCalled();
	});

	it("shows the upstream A/B branch action in the node toolbar", () => {
		selectionCountState.value = 1;
		try {
			const onBranchNode = vi.fn();
			const data = createNodeData({
				kind: "director",
				name: "Director",
				nodeData: { prompt: "雨夜重逢" },
				onBranchNode,
			});
			const { container } = render(<ContentNodeCard {...nodeProps(data)} />);
			const branch = container.querySelector('[data-testid="node-branch-button"]') as HTMLButtonElement;
			expect(branch).toBeTruthy();
			expect(branch.getAttribute("aria-label")).toBe("action.branchNode");
			fireEvent.click(branch);
			expect(onBranchNode).toHaveBeenCalledTimes(1);
		} finally {
			selectionCountState.value = 2;
		}
	});

	it("wraps action handles in zones with port classes, tooltips and eyebrow dimensions", () => {
		const data = createNodeData({
			kind: "image-generator",
			nodeData: { assetId: "img-1" },
			assets: [
				{
					id: "img-1",
					kind: "image",
					name: "hero.png",
					mimeType: "image/png",
					width: 1920,
					height: 1080,
					createdAt: "2026-01-01T00:00:00.000Z",
				},
			],
		});
		const { container } = render(<ContentNodeCard {...nodeProps(data)} />);
		expect(container.querySelectorAll(".cc-handle-zone")).toHaveLength(2);
		expect(container.querySelector(".cc-handle-zone.cc-handle-zone-left")).toBeTruthy();
		expect(container.querySelector(".cc-handle-zone.cc-handle-zone-right")).toBeTruthy();
		expect(container.querySelector(".cc-handle.cc-handle-port.cc-handle-left.cc-port-ch-text")).toBeTruthy();
		expect(container.querySelector(".cc-handle.cc-handle-port.cc-handle-right.cc-port-ch-image")).toBeTruthy();
		const tooltips = container.querySelectorAll(".cc-handle-tooltip");
		expect(tooltips.length).toBeGreaterThanOrEqual(2);
		// The 26px handle is a sibling of the hot zone (upstream structure), not nested inside it.
		for (const zone of Array.from(container.querySelectorAll(".cc-handle-zone"))) {
			expect(zone.querySelector(".cc-handle")).toBeNull();
		}
		expect(container.querySelector(".cc-node-eyebrow-right")?.textContent).toContain("1920 × 1080");
	});

	it("marks compatible, incompatible and pending ports from the active connection origin", () => {
		const data = createNodeData({ kind: "audio-generator", name: "Audio", nodeData: {} });
		const { container, rerender } = render(
			<ContentCanvasConnectingProvider
				connecting
				origin={{ nodeId: "source-prompt", nodeKind: "prompt", handleType: "source" }}
				pending={{ downstreamNodeId: "node-1" }}
			>
				<ContentNodeCard {...nodeProps(data)} />
			</ContentCanvasConnectingProvider>,
		);
		// Dragging from a text output: audio accepts prompt text, its own output is same-direction.
		expect(container.querySelector(".cc-handle-left")?.className).toContain("compatible");
		expect(container.querySelector(".cc-handle-right")?.className).toContain("incompatible");
		expect(container.querySelector(".cc-handle-right")?.className).toContain("cc-handle-pending");
		expect(container.querySelector(".cc-handle-left")?.className).not.toContain("cc-handle-pending");

		// Dragging from an image output: audio has no image input, so the target port is incompatible.
		rerender(
			<ContentCanvasConnectingProvider
				connecting
				origin={{ nodeId: "source-image", nodeKind: "image-generator", handleType: "source" }}
			>
				<ContentNodeCard {...nodeProps(data)} />
			</ContentCanvasConnectingProvider>,
		);
		expect(container.querySelector(".cc-handle-left")?.className).toContain("incompatible");
		// The node being dragged from never marks its own ports.
		rerender(
			<ContentCanvasConnectingProvider
				connecting
				origin={{ nodeId: "node-1", nodeKind: "audio-generator", handleType: "target" }}
			>
				<ContentNodeCard {...nodeProps(data)} />
			</ContentCanvasConnectingProvider>,
		);
		expect(container.querySelector(".cc-handle-left")?.className).not.toMatch(/compatible|incompatible/);
	});

	it("gates the editor quick-compose button on renderable clips and shows the render-ready HUD", () => {
		const onEditorAction = vi.fn();
		const empty = createNodeData({
			kind: "editor",
			onEditorAction,
			editorSummary: { visualCount: 0, audioCount: 0, clipCount: 0, subtitleCount: 0, aspectRatio: "16:9", resolution: "720P" },
		});
		const { container, rerender } = render(<ContentNodeCard {...nodeProps(empty)} />);
		expect(container.querySelector(".cc-editor-empty-summary")?.textContent).toContain("studio.editor.emptyHint");
		expect(container.querySelectorAll(".cc-editor-card-actions button")).toHaveLength(1);

		const ready = createNodeData({
			kind: "editor",
			onEditorAction,
			assetUrl: "/assets/final.mp4",
			assetKind: "video",
			editorSummary: { visualCount: 2, audioCount: 1, clipCount: 2, subtitleCount: 1, aspectRatio: "9:16", resolution: "1080P" },
		});
		rerender(<ContentNodeCard {...nodeProps(ready)} />);
		const hud = container.querySelector(".cc-video-hud") as HTMLElement;
		expect(hud.querySelector(".cc-video-hud-time")?.textContent).toBe("studio.editor.hudReady");
		expect(hud.querySelector(".cc-editor-hud-label")?.textContent).toBe("studio.editor.hudReady");
		expect(hud.querySelector("[data-testid='open-video-editor-btn']")).toBeTruthy();
		const rerenderButton = hud.querySelector("button[aria-label='studio.editor.rerender']") as HTMLButtonElement;
		expect(rerenderButton).toBeTruthy();
		expect(rerenderButton.disabled).toBe(false);
		fireEvent.click(rerenderButton);
		expect(onEditorAction).toHaveBeenCalledWith("quickCompose");
	});

	it("renders the storyboard script node: empty try list, inline editor, add-shot and shot cards", () => {
		const onUpdate = vi.fn().mockResolvedValue(undefined);
		const empty = createNodeData({ kind: "script", name: "Script", nodeData: {}, onUpdate });
		const { container, rerender } = render(<ContentNodeCard {...nodeProps(empty)} />);
		expect(container.querySelector(".cc-node")?.className).toContain("cc-node-frameless");
		const emptyCard = container.querySelector(".cc-media-empty.cc-media-empty-rich.cc-script-empty-rich") as HTMLElement;
		expect(emptyCard).toBeTruthy();
		const tries = emptyCard.querySelectorAll(".cc-empty-try-row");
		expect(tries).toHaveLength(3);
		fireEvent.click(tries[0]!);
		expect(onUpdate).toHaveBeenLastCalledWith({ prompt: "node.script.starter.script" });

		const withPrompt = createNodeData({
			kind: "script",
			name: "Script",
			nodeData: { prompt: "rainy rooftop" },
			onUpdate,
		});
		rerender(<ContentNodeCard {...nodeProps(withPrompt)} />);
		const root = container.querySelector(".cc-node") as HTMLElement;
		expect(root.className).toContain(" wide");
		expect(root.className).not.toContain("cc-node-frameless");
		expect(container.querySelector("textarea.cc-node-clean-textarea")).toBeTruthy();
		const actions = container.querySelectorAll(".cc-empty-try-row");
		expect(actions).toHaveLength(3);
		fireEvent.click(actions[1]!);
		expect(onUpdate).toHaveBeenLastCalledWith({
			prompt: "rainy rooftop",
			scriptShots: [
				expect.objectContaining({
					index: 1,
					title: "node.script.shot.defaultTitle",
					scene: "node.script.shot.defaultScene",
					durationSec: 5,
				}),
			],
		});

		const withShots = createNodeData({
			kind: "script",
			name: "Script",
			onUpdate,
			nodeData: {
				prompt: "rainy rooftop",
				scriptShots: [
					{ id: "s1", index: 1, title: "Shot 1", scene: "Rain street", visualPrompt: "", dialogue: "Run!", durationSec: 5 },
					{ id: "s2", index: 2, title: "Shot 2", scene: "", visualPrompt: "Alley", durationSec: 3 },
				],
			},
		});
		rerender(<ContentNodeCard {...nodeProps(withShots)} />);
		expect(container.querySelectorAll(".cc-shot-mini")).toHaveLength(2);
		expect(container.querySelector(".cc-node-eyebrow-right")?.textContent).toContain("node.script.shotCount");
		const footer = container.querySelector(".cc-node-footer-actions") as HTMLElement;
		expect(footer.querySelectorAll("button")).toHaveLength(2);
		fireEvent.click(footer.querySelectorAll("button")[0]!);
		expect(onUpdate).toHaveBeenLastCalledWith(
			expect.objectContaining({ scriptShots: expect.arrayContaining([expect.objectContaining({ index: 3 })]) }),
		);
	});

	it("wires script generation, output note, entity chips and fallback extraction", async () => {
		const onScriptAction = vi.fn().mockResolvedValue(undefined);
		const withPrompt = createNodeData({
			kind: "script",
			name: "Script",
			nodeData: { prompt: "雨夜重逢", outputText: "完整分镜脚本文本" },
			onScriptAction,
			entities: [
				{ id: "e1", name: "林夏", kind: "character", description: "记者", visualPrompt: "短发" },
				{ id: "e2", name: "街口", kind: "scene", description: "雨夜", visualPrompt: "霓虹" },
			],
		});
		const { container } = render(<ContentNodeCard {...nodeProps(withPrompt)} />);
		expect(container.querySelector("[data-testid='script-output-note']")?.textContent).toContain(
			"完整分镜脚本文本",
		);
		expect(container.querySelectorAll(".cc-node-entity-tag")).toHaveLength(2);

		const rows = container.querySelectorAll(".cc-empty-try-row");
		await act(async () => {
			fireEvent.click(rows[0]!);
		});
		expect(onScriptAction).toHaveBeenCalledWith("generate", "雨夜重逢", {});
		await act(async () => {
			fireEvent.click(rows[2]!);
		});
		expect(onScriptAction).toHaveBeenCalledWith("characters", "雨夜重逢", {});

		const shotsOnly = createNodeData({
			kind: "script",
			name: "Script",
			nodeData: {
				prompt: "",
				scriptShots: [
					{ id: "s1", index: 1, title: "镜头 1", scene: "街口", visualPrompt: "两人", dialogue: "台词", durationSec: 5 },
				],
			},
			onScriptAction,
		});
		const { container: shotContainer } = render(<ContentNodeCard {...nodeProps(shotsOnly)} />);
		const footerButtons = shotContainer.querySelectorAll(".cc-node-footer-actions button");
		expect((footerButtons[1] as HTMLButtonElement).disabled).toBe(false);
		await act(async () => {
			fireEvent.click(footerButtons[1]!);
		});
		expect(onScriptAction).toHaveBeenLastCalledWith("characters", "镜头 1: 两人 台词", {});
	});

	it("measures the natural height of empty script nodes with entity chips so content is not clipped", () => {
		const originalRaf = window.requestAnimationFrame;
		const originalOffset = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetHeight");
		window.requestAnimationFrame = ((callback: FrameRequestCallback) => {
			callback(0);
			return 1;
		}) as typeof window.requestAnimationFrame;
		Object.defineProperty(HTMLElement.prototype, "offsetHeight", {
			configurable: true,
			get: () => 50,
		});
		try {
			const onAutoResizeHeight = vi.fn();
			const data = createNodeData({
				kind: "script",
				name: "分镜脚本 2",
				nodeData: {},
				manualSize: false,
				onAutoResizeHeight,
				entities: [
					{ id: "e1", name: "林晚", kind: "character", description: "女主", visualPrompt: "长发" },
				],
			});
			const { container } = render(<ContentNodeCard {...nodeProps(data)} />);
			expect(container.querySelectorAll(".cc-node-entity-tag")).toHaveLength(1);
			expect(onAutoResizeHeight).toHaveBeenCalled();
			const measured = onAutoResizeHeight.mock.calls[0]?.[0] as number;
			expect(measured).toBeGreaterThanOrEqual(248);
		} finally {
			window.requestAnimationFrame = originalRaf;
			if (originalOffset) Object.defineProperty(HTMLElement.prototype, "offsetHeight", originalOffset);
			else delete (HTMLElement.prototype as unknown as Record<string, unknown>).offsetHeight;
		}
	});

	it("offers edit-rejected-input on content-rejected errors and focuses the node prompt", () => {
		const onRequestPromptFocus = vi.fn();
		const onRunNode = vi.fn().mockResolvedValue(undefined);
		const data = createNodeData({
			kind: "image-generator",
			status: "failed",
			onRequestPromptFocus,
			onRunNode,
			job: {
				id: "j1",
				nodeId: "node-1",
				provider: "openai",
				model: "m",
				status: "failed",
				progress: 0,
				errorCode: "content-rejected",
				error: "rejected",
				createdAt: "",
				updatedAt: "",
			} as never,
		});
		const { container } = render(<ContentNodeCard {...nodeProps(data)} />);
		const edit = container.querySelector("[data-testid='node-edit-rejected-input']") as HTMLButtonElement;
		expect(edit).toBeTruthy();
		expect(edit.textContent).toContain("node.error.editRejectedInput");
		expect(container.querySelector(".cc-node-error-strip .cc-node-error-icon")).toBeTruthy();
		fireEvent.click(edit);
		expect(onRequestPromptFocus).toHaveBeenCalledOnce();
		const retry = container.querySelector(".cc-node-error-retry") as HTMLButtonElement;
		fireEvent.click(retry);
		expect(onRunNode).toHaveBeenCalledOnce();
	});

	it("selects an unselected node when pointerdown lands inside its nodrag body", () => {
		const onSelectNode = vi.fn();
		const data = createNodeData({ kind: "prompt", name: "Prompt", nodeData: { prompt: "hello" }, onSelectNode });
		const { container } = render(<ContentNodeCard {...nodeProps(data)} selected={false} />);
		const body = container.querySelector(".cc-node-clean-textarea") as HTMLElement;
		expect(body).toBeTruthy();

		const pointerDown = (init: Record<string, unknown>) => {
			const event = new Event("pointerdown", { bubbles: true, cancelable: true });
			Object.assign(event, { button: 0, isPrimary: true, pointerType: "touch", ...init });
			body.dispatchEvent(event);
		};
		pointerDown({ button: 2 });
		pointerDown({ button: 0, metaKey: true });
		expect(onSelectNode).not.toHaveBeenCalled();

		pointerDown({});
		expect(onSelectNode).toHaveBeenCalledOnce();
	});

	it("selects an unselected node on click for empty-card action buttons without delaying their action", () => {
		const onSelectNode = vi.fn();
		const onUpdate = vi.fn().mockResolvedValue(undefined);
		const data = createNodeData({
			kind: "video-generator",
			name: "Video",
			nodeData: {},
			onSelectNode,
			onUpdate,
		});
		const { container } = render(<ContentNodeCard {...nodeProps(data)} selected={false} />);
		const row = container.querySelector(".cc-empty-try-row") as HTMLButtonElement;
		expect(row).toBeTruthy();

		fireEvent.pointerDown(row);
		expect(onSelectNode).not.toHaveBeenCalled();
		fireEvent.click(row);
		expect(onSelectNode).toHaveBeenCalledOnce();
		expect(onUpdate).toHaveBeenCalledWith(expect.objectContaining({ modeId: "first-last-frame" }));
	});

	it("skips the extra selection call once the node is already selected", () => {
		const onSelectNode = vi.fn();
		const data = createNodeData({ kind: "prompt", name: "Prompt", nodeData: { prompt: "hello" }, onSelectNode });
		const { container } = render(<ContentNodeCard {...nodeProps(data)} selected />);
		fireEvent.pointerDown(container.querySelector(".cc-node") as HTMLElement);
		expect(onSelectNode).not.toHaveBeenCalled();
	});
});

import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { CanvasDock } from "../src/canvas/CanvasDock";
import { CanvasCreateMenu, EmptyCanvasStarter } from "../src/canvas/NodeLibrary";

vi.mock("@astravia-org/plugin-sdk", () => ({
	useTranslation: () => ({ locale: "en", t: (key: string) => key }),
}));

const pluginRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function listCssFiles(dir: string): string[] {
	const files: string[] = [];
	for (const entry of readdirSync(dir)) {
		const full = join(dir, entry);
		const stat = statSync(full);
		if (stat.isDirectory()) files.push(...listCssFiles(full));
		else if (entry.endsWith(".css")) files.push(full);
	}
	return files.sort();
}

const cssFiles = listCssFiles(join(pluginRoot, "src"));
const cssEntries = cssFiles.map((file) => ({
	relativePath: relative(pluginRoot, file).replace(/\\/g, "/"),
	text: readFileSync(file, "utf8"),
}));
const allCss = cssEntries.map((entry) => entry.text).join("\n");

function readSource(relativePath: string): string {
	return readFileSync(join(pluginRoot, relativePath), "utf8");
}

function countTopLevelRule(selector: string): number {
	const pattern = new RegExp(`^${selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*\\{`, "gm");
	return (allCss.match(pattern) ?? []).length;
}

describe("canvas UI alignment contract (upstream .cc-* structure)", () => {
	it("keeps bottom bar, empty-card and badge rules defined once", () => {
		expect(countTopLevelRule(".cc-canvas-bottom-bar")).toBe(1);
		expect(countTopLevelRule(".cc-canvas-bottom-bar-track")).toBe(1);
		expect(countTopLevelRule(".cc-bar-run-btn")).toBe(1);
		expect(countTopLevelRule(".cc-empty-card:hover")).toBe(1);
		expect(countTopLevelRule(".cc-badge")).toBe(1);

		const workspaceCss = cssEntries.find((entry) => entry.relativePath.endsWith("canvas-workspace.css"));
		expect(workspaceCss?.text).toContain(".cc-canvas-bottom-bar {");
		expect(workspaceCss?.text).not.toContain("@container canvas-stage");
		expect(workspaceCss?.text).toContain("@container canvas-flow");
		expect(allCss).not.toMatch(/\.cc-run-all-btn\s*\{/);
	});

	it("renders the upstream empty-canvas starter structure with four cards", () => {
		const markup = renderToStaticMarkup(<EmptyCanvasStarter onAdd={() => undefined} onOpenAssets={() => undefined} />);
		for (const className of [
			"cc-empty-canvas-overlay",
			"cc-empty-canvas-box",
			"cc-empty-hint-pill",
			"cc-empty-hint-icon",
			"cc-empty-cards-4",
			"cc-empty-card",
			"cc-empty-card-icon",
			"cc-empty-card-title",
		]) {
			expect(markup).toContain(className);
		}
		expect(markup.match(/class="cc-empty-card"/g)).toHaveLength(4);
		expect(markup).not.toContain("cc-empty-card-desc");
		expect(markup).not.toContain("cc-empty-card-icon bg-");
	});

	it("renders the upstream bottom-bar shell and keeps run-all inside it", () => {
		const markup = renderToStaticMarkup(
			<CanvasDock
				activeTool="select"
				onToolChange={() => undefined}
				onAutoLayout={() => undefined}
				viewMode="canvas"
				onViewModeChange={() => undefined}
				onOpenInteractive={() => undefined}
				nodeCount={2}
				onRunAll={() => undefined}
			/>,
		);
		for (const className of [
			"cc-canvas-bottom-bar",
			"cc-canvas-bottom-bar-track",
			"cc-canvas-bottom-bar-sep",
			"cc-editor-toggle",
			"cc-bar-icon-trigger",
			"cc-bar-zoom-btn",
			"cc-bar-run-btn",
			"cc-sr-only",
		]) {
			expect(markup).toContain(className);
		}
		expect(markup).toContain('data-testid="canvas-run-all-btn"');
		expect(markup).not.toContain("cc-run-all-btn");
		expect(markup).not.toContain("canvas-dock-history-undo");
		expect(markup).not.toContain("rounded-2xl");
		const dockSource = readSource("src/canvas/CanvasDock.tsx");
		for (const token of ["cc-popover", "cc-mention-item", "cc-icon-tooltip"]) {
			expect(dockSource).toContain(token);
		}
	});

	it("renders the upstream create-menu classes without the old Tailwind card", () => {
		const markup = renderToStaticMarkup(<CanvasCreateMenu left={10} top={20} onSelect={() => undefined} />);
		for (const className of ["cc-popover", "cc-canvas-create-menu", "cc-menu-node-item", "cc-menu-node-label"]) {
			expect(markup).toContain(className);
		}
		expect(markup).not.toContain("rounded-2xl");
		expect(markup).not.toContain("bg-popover/95");
		expect(markup).not.toContain("border-border/80");
	});

	it("keeps the node card, eyebrow, handle and actions on upstream classes", () => {
		const cardSource = readSource("src/node/ContentNodeCard.tsx");
		for (const token of [
			"cc-node",
			"cc-node-frameless",
			"cc-node-surface",
			"cc-node-actions",
			"cc-node-uploading-badge",
		]) {
			expect(cardSource).toContain(token);
		}
		expect(cardSource).toContain('mediaFrameless ? " frameless" : ""');
		expect(readSource("src/node/ContentNodeHeader.tsx")).toContain("cc-node-eyebrow");
		const handleSource = readSource("src/node/ContentNodeHandle.tsx");
		expect(handleSource).toContain("cc-handle-zone");
		expect(handleSource).toContain("cc-handle-port");
		expect(handleSource).toContain("cc-handle-tooltip");
	});

	it("keeps the parameter dock single-shell structure and state attributes", () => {
		const dockSource = readSource("src/canvas/NodeParamDock.tsx");
		for (const token of [
			"cc-param-dock-wrap",
			"cc-param-dock",
			"cc-dock-body",
			"cc-dock-footer-bar",
			"cc-dock-workbench-header",
			"data-node-id",
			'data-placement={placement}',
			'data-popover-direction={popoverDirection}',
			"data-expanded",
			'data-testid="editor-param-dock"',
			'dock-open-video-editor-btn',
			'studio.d3d.openHint',
		]) {
			expect(dockSource).toContain(token);
		}
		expect(dockSource).not.toContain("<NodeEditorPanel");
	});

	it("keeps the node visual alignment CSS rules and prompt/mode structures", () => {
		const nodeCss = cssEntries.find((entry) => entry.relativePath.endsWith("content-node.css"))?.text ?? "";
		for (const token of [
			".cc-node {\n\twidth: 100%;",
			".cc-port-ch-text",
			".cc-port-ch-image",
			".cc-port-ch-video",
			".cc-port-ch-audio",
			".cc-node-prompt-note",
			".cc-media-empty-prompt",
			".cc-text-empty-rich",
				".cc-node-error-retry",
				'data-hovered="true"',
				'.cc-flow-wrap[data-connecting="true"]',
		]) {
			expect(nodeCss).toContain(token);
		}
		expect(nodeCss).not.toContain(".cc-node.wide {\n\twidth: 440px;");
		expect(nodeCss).not.toContain("pointer-events: none;\n\t}\n\n.cc-editor-empty-over-media");
		const workspaceCss = cssEntries.find((entry) => entry.relativePath.endsWith("GraphWorkspace.css"))?.text ?? "";
		expect(workspaceCss).not.toContain("content-creation-node-action-handle-left");
		expect(workspaceCss).not.toContain("content-creation-node-action-handle-right");

		const surfaceSource = readSource("src/node/ContentNodeSurface.tsx");
		for (const token of [
			"cc-node-clean-textarea",
			"cc-text-empty-rich",
			"node.empty.try.prompt.write",
			"cc-media-empty-prompt",
			"node.image.mode.imageToImage",
			"imageUpscaleAvailable",
			"cc-node-output-note",
		]) {
			expect(surfaceSource).toContain(token);
		}
		expect(surfaceSource).not.toContain("cc-node-prompt-note");

		const cardSource = readSource("src/node/ContentNodeCard.tsx");
		for (const token of [
			'wideNode ? " wide"',
			'role="group"',
			"data-hovered",
			"cc-node-error-strip",
			"cc-muted",
			"videoRef",
		]) {
			expect(cardSource).toContain(token);
		}
		expect(readSource("src/canvas/GraphWorkspace.tsx")).toContain("data-connecting");
		const handleSource = readSource("src/node/ContentNodeHandle.tsx");
		expect(handleSource).toContain("getContentNodePortChannelFromDataType");
		expect(handleSource).not.toContain("<div className={`cc-handle-zone ${isLeft ? \"cc-handle-zone-left\" : \"cc-handle-zone-right\"}`}>");
	});

	it("keeps the multi-select bar, rail and drawer on upstream shell classes", () => {
		const toolbarSource = readSource("src/canvas/SelectionToolbar.tsx");
		for (const token of ["cc-multiselect-bar", "cc-multiselect-badge", "cc-multiselect-sep", "cc-multiselect-danger"]) {
			expect(toolbarSource).toContain(token);
		}
		expect(toolbarSource).not.toContain("h-4 w-px bg-border");
		const railSource = readSource("src/canvas/LeftToolRail.tsx");
		for (const token of ["cc-rail", "cc-rail-group", "cc-rail-btn", "cc-rail-icon-btn"]) {
			expect(railSource).toContain(token);
		}
		const drawerSource = readSource("src/canvas/FloatingDrawerShell.tsx");
		for (const token of ["cc-drawer", "cc-drawer-pinned", "cc-drawer-floating", "cc-drawer-expanded"]) {
			expect(drawerSource).toContain(token);
		}
	});
});

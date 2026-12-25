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

describe("canvas UI alignment contract (upstream .otv-* structure)", () => {
	it("keeps bottom bar, empty-card and badge rules defined once", () => {
		expect(countTopLevelRule(".otv-canvas-bottom-bar")).toBe(1);
		expect(countTopLevelRule(".otv-canvas-bottom-bar-track")).toBe(1);
		expect(countTopLevelRule(".otv-bar-run-btn")).toBe(1);
		expect(countTopLevelRule(".otv-empty-card:hover")).toBe(1);
		expect(countTopLevelRule(".otv-badge")).toBe(1);

		const workspaceCss = cssEntries.find((entry) => entry.relativePath.endsWith("canvas-workspace.css"));
		expect(workspaceCss?.text).toContain(".otv-canvas-bottom-bar {");
		expect(workspaceCss?.text).not.toContain("@container canvas-stage");
		expect(workspaceCss?.text).toContain("@container canvas-flow");
		expect(allCss).not.toMatch(/\.otv-run-all-btn\s*\{/);
	});

	it("renders the upstream empty-canvas starter structure with four cards", () => {
		const markup = renderToStaticMarkup(<EmptyCanvasStarter onAdd={() => undefined} onOpenAssets={() => undefined} />);
		for (const className of [
			"otv-empty-canvas-overlay",
			"otv-empty-canvas-box",
			"otv-empty-hint-pill",
			"otv-empty-hint-icon",
			"otv-empty-cards-4",
			"otv-empty-card",
			"otv-empty-card-icon",
			"otv-empty-card-title",
		]) {
			expect(markup).toContain(className);
		}
		expect(markup.match(/class="otv-empty-card"/g)).toHaveLength(4);
		expect(markup).not.toContain("otv-empty-card-desc");
		expect(markup).not.toContain("otv-empty-card-icon bg-");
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
			"otv-canvas-bottom-bar",
			"otv-canvas-bottom-bar-track",
			"otv-canvas-bottom-bar-sep",
			"otv-editor-toggle",
			"otv-bar-icon-trigger",
			"otv-bar-zoom-btn",
			"otv-bar-run-btn",
			"otv-sr-only",
		]) {
			expect(markup).toContain(className);
		}
		expect(markup).toContain('data-testid="canvas-run-all-btn"');
		expect(markup).not.toContain("otv-run-all-btn");
		expect(markup).not.toContain("canvas-dock-history-undo");
		expect(markup).not.toContain("rounded-2xl");
		const dockSource = readSource("src/canvas/CanvasDock.tsx");
		for (const token of ["otv-popover", "otv-mention-item", "otv-icon-tooltip"]) {
			expect(dockSource).toContain(token);
		}
	});

	it("renders the upstream create-menu classes without the old Tailwind card", () => {
		const markup = renderToStaticMarkup(<CanvasCreateMenu left={10} top={20} onSelect={() => undefined} />);
		for (const className of ["otv-popover", "otv-canvas-create-menu", "otv-menu-node-item", "otv-menu-node-label"]) {
			expect(markup).toContain(className);
		}
		expect(markup).not.toContain("rounded-2xl");
		expect(markup).not.toContain("bg-popover/95");
		expect(markup).not.toContain("border-border/80");
	});

	it("keeps the node card, eyebrow, handle and actions on upstream classes", () => {
		const cardSource = readSource("src/node/ContentNodeCard.tsx");
		for (const token of [
			"otv-node",
			"otv-node-frameless",
			"otv-node-surface",
			"otv-node-actions",
			"otv-node-uploading-badge",
		]) {
			expect(cardSource).toContain(token);
		}
		expect(cardSource).toContain('mediaFrameless ? " frameless" : ""');
		expect(readSource("src/node/ContentNodeHeader.tsx")).toContain("otv-node-eyebrow");
		const handleSource = readSource("src/node/ContentNodeHandle.tsx");
		expect(handleSource).toContain("otv-handle-zone");
		expect(handleSource).toContain("otv-handle-port");
		expect(handleSource).toContain("otv-handle-tooltip");
	});

	it("keeps the parameter dock single-shell structure and state attributes", () => {
		const dockSource = readSource("src/canvas/NodeParamDock.tsx");
		for (const token of [
			"otv-param-dock-wrap",
			"otv-param-dock",
			"otv-dock-body",
			"otv-dock-footer-bar",
			"otv-dock-workbench-header",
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
		const nodeCss = cssEntries.find((entry) => entry.relativePath.endsWith("opentv-node.css"))?.text ?? "";
		for (const token of [
			".otv-node {\n\twidth: 100%;",
			".otv-port-ch-text",
			".otv-port-ch-image",
			".otv-port-ch-video",
			".otv-port-ch-audio",
			".otv-node-prompt-note",
			".otv-media-empty-prompt",
			".otv-text-empty-rich",
				".otv-node-error-retry",
				'data-hovered="true"',
				'.otv-flow-wrap[data-connecting="true"]',
		]) {
			expect(nodeCss).toContain(token);
		}
		expect(nodeCss).not.toContain(".otv-node.wide {\n\twidth: 440px;");
		expect(nodeCss).not.toContain("pointer-events: none;\n\t}\n\n.otv-editor-empty-over-media");
		const workspaceCss = cssEntries.find((entry) => entry.relativePath.endsWith("GraphWorkspace.css"))?.text ?? "";
		expect(workspaceCss).not.toContain("content-creation-node-action-handle-left");
		expect(workspaceCss).not.toContain("content-creation-node-action-handle-right");

		const surfaceSource = readSource("src/node/ContentNodeSurface.tsx");
		for (const token of [
			"otv-node-clean-textarea",
			"otv-text-empty-rich",
			"node.empty.try.prompt.write",
			"otv-media-empty-prompt",
			"node.image.mode.imageToImage",
			"imageUpscaleAvailable",
			"otv-node-output-note",
		]) {
			expect(surfaceSource).toContain(token);
		}
		expect(surfaceSource).not.toContain("otv-node-prompt-note");

		const cardSource = readSource("src/node/ContentNodeCard.tsx");
		for (const token of [
			'wideNode ? " wide"',
			'role="group"',
			"data-hovered",
			"otv-node-error-strip",
			"otv-muted",
			"videoRef",
		]) {
			expect(cardSource).toContain(token);
		}
		expect(readSource("src/canvas/GraphWorkspace.tsx")).toContain("data-connecting");
		const handleSource = readSource("src/node/ContentNodeHandle.tsx");
		expect(handleSource).toContain("getContentNodePortChannelFromDataType");
		expect(handleSource).not.toContain("<div className={`otv-handle-zone ${isLeft ? \"otv-handle-zone-left\" : \"otv-handle-zone-right\"}`}>");
	});

	it("keeps the multi-select bar, rail and drawer on upstream shell classes", () => {
		const toolbarSource = readSource("src/canvas/SelectionToolbar.tsx");
		for (const token of ["otv-multiselect-bar", "otv-multiselect-badge", "otv-multiselect-sep", "otv-multiselect-danger"]) {
			expect(toolbarSource).toContain(token);
		}
		expect(toolbarSource).not.toContain("h-4 w-px bg-border");
		const railSource = readSource("src/canvas/LeftToolRail.tsx");
		for (const token of ["otv-rail", "otv-rail-group", "otv-rail-btn", "otv-rail-icon-btn"]) {
			expect(railSource).toContain(token);
		}
		const drawerSource = readSource("src/canvas/FloatingDrawerShell.tsx");
		for (const token of ["otv-drawer", "otv-drawer-pinned", "otv-drawer-floating", "otv-drawer-expanded"]) {
			expect(drawerSource).toContain(token);
		}
	});
});

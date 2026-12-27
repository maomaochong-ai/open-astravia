import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const pluginRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = resolve(pluginRoot, "../../../..");

function listCssFiles(dir: string): string[] {
	const files: string[] = [];
	for (const entry of readdirSync(dir)) {
		const full = join(dir, entry);
		const stat = statSync(full);
		if (stat.isDirectory()) {
			files.push(...listCssFiles(full));
		} else if (entry.endsWith(".css")) {
			files.push(full);
		}
	}
	return files.sort();
}

const cssFiles = listCssFiles(join(pluginRoot, "src"));
const cssTexts = cssFiles.map((file) => ({
	file,
	relativePath: relative(pluginRoot, file).replace(/\\/g, "/"),
	text: readFileSync(file, "utf8"),
}));
const allCss = cssTexts.map((entry) => entry.text).join("\n");

function hasClass(className: string): boolean {
	const escaped = className.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
	return new RegExp(`\\.${escaped}(?![\\w-])`).test(allCss);
}

describe("content-creation style contract", () => {
	it("defines the core page and component style classes", () => {
		const required = [
			"cc-rail",
			"cc-rail-btn",
			"cc-node",
			"cc-node-surface",
			"cc-node-eyebrow",
			"cc-node-actions",
			"cc-subbar-btn",
			"cc-panel",
			"cc-ve-header",
			"cc-ve-timeline",
			"cc-d3d-header",
			"cc-d3d-rail",
			"cc-sb-overview",
			"cc-sb-empty-section",
			"cc-sb-audio-row",
			"cc-sb-tile",
			"cc-sb-video-card",
			"cc-sb-inspect",
			"rmk-page",
			"rmk-tabs",
			"rmk-tab",
			"rmk-strip",
			"rmk-shot",
			"adp-cast",
			"adp-shot",
			"cc-ig-hub",
			"cc-ig-workspace",
			"cc-skills-page",
			"cc-project-card",
			"cc-media-stage",
			"cc-tpl-dialog",
			"cc-confirm-viewport",
			"ig-btn",
		];
		const missing = required.filter((className) => !hasClass(className));
		expect(missing).toEqual([]);
	});

	it("defines storyboard overview/detail, remake, node and base utility classes", () => {
		const required = [
			"cc-btn",
			"cc-icon-btn",
			"cc-subtle",
			"cc-textarea",
			"cc-subbar-jobs-running",
			"cc-od-positioner",
			"cc-canvas-switcher-popover",
			"cc-d3d-inspector-head",
			"cc-param-dock-slim",
			"cc-project-cover",
			"cc-remake-workflow-nodes",
			"cc-tpl-dialog-title",
			"cc-video-stage",
			"cc-canvas-info-dialog",
			"adp-gallery",
			"cc-sb-overview-audio",
			"cc-sb-overview-media",
			"cc-sb-overview-footer",
			"cc-sb-section",
			"cc-sb-section-head",
			"cc-sb-filter-pills",
			"cc-sb-filter-pill",
			"cc-sb-image-grid",
			"cc-sb-thumb-box",
			"cc-sb-tile-title",
			"cc-sb-video-grid",
			"cc-sb-play-badge",
			"cc-sb-media-pill-tr",
			"cc-sb-media-pill-bl",
			"cc-sb-audio-list",
			"cc-sb-audio-row-main",
			"cc-sb-audio-row-dur",
			"cc-sb-audio-stage",
			"cc-sb-waveform-box",
			"cc-sb-waveform-bar",
			"cc-sb-waveform-playhead",
			"cc-sb-waveform-slider",
			"cc-sb-audio-controls",
			"cc-sb-audio-play-btn",
			"cc-sb-split",
			"cc-sb-rail",
			"cc-sb-detail-title-input",
			"cc-sb-detail-subtitle",
			"cc-sb-status-banner",
			"cc-sb-generating-overlay",
			"cc-sb-inspect-action",
			"cc-sb-inspect-toggle",
			"cc-sb-inspect-stat",
			"rmk-pick-list",
			"rmk-pick-item",
			"rmk-story-text",
			"rmk-poster-strip",
			"rmk-strip",
			"rmk-shot-add",
			"rmk-shot-actions",
			"rmk-stage",
			"rmk-stage-progress",
			"rmk-stage-actions",
			"adp-cast-photo",
			"adp-cast-card-main",
			"adp-block",
			"cc-media-stage",
			"cc-video-hud",
			"cc-audio-player",
			"cc-node-surface",
			"cc-ve-timeline-shell",
			"cc-d3d-header-left",
			"cc-d3d-header-center",
			"cc-d3d-header-right",
			"cc-d3d-model-dialog",
			"cc-ig-hub-hero",
			"ig-btn",
			"ig-btn-primary",
		];
		const missing = required.filter((className) => !hasClass(className));
		expect(missing).toEqual([]);
	});

	it("keeps empty-canvas container queries live and defines the icon tooltip", () => {
		expect(allCss).toContain("@container canvas-flow");
		expect(allCss).not.toContain("@container canvas-stage");
		expect(hasClass("cc-icon-tooltip")).toBe(true);
	});

	it("keeps every plugin CSS file brace-balanced and free of hard-coded colors", () => {
		const unbalanced = cssTexts
			.filter((entry) => (entry.text.match(/\{/g)?.length ?? 0) !== (entry.text.match(/\}/g)?.length ?? 0))
			.map((entry) => entry.relativePath);
		expect(unbalanced).toEqual([]);

		// Design-token definitions are the single source of raw color values.
		const colorWhitelist = new Set(["src/styles/canvas-tokens.css"]);
		const colorPattern = /#[0-9a-fA-F]{3,8}\b|rgba?\([^)]*\)|hsla?\([^)]*\)/g;
		const offenders = cssTexts
			.filter((entry) => !colorWhitelist.has(entry.relativePath))
			.flatMap((entry) =>
				Array.from(entry.text.matchAll(colorPattern)).slice(0, 5).map((match) => `${entry.relativePath}: ${match[0]}`),
			);
		expect(offenders).toEqual([]);
	});

	it("keeps the remake workspace free of dead classes, viewport-only breakpoints and the old cast-card leak", () => {
		const css = readFileSync(join(pluginRoot, "src/studio/remake-shell.css"), "utf8");
		const deadClasses = [
			"rmk-stage-counts",
			"rmk-stage-shot-no",
			"rmk-stage-shot-run",
			"rmk-ws-actions",
			"rmk-ws-avatar",
			"rmk-ws-cast-model-row",
			"rmk-ws-graph-initial",
			"rmk-ws-graph-name",
			"rmk-ws-graph-node",
			"rmk-ws-lines",
			"rmk-ws-people",
			"rmk-ws-person",
			"rmk-ws-person-copy",
			"rmk-ws-relation-chip",
			"rmk-ws-relations",
			"rmk-ws-relations-list",
			"rmk-ws-scene",
			"rmk-ws-scenes",
			"rmk-ws-script",
			"rmk-ws-shot-text",
			"rmk-dot",
		];
		for (const dead of deadClasses) {
			expect(new RegExp(`\\.${dead}(?![\\w-])`).test(css)).toBe(false);
		}
		// The workbench card grids rely on auto-fill; the old upstream max-width container overrides
		// for .adp-cast-grid / .adp-shot-grid were outranked by the base rule and must stay gone.
		expect(css).not.toMatch(/@container \(max-width: (?:760|520)px\) \{[^@]*\.adp-(?:cast|shot)-grid/);
		// The workspace reacts to the panel container width, not the viewport.
		expect(
			/@media[^{]*\{[^{}]*\.(?:rmk-ws-shot-grid|rmk-ws-sugs|rmk-ws-formula|rmk-stage-phases|rmk-ws-bar)\b/.test(
				css,
			),
		).toBe(false);
		expect(css).toMatch(/@container \(max-width: 960px\) \{\s*\.rmk-ws-sugs \{/);
		// The cast card is a column that stretches its frame and body; no stale flex-start rule may survive.
		const castCardBlocks = css.match(/\.rmk-ws-cast-card\s*\{[^}]*\}/g) ?? [];
		expect(castCardBlocks.length).toBeGreaterThan(0);
		expect(castCardBlocks.some((block) => block.includes("flex-direction: column"))).toBe(true);
		expect(castCardBlocks.some((block) => block.includes("align-items: flex-start"))).toBe(false);
		// The production stage is a frameless stack with block spacing, matching the upstream .adp-prod.
		const stageBlock = css.match(/\.rmk-stage\s*\{[^}]*\}/g) ?? [];
		const lastStageBlock = stageBlock[stageBlock.length - 1] ?? "";
		expect(lastStageBlock).toContain("gap: var(--od-space-18)");
		expect(lastStageBlock).not.toContain("border:");
		// The three-step lead blocks are borderless rounded cards.
		expect(css).toMatch(/\.rmk-ws-lead\s*\{[^}]*border:\s*0;[^}]*border-radius:[^}]*background:/);
		// The inline shot editor responds to its card container; fields/spans are container classes, not viewport utilities.
		expect(css).toMatch(/\.adp-shot\s*\{[^}]*container-type:\s*inline-size/);
		expect(css).toContain("@container (min-width: 440px)");
		expect(css).toContain("@container (min-width: 380px)");
		const workbenchSource = readFileSync(join(pluginRoot, "src/remake/RemakeWorkbench.tsx"), "utf8");
		// The whole Remake workbench (not just the inline shot editor) follows its container, never the viewport.
		expect(workbenchSource).not.toMatch(/\b(?:sm|md|lg|xl):(?:grid-cols|col-span)/);
		expect(css).toMatch(/\.rmk-workbench\s*\{[^}]*container-type:\s*inline-size/);
		// Below 960px the workbench stacks its pane cards vertically instead of collapsing tracks.
		expect(css).toMatch(/\r?\n\.rmk-workbench-main \{\r?\n\tdisplay: flex;/);
		// Three independently scrolling columns: plan rail | editor | production rail. The grid
		// fills the workbench width instead of a narrow centered page, and collapses to one column
		// when the container is narrow.
		expect(css).toMatch(
			/\.rmk-workbench-main \{[^}]*display:\s*grid[^}]*grid-template-columns:\s*232px minmax\(0, 1fr\) clamp\(320px, 28vw, 400px\)/,
		);
		expect(css).toMatch(/@container \(max-width: 1040px\) \{[\s\S]*?\.rmk-workbench-main \{[^}]*display:\s*flex[^}]*flex-direction:\s*column/);
		// 纵向堆叠时三块面板必须按内容自然撑开：只设 min-height: 0 的列方向 flex 子项会被压缩，
		// 内容溢出后盖住相邻面板，表现为窄宽度下卡片互相重叠。
		const narrowWorkbench = css.slice(
			css.indexOf("@container (max-width: 1040px)"),
			css.indexOf("@container (max-width: 860px)"),
		);
		expect(narrowWorkbench).toMatch(
			/\.rmk-workbench-main > \.rmk-workbench-plans,\s*\n\s*\.rmk-workbench-main > \.rmk-workbench-editor,\s*\n\s*\.rmk-workbench-main > \.rmk-workbench-side \{[^}]*flex:\s*0 0 auto[^}]*min-height:\s*auto[^}]*height:\s*auto[^}]*overflow:\s*visible/,
		);
		expect(narrowWorkbench).toMatch(
			/grid-template-columns:\s*repeat\(auto-fit, minmax\(min\(280px, 100%\), 1fr\)\)/,
		);
		expect(css).toMatch(
			/\.rmk-workbench-plans,\s*\n\.rmk-workbench-editor,\s*\n\.rmk-workbench-side \{[^}]*display:\s*flex[^}]*flex-direction:\s*column[^}]*overflow-y:\s*auto/,
		);
		expect(css).toMatch(
			/\.rmk-workbench-editor,\s*\n\.rmk-workbench-side \{[^}]*border:\s*0[^}]*background:\s*transparent/,
		);
		expect(css).toMatch(/\.rmk-workbench-plans \.rmk-plan-list \{[^}]*flex-direction:\s*column/);
		expect(css).toMatch(/\.rmk-workbench-plans \{[^}]*border:\s*1px solid var\(--od-border-subtle\)[^}]*background:\s*var\(--cc-surface-1\)/);
		expect(css).not.toMatch(/\.rmk-workbench-plans \{[^}]*border-right:/);
		expect(css).not.toMatch(/\.rmk-workbench-side \{[^}]*border-left:/);
		// The side pane must not be a size-containment query container itself: combined with the
		// panel cards it collapses every child to 0×0 on first paint in Chromium.
		expect(css).not.toMatch(/\.rmk-workbench-side \{[^}]*container-type:/);
		// Top bar is a full-width strip with a soft inset divider; actions stay on one line and drop to
		// a deterministic grid only when the container gets narrow.
		expect(css).toMatch(
			/\.rmk-workbench-header \{[^}]*border:\s*0[^}]*border-radius:\s*0[^}]*box-shadow:\s*inset 0 -1px 0 var\(--od-border-subtle\)/,
		);
		expect(css).toMatch(/\.rmk-workbench-actions \{[^}]*flex-wrap:\s*nowrap/);
		expect(css).toMatch(
			/@container \(max-width: 860px\) \{\s*\.rmk-workbench-header \{[^}]*grid-template-columns:\s*minmax\(0, 1fr\)[\s\S]*?\.rmk-workbench-actions \{[^}]*display:\s*grid[^}]*grid-template-columns:\s*repeat\(auto-fit, minmax\(112px, 1fr\)\)/,
		);
		// Button toolbars use deterministic grids instead of wrapping button by button.
		expect(css).toMatch(/\.rmk-stage-toolbar \{[^}]*display:\s*grid[^}]*grid-template-columns:\s*repeat\(auto-fit, minmax\(118px, 1fr\)\)/);
		expect(css).toMatch(/\.rmk-stage-shot-actions \{[^}]*display:\s*grid[^}]*grid-template-columns:\s*repeat\(2, minmax\(0, 1fr\)\)/);
		expect(css).toMatch(/\.rmk-stage-actions \{[^}]*display:\s*grid[^}]*grid-template-columns:\s*repeat\(auto-fit, minmax\(120px, 1fr\)\)/);
		// Shooting prompts open a modal card instead of expanding inline.
		expect(css).toMatch(/\.rmk-stage-prompt-trigger \{[^}]*border-radius:\s*var\(--od-radius-pill\)/);
	// The video HUD timestamps must never collapse to “0…” — the shared Slider’s w-full base
	// width is neutralised so the timestamps keep their intrinsic width.
	const nodeCss = readFileSync(
		new URL("../src/node/content-node.css", import.meta.url),
		"utf8",
	);
	expect(nodeCss).toMatch(/\.cc-video-hud-time \{[^}]*flex:\s*0 0 auto/);
	expect(nodeCss).toMatch(/\.cc-video-hud \.cc-video-hud-scrubber \{[^}]*flex:\s*1 1 0[^}]*width:\s*0/);
	expect(nodeCss).not.toMatch(/\.cc-node \.cc-node-surface \{[^}]*transform-style:\s*preserve-3d/);
	expect(nodeCss).toMatch(
		/\.cc-node\[data-connect-target="true"\] \.cc-node-surface \{[^}]*transform-style:\s*preserve-3d/,
	);
		expect(css).toMatch(/\.rmk-modal \{[^}]*border-radius:\s*var\(--od-radius-xl\)/);
		// Phase cells draw a continuous divider between columns and close cleanly in one column.
		expect(css).toMatch(/\.rmk-stage-phase:nth-child\(odd\) \{\s*\n\t\tborder-left: 0;/);
		expect(css).toMatch(/@container \(max-width: 640px\) \{[\s\S]*?\.rmk-stage-phase,\s*\n\t\.rmk-stage-phase:nth-child\(odd\) \{[^}]*flex-direction:\s*row[^}]*border-left: 0/);
		expect(css).toMatch(/@container \(min-width: 520px\) \{\s*\.adp-field-grid\s*\{/);
		expect(css).toMatch(/\.adp-field-grid\s*>\s*\.adp-span-2\s*\{[^}]*grid-column:\s*1 \/ -1/);
		// Filmstrip cards: a single thumbnail fills the pair grid instead of leaving half the card empty,
		// and unselected cards keep the same card surface as the other workbench cards.
		expect(css).toMatch(/\.rmk-pair:has\(> :only-child\)\s*\{[^}]*grid-template-columns:\s*minmax\(0, 1fr\)/);
		expect(css).toMatch(/\n\.rmk-shot \{[^}]*border:\s*1px solid var\(--od-border-subtle\)[^}]*background:\s*var\(--cc-surface-1\)/);
		expect(css).toMatch(/\.adp-cast-card-main\s*\{[^}]*height:\s*100%/);
		// aspect-ratio blocks in column flex containers need an explicit width, or Chromium computes the height
		// from the content width (e.g. an 18px icon) and collapses the media area.
		for (const selector of ["rmk-stage-shot-media", "rmk-stage-film-placeholder", "rmk-ws-cast-frame"]) {
			const blocks = css.match(new RegExp(`\\.${selector}\\s*\\{[^}]*\\}`, "g")) ?? [];
			const ratioBlock = blocks.find((block) => block.includes("aspect-ratio")) ?? "";
			expect(ratioBlock).toContain("aspect-ratio");
			expect(ratioBlock).toContain("width: 100%");
		}
		// Stage action buttons are tokenized secondary pills, not bright white blocks.
		// Check every rule that styles them, including the .rmk-stage-btn.ig-btn composite (higher specificity).
		const stageBtnBlocks = css.match(/\.rmk-stage-btn(?:\.ig-btn)?(?:\s*\{[^}]*\})?/g) ?? [];
		const stageBtnRules = css.match(/\.rmk-stage-btn(?:\.ig-btn)?[^{]*\{[^}]*\}/g) ?? [];
		expect(stageBtnRules.length).toBeGreaterThanOrEqual(2);
		for (const rule of stageBtnRules) {
			expect(rule).not.toContain("var(--od-neutral-n0)");
			expect(rule).not.toContain("var(--od-neutral-n3)");
		}
		expect(stageBtnRules.some((rule) => rule.includes("background: var(--cc-surface-1)"))).toBe(true);
		expect(stageBtnRules.some((rule) => rule.includes("border: 1px solid var(--cc-border)"))).toBe(true);
		expect(stageBtnBlocks.length).toBeGreaterThan(0);
	});

	it("keeps the remake workbench cards consistent: wrapped filmstrip, chip pickers and panel hierarchy", () => {
		const css = readFileSync(join(pluginRoot, "src/studio/remake-shell.css"), "utf8");
		// Filmstrip cards auto-fill the row width (grid) and wrap onto new rows instead of scrolling.
		expect(css).toMatch(/\.rmk-strip \{[^}]*display:\s*grid[^}]*grid-template-columns:\s*repeat\(auto-fill, minmax\(124px, 1fr\)\)/);
		expect(css).not.toMatch(/\.rmk-strip \{[^}]*overflow-x:\s*auto/);
		expect(css).not.toMatch(/\.rmk-shot \{[^}]*width:\s*124px/);
		expect(css).toMatch(/\.rmk-strip\[data-ratio='16:9'\] \{[^}]*minmax\(208px, 1fr\)/);
		// The single thumbnail must stretch across the card instead of collapsing to the icon width.
		expect(css).toMatch(/\.rmk-thumb \{[^}]*width:\s*100%/);
		// The add-shot tile matches the card height in its row instead of floating at 120px.
		expect(css).not.toMatch(/\.rmk-shot-add \{[^}]*align-self:\s*start/);
		expect(css).toMatch(/\.rmk-shot-add \{[^}]*min-height:\s*120px/);
		expect(css).toMatch(/\.rmk-shot-main \{[^}]*align-items:\s*stretch/);
		// Plan list, scene/shot pickers and line rows use the same tokenized card surface.
		expect(css).toMatch(/\.rmk-plan-item \{[^}]*border:\s*1px solid var\(--od-border-subtle\)[^}]*background:\s*var\(--cc-surface-1\)/);
		expect(css).toMatch(/\.rmk-plan-item\[data-active='true'\] \{[^}]*background:\s*var\(--cc-nav-selected\)/);
		expect(css).toMatch(/\.adp-select-chip \{[^}]*min-height:\s*34px[^}]*border:\s*1px solid var\(--od-border-subtle\)/);
		expect(css).not.toMatch(/button\.adp-cast\b/);
		expect(css).not.toMatch(/button\.adp-shot\b/);
		expect(css).toMatch(/\.adp-line-row \{[^}]*border:\s*1px solid var\(--od-border-subtle\)[^}]*background:\s*var\(--cc-inset\)/);
		// Workbench panels stack their title, description and rows with one spacing scale.
		expect(css).toMatch(/\.rmk-workbench-panel \{[^}]*display:\s*flex[^}]*flex-direction:\s*column[^}]*gap:\s*var\(--od-space-10\)/);
		expect(css).toMatch(/\.rmk-workbench-panel-title \{[^}]*font-weight:\s*var\(--od-weight-semibold\)[^}]*text-overflow:\s*ellipsis/);
		expect(css).toMatch(/\.rmk-workbench-panel-head \{[^}]*justify-content:\s*space-between[^}]*flex-wrap:\s*nowrap/);
		expect(css).toMatch(/\.rmk-workbench-note \{[^}]*color:\s*var\(--cc-text-3\)/);
		// The side column stacks its panels with the same gap, and the stage editor is its own block.
		expect(css).toMatch(/\.rmk-workbench-side \{[^}]*flex-direction:\s*column[^}]*gap:\s*var\(--od-space-12\)/);
		expect(css).toMatch(/\.adp-shot \{[^}]*border:\s*1px solid var\(--od-border-subtle\)[^}]*border-radius:[^}]*background:\s*var\(--cc-inset\)/);
		// Character cards stretch to equal height inside their row.
		expect(css).toMatch(/\.adp-cast-grid \{[^}]*align-items:\s*stretch/);
		expect(css).toMatch(/\.adp-cast \{[^}]*height:\s*100%/);
		// Thumbnails stay compact (16:10) so filmstrip cards do not grow into tall posters.
		expect(css).toMatch(/\.rmk-thumb \{[^}]*aspect-ratio:\s*var\(--rmk-ratio, 16 \/ 10\)/);
		// Expanded shot cards no longer stretch their neighbours; the title block stays content-sized.
		expect(css).toMatch(/\.rmk-stage-shots \{[^}]*align-items:\s*start/);
		expect(css).toMatch(/\.rmk-stage-shot-main \{[^}]*flex:\s*0 0 auto/);
		// Progress / formula strips are closed rounded boxes instead of open hairlines.
		expect(css).toMatch(/\.rmk-stage-phases \{[^}]*overflow:\s*hidden[^}]*border:\s*1px solid var\(--od-border-subtle\)[^}]*border-radius:[^}]*background:\s*var\(--cc-inset\)/);
		expect(css).toMatch(/\.rmk-ws-formula \{[^}]*overflow:\s*hidden[^}]*border:\s*1px solid var\(--od-border-subtle\)[^}]*border-radius:[^}]*background:\s*var\(--cc-inset\)/);
		// The bottom dock floats as a rounded card; no open border-top / border-bottom hairlines remain.
		expect(css).toMatch(/\.rmk-ws-dock \{[^}]*border:\s*1px solid var\(--od-border-subtle\)[^}]*border-radius:\s*var\(--od-radius-xl\)[^}]*background:\s*var\(--cc-surface-1\)/);
		expect(css).not.toMatch(/\.rmk-ws-dock \{[^}]*border-top:/);
		expect(css).not.toMatch(/\.rmk-ws-bar \{[^}]*border-bottom:/);
		// The floating dock relies on its shadow, so the old page-coloured mask must stay gone.
		expect(css).not.toMatch(/\.rmk-ws-dock::after/);
		// Every other open hairline removed in this pass keeps a reverse guard.
		for (const selector of [
			"rmk-ws-shot-foot",
			"rmk-stage-shot-prompt",
			"rmk-stage-node-prompt",
			"rmk-stage-revision-compare",
		]) {
			expect(css).not.toMatch(new RegExp(`\\.${selector} \\{[^}]*border-top:`));
		}
		expect(css).not.toMatch(/\.rmk-workbench-header \{[^}]*border-bottom:/);
		expect(css).not.toMatch(/\.rmk-ws-beat\[data-frameless='true'\]/);
		// Workspace text fields carry a visible border before focus, matching the workbench inputs.
		expect(css).toMatch(/\.rmk-ws-textarea \{[^}]*border:\s*1px solid var\(--cc-border\)[^}]*background:\s*var\(--cc-surface-2\)/);
		expect(css).toMatch(/\.rmk-ws-input \{[^}]*border:\s*1px solid var\(--cc-border\)[^}]*background:\s*var\(--cc-surface-2\)/);
		expect(css).not.toMatch(/\.rmk-ws-shot-dialogue \{[^}]*border-color:\s*transparent/);
	});

	it("keeps the top-layer portal host viewport-sized so workbenches and dialogs fill the screen", () => {
		const css = readFileSync(join(pluginRoot, "src/styles/global-base.css"), "utf8");
		expect(css).toMatch(/\.cc-portal-root \{[^}]*position:\s*fixed[^}]*inset:\s*0[^}]*overflow:\s*hidden[^}]*pointer-events:\s*none/);
		expect(css).toMatch(/\.cc-portal-root > \* \{[^}]*pointer-events:\s*auto/);
	});

	it("unifies node, storyboard and 3D workbench radius, spacing and typography", () => {
		const storyboardCss = readFileSync(join(pluginRoot, "src/canvas/storyboard-browser.css"), "utf8");
		const videoGridBlock = storyboardCss.match(/\.cc-sb-video-grid\s*\{[^}]*\}/)?.[0] ?? "";
		const imageGridBlock = storyboardCss.match(/\.cc-sb-image-grid\s*\{[^}]*\}/)?.[0] ?? "";
		expect(videoGridBlock).toContain("repeat(4, minmax(0, 1fr))");
		expect(videoGridBlock).toContain("gap: var(--od-space-10)");
		expect(imageGridBlock).toContain("repeat(4, minmax(0, 1fr))");
		const videoThumb = storyboardCss.match(/\.cc-sb-video-thumb-box\s*\{[^}]*aspect-ratio[^}]*\}/)?.[0] ?? "";
		expect(videoThumb).toContain("aspect-ratio: 4 / 3");
		expect(videoThumb).toContain("border-radius: var(--cc-radius-xs)");

		const directorCss = readFileSync(join(pluginRoot, "src/studio/director3d.css"), "utf8");
		const rootBlock = directorCss.match(/\.cc-d3d-root\s*\{[^}]*\}/)?.[0] ?? "";
		expect(rootBlock).toContain("font-family: var(--cc-font-sans)");
		expect(rootBlock).toContain("background: var(--cc-bg)");
		const railBlock = directorCss.match(/\.cc-d3d-rail\s*\{[^}]*\}/)?.[0] ?? "";
		expect(railBlock).toContain("flex-direction: row");
		const inspectorBlock = directorCss.match(/\.cc-d3d-inspector\s*\{[^}]*\}/)?.[0] ?? "";
		expect(inspectorBlock).toContain("min-width: 0");
		expect(inspectorBlock).toContain("overflow: hidden");

		const nodeCss = readFileSync(join(pluginRoot, "src/node/content-node.css"), "utf8");
		expect(nodeCss).toMatch(/\.cc-node-frameless\s+\.cc-media-stage\s*\{[^}]*background:\s*var\(--cc-elevated\)/);
		const editorEmptyBlock = nodeCss.match(/\.cc-editor-empty\s*\{[^}]*\}/)?.[0] ?? "";
		expect(editorEmptyBlock).toContain("height: 100%");

		const globalBase = readFileSync(join(pluginRoot, "src/styles/global-base.css"), "utf8");
		expect(globalBase).toMatch(/\.cc-flow-wrap,[\s\S]*\.cc-storyboard,[\s\S]*\.cc-rail,[\s\S]*\.cc-d3d-root[\s\S]*font-family:\s*var\(--cc-font-sans\)/);
	});

	it("keeps the 3D director dock clickable, above the bottom toolbar, and the prompt input contained", () => {
		const directorCss = readFileSync(join(pluginRoot, "src/studio/director3d.css"), "utf8");
		const workbenchCss = readFileSync(join(pluginRoot, "src/studio/workbench-shell.css"), "utf8");
		for (const css of [directorCss, workbenchCss]) {
			expect(css).toMatch(/\.cc-d3d-bottom-dock\s*\{[^}]*bottom:\s*var\(--od-space-56\)/);
			expect(css).toMatch(/\.cc-d3d-bottom-dock > \*\s*\{[^}]*pointer-events:\s*auto/);
		}
		const bar = directorCss.match(/\.cc-d3d-prompt-bar\s*\{[^}]*\}/)?.[0] ?? "";
		expect(bar).toContain("box-sizing: border-box");
		expect(bar).toContain("min-height: 42px");
		const input = directorCss.match(/\.cc-d3d-prompt-input\s*\{[^}]*\}/)?.[0] ?? "";
		expect(input).toContain("max-height: 72px");
		expect(input).toContain("resize: none");
		expect(directorCss).toContain(".cc-d3d-center > .cc-d3d-viewport");
	});

	it("unifies sidebar search, drawer typography and form controls with design tokens", () => {
		const globalBase = readFileSync(join(pluginRoot, "src/styles/global-base.css"), "utf8");
		const surfaceRule = globalBase.match(/\.cc-flow-wrap,[\s\S]*?\.cc-canvas-subbar\s*\{[^}]*\}/)?.[0] ?? "";
		expect(surfaceRule).toContain("font-size: var(--od-text-md)");
		expect(surfaceRule).toContain("line-height: 1.45");
		expect(globalBase).toMatch(/input,\s*textarea,\s*select\s*\{[^}]*font-family:\s*inherit/);

		const studioCss = readFileSync(join(pluginRoot, "src/studio/studio-projects.css"), "utf8");
		const searchInputBlock = studioCss.match(/\.cc-search-wrap input\s*\{[^}]*\}/)?.[0] ?? "";
		expect(searchInputBlock).toContain("font-family: inherit");
		expect(searchInputBlock).toContain("font-size: var(--od-text-sm)");
		expect(searchInputBlock).toContain("line-height: 1.4");
		expect(studioCss).toMatch(/\.cc-search-wrap input::placeholder\s*\{[^}]*color:\s*var\(--cc-text-3\)/);
		expect(studioCss).toMatch(/\.cc-search-wrap:focus-within\s*\{[^}]*box-shadow:/);

		const railCss = readFileSync(join(pluginRoot, "src/canvas/canvas-rail.css"), "utf8");
		const drawerTitle = railCss.match(/\.cc-drawer-title\s*\{[^}]*\}/)?.[0] ?? "";
		expect(drawerTitle).toContain("font-size: var(--od-text-body)");
		const titleBadge = railCss.match(/\.cc-drawer-title-group \.cc-badge\s*\{[^}]*\}/)?.[0] ?? "";
		expect(titleBadge).toContain("height: var(--od-space-20)");
		expect(titleBadge).toContain("padding: 0 var(--od-space-6)");

		const materialCss = readFileSync(join(pluginRoot, "src/canvas/material-square.css"), "utf8");
		const materialForm = materialCss.match(/\.cc-material-form input,[\s\S]*?\}/)?.[0] ?? "";
		expect(materialForm).toContain("font-size: var(--od-text-sm)");
		expect(materialForm).toContain("border-radius: var(--cc-radius-sm)");
		expect(materialForm).toContain("font-family: inherit");

		const subbarCss = readFileSync(join(pluginRoot, "src/canvas/canvas-subbar.css"), "utf8");
		expect(subbarCss).not.toMatch(/font-size:\s*10px;/);
		expect(subbarCss).toContain("font-size: var(--od-text-step-10)");
		const tabsRow = subbarCss.match(/\.cc-row1-tabs\s*\{[^}]*\}/)?.[0] ?? "";
		expect(tabsRow).toContain("flex: 1 1 auto");
		expect(tabsRow).toContain("width: 100%");
		const currentCanvasBlock = subbarCss.match(/\.cc-current-canvas\s*\{[^}]*\}/)?.[0] ?? "";
		expect(currentCanvasBlock).toContain("flex-shrink: 0");

		const materialOpenBlock = materialCss.match(/\.cc-material-open-templates\s*\{[^}]*\}/)?.[0] ?? "";
		expect(materialOpenBlock).toContain("height: var(--od-control)");
		expect(materialOpenBlock).toContain("border-radius: var(--cc-radius-sm)");
		expect(materialOpenBlock).toContain("font-size: var(--od-text-sm)");
		expect(globalBase).toContain(".cc-canvas-root");

		const subbarTsx = readFileSync(join(pluginRoot, "src/canvas/CanvasSubBar.tsx"), "utf8");
		expect(subbarTsx).not.toContain("icon-[lucide--square-dashed]");
		expect(subbarTsx).toContain("icon-[lucide--frame]");
	});

	it("keeps the workspace step tabs on the upstream pill-sm sizing", () => {
		const css = readFileSync(join(pluginRoot, "src/studio/remake-shell.css"), "utf8");
		const stepsBlocks = [...css.matchAll(/\.rmk-ws-steps\s*\{[^}]*\}/g)].map((match) => match[0]);
		expect(stepsBlocks.some((block) => block.includes("gap: var(--od-space-4)"))).toBe(true);
		const stepsLayout = stepsBlocks.find((block) => block.includes("overflow-x: auto")) ?? "";
		expect(stepsLayout).toContain("gap: var(--od-space-4)");
		const segmentBlocks = [...css.matchAll(/\.rmk-ws-segment\s*\{[^}]*\}/g)].map((match) => match[0]);
		expect(segmentBlocks.some((block) => block.includes("gap: var(--od-space-4)"))).toBe(true);
		const tabRule = css.match(/\.rmk-ws-steps \.rmk-tab,\s*[\s\S]*?\{[^}]*\}/)?.[0] ?? "";
		expect(tabRule).toContain("height: var(--od-control-sm)");
		expect(tabRule).toContain("padding: 0 var(--od-space-10)");
		expect(tabRule).toContain("font-size: var(--od-text-sm)");
		expect(tabRule).toContain("font-weight: var(--od-weight-regular)");
		const activeRule =
			css.match(/\.rmk-ws-steps \.rmk-tab\[aria-selected='true'\],[\s\S]*?\{[^}]*\}/)?.[0] ?? "";
		expect(activeRule).toContain("font-weight: var(--od-weight-medium)");
		// The old 26px dock-tab override that disagreed with the upstream pill size must stay gone.
		expect(css).not.toMatch(/\.rmk-ws-segment \.rmk-tab\s*\{[^}]*height:\s*26px/);
	});

	it("styles canvas tab close buttons", () => {
		expect(hasClass("cc-tab-close")).toBe(true);
		expect(allCss).toMatch(/\.cc-tab-close:hover \{/);
	});

	it("keeps asset card names scoped and the add button from shrinking", () => {
		const drawerCss = readFileSync(join(pluginRoot, "src/canvas/drawer-content.css"), "utf8");
		expect(drawerCss).toMatch(/\.cc-asset-add\s*\{[^}]*flex-shrink: 0/);
		const studioCss = readFileSync(join(pluginRoot, "src/studio/studio-assets.css"), "utf8");
		expect(studioCss).toContain(".cc-asset-card .cc-asset-name {");
		expect(studioCss).not.toMatch(/^\.cc-asset-name \{/m);
	});

	it("keeps the empty canvas box click-through and the canvas chevron right-aligned", () => {
		const workspaceCss = readFileSync(join(pluginRoot, "src/canvas/canvas-workspace.css"), "utf8");
		const boxBlock = workspaceCss.match(/\.cc-empty-canvas-box\s*\{[^}]*\}/)?.[0] ?? "";
		expect(boxBlock).toContain("pointer-events: none");
		const cardBlock = workspaceCss.match(/\.cc-empty-card\s*\{[^}]*\}/)?.[0] ?? "";
		expect(cardBlock).toContain("pointer-events: auto");
		const subbarCss = readFileSync(join(pluginRoot, "src/canvas/canvas-subbar.css"), "utf8");
		const labelBlock = subbarCss.match(/\.cc-current-canvas \.cc-tab-label\s*\{[^}]*\}/)?.[0] ?? "";
		expect(labelBlock).toContain("flex: 1 1 auto");
	});

	it("keeps related template cards at natural height and the detail dialog scrollable", () => {
		const detailCss = readFileSync(join(pluginRoot, "src/studio/template-detail.css"), "utf8");
		const bodyBlock = detailCss.match(/\.cc-tpl-dialog-body\s*\{[^}]*\}/)?.[0] ?? "";
		expect(bodyBlock).toContain("overflow-y: auto");
		expect(bodyBlock).toContain("min-height: 0");
		const cardBlock = detailCss.match(/\.cc-tpl-related-card\.ig-btn\s*\{[^}]*\}/)?.[0] ?? "";
		expect(cardBlock).toContain("display: flex");
		expect(cardBlock).toContain("flex-direction: column");
		expect(cardBlock).toContain("height: auto");
		expect(cardBlock).toContain("padding: 0");
		const coverBlock = detailCss.match(/\.cc-tpl-related-cover\s*\{[^}]*\}/)?.[0] ?? "";
		expect(coverBlock).toContain("flex: 0 0 auto");
		expect(coverBlock).toContain("aspect-ratio: 16 / 9");
	});

	it("keeps rich option menus, unified textarea grip, inner stage scroll and inspector tabs styled", () => {
		const dockCss = readFileSync(join(pluginRoot, "src/canvas/node-param-dock.css"), "utf8");
		const menuBlock = dockCss.match(/\.cc-option-menu-content\s*\{[^}]*\}/)?.[0] ?? "";
		expect(menuBlock).toContain("max-height:");
		expect(menuBlock).toContain("overflow-y: auto");
		expect(menuBlock).toContain("background: var(--cc-surface-1)");
		expect(menuBlock).toContain("border-radius: var(--cc-radius-lg)");
		const baseCss = readFileSync(join(pluginRoot, "src/styles/global-base.css"), "utf8");
		expect(baseCss).toMatch(/textarea::-webkit-resizer\s*\{[^}]*linear-gradient/);
		const remakeCss = readFileSync(join(pluginRoot, "src/studio/remake-shell.css"), "utf8");
		const stageRule =
			remakeCss.match(/\.rmk-workspace\[data-step='2'\] \.rmk-ws-stage,[\s\S]*?\{[^}]*\}/)?.[0] ?? "";
		expect(stageRule).toContain("overflow-y: auto");
		expect(remakeCss).toMatch(/\.rmk-ws-own-toggle:hover \.rmk-ws-own-radio\s*\{[^}]*background: transparent/);
		const tabsBlock = remakeCss.match(/\.rmk-workbench-inspector-tabs\s*\{[^}]*\}/)?.[0] ?? "";
		expect(tabsBlock).toContain("grid-template-columns: repeat(3, minmax(0, 1fr))");
		const activeTab = remakeCss.match(/\.rmk-workbench-inspector-tab\[aria-selected='true'\]\s*\{[^}]*\}/)?.[0] ?? "";
		expect(activeTab).toContain("background: var(--cc-surface-1)");
	});

	it("keeps host CSS layer order above Tailwind base and below utilities", () => {
		const hostEntries = [
			{
				styles: join(repoRoot, "apps/desktop/src/renderer/styles.css"),
				layerOrder: join(repoRoot, "apps/desktop/src/renderer/layer-order.css"),
			},
			{
				styles: join(repoRoot, "apps/desktop/src/plugin-view-host/styles.css"),
				layerOrder: join(repoRoot, "apps/desktop/src/plugin-view-host/layer-order.css"),
			},
		];
		for (const entry of hostEntries) {
			const styles = readFileSync(entry.styles, "utf8");
			const firstImport = /@import\s+["']([^"']+)["']/.exec(styles)?.[1];
			expect(firstImport).toBe("./layer-order.css");
			const layerOrder = readFileSync(entry.layerOrder, "utf8");
			const orderLine = "@layer theme, base, astravia-plugins, components, utilities;";
			expect(layerOrder).toContain(orderLine);
			const baseIndex = orderLine.indexOf("base");
			const pluginsIndex = orderLine.indexOf("astravia-plugins");
			expect(baseIndex).toBeGreaterThanOrEqual(0);
			expect(pluginsIndex).toBeGreaterThan(baseIndex);
		}
	});
});

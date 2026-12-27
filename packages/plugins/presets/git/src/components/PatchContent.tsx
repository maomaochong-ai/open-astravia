import type { DiffLineAnnotation, SelectedLineRange } from "@pierre/diffs";
import { PatchDiff } from "@pierre/diffs/react";
import type { PluginTranslate } from "@astravia-org/plugin-sdk";
import { useTranslation } from "@astravia-org/plugin-sdk";
import type { ReactNode } from "react";
import { Component, useLayoutEffect, useMemo, useRef } from "react";
import type { FileVersions } from "../git/fileVersions";
import { parseDiff } from "../git/parseDiff";
import { BinaryFilePreview } from "./BinaryFilePreview";
import { DiffView } from "./DiffView";
import { useHostMode } from "./hostTheme";

/**
 * If `@pierre/diffs` fails to render a patch (e.g. highlighter init), fall back
 * to the self-contained {@link DiffView} so the pane stays usable.
 */
class DiffErrorBoundary extends Component<{ patch: string; children: ReactNode }, { failed: boolean }> {
	state = { failed: false };

	static getDerivedStateFromError(): { failed: boolean } {
		return { failed: true };
	}

	componentDidUpdate(prev: { patch: string }): void {
		// 切到新 patch 时重置错误态，给富渲染器一次新机会。
		if (prev.patch !== this.props.patch && this.state.failed) this.setState({ failed: false });
	}

	render(): ReactNode {
		if (this.state.failed) return <DiffView patch={this.props.patch} />;
		return this.props.children;
	}
}

function localizeSkippedLines(node: HTMLElement, locale: string, t: PluginTranslate): void {
	for (const label of node.shadowRoot?.querySelectorAll<HTMLElement>("[data-unmodified-lines]") ?? []) {
		if (label.dataset.locale === locale) continue;
		const count = label.dataset.count ?? /^\d+/.exec(label.textContent ?? "")?.[0];
		if (!count) continue;
		label.dataset.count = count;
		label.dataset.locale = locale;
		label.textContent = t("diff.unmodified", { count });
	}
}

/** Row height of the diff text; the virtualizer estimates with it, so it must match the CSS below. */
const LINE_HEIGHT = 20;
/** Everything but the row height is the library's default. */
const METRICS = { hunkLineCount: 50, lineHeight: LINE_HEIGHT, diffHeaderHeight: 44, spacing: 8 };

/**
 * Panel look for the renderer's shadow DOM: one hairline runs down between line
 * numbers and code, taking the colour of the change beside it, and skipped
 * context is a quiet note with a rule rather than a filled band.
 */
const DIFF_CSS = `
[data-gutter] [data-gutter-buffer],
[data-gutter] [data-column-number],
[data-gutter] [data-separator] {
	border-right: 1px solid var(--border);
}
[data-column-number][data-line-type="change-addition"] { border-right-color: var(--diffs-addition-base); }
[data-column-number][data-line-type="change-deletion"] { border-right-color: var(--diffs-deletion-base); }
[data-gutter-buffer="annotation"] { border-right-color: var(--git-note); }
[data-indicators="classic"] [data-line] { padding-inline-start: 4ch; }
[data-indicators="classic"] [data-line-type="change-addition"][data-line]::before,
[data-indicators="classic"] [data-line-type="change-deletion"][data-line]::before { left: 1.5ch; }
[data-gutter] [data-separator-wrapper] { display: none; }
[data-unified] [data-content] [data-separator-wrapper],
[data-deletions] [data-content] [data-separator-wrapper] { display: flex; }
[data-separator-content] { gap: 12px; padding: 0 0 0 4ch; font-size: 12px; }
[data-separator-content]::after { content: ""; flex: 1; height: 1px; background: var(--border); }
`;

const DIFF_VARS = {
	"--diffs-bg": "var(--background)",
	"--diffs-bg-context-override": "var(--background)",
	"--diffs-bg-context-gutter-override": "var(--background)",
	"--diffs-bg-buffer-override": "var(--border)",
	"--diffs-bg-separator-override": "var(--background)",
	"--diffs-addition-color-override": "var(--git-added)",
	"--diffs-deletion-color-override": "var(--git-deleted)",
	"--diffs-font-size": "12px",
	"--diffs-line-height": `${LINE_HEIGHT}px`,
} as React.CSSProperties;

/**
 * Empties the renderer's shadow root whenever the diff is detached.
 *
 * React can detach a component and attach it again to the same DOM node
 * (StrictMode's second mount, a subtree hidden and shown again). The renderer
 * forgets its spacer elements on detach but leaves them in the shadow root, so
 * the next instance would draw below a blank block as tall as the whole diff.
 */
function CleanDetach({ children }: { children: ReactNode }): JSX.Element {
	const ref = useRef<HTMLDivElement>(null);
	useLayoutEffect(() => {
		const host = ref.current?.querySelector("diffs-container");
		return () => host?.shadowRoot?.replaceChildren();
	}, []);
	return <div ref={ref}>{children}</div>;
}

/**
 * Shared highlighted diff and fallback for working changes, the last turn and
 * commit history.
 *
 * Inside a `Virtualizer` (see `DiffStack`) only the lines near the viewport are
 * rendered. A wrapped diff line's height depends on the pane width, so without
 * it every width change (splitter drag, sidebar collapse, window resize)
 * re-flows the whole patch on the main thread — a few thousand lines costs tens
 * of milliseconds per frame and janks the entire window, since plugin panels
 * share the host renderer.
 */
export function PatchContent<A = undefined>({
	patch,
	diffStyle = "unified",
	annotations,
	renderAnnotation,
	onCommentRange,
	binaryVersions,
}: {
	patch: string;
	diffStyle?: "unified" | "split";
	/** Rows rendered under specific lines (review comments and their composer). */
	annotations?: DiffLineAnnotation<A>[];
	renderAnnotation?: (annotation: DiffLineAnnotation<A>) => ReactNode;
	/**
	 * Turns on the "+" beside hovered line numbers; dragging along the numbers
	 * first picks a range. Called with the lines the user wants to comment on.
	 */
	onCommentRange?: (range: SelectedLineRange) => void;
	/**
	 * Where the two versions of the file can be read. When git reports the change
	 * as binary, the file itself is previewed instead of the "cannot diff" notice.
	 * Keep the object stable across renders: a new one reloads the preview.
	 */
	binaryVersions?: FileVersions | null;
}): JSX.Element {
	const { t, locale } = useTranslation();
	const mode = useHostMode();
	const parsed = useMemo(() => parseDiff(patch), [patch]);
	const commentable = onCommentRange !== undefined;
	const translate = useRef(t);
	translate.current = t;
	const options = useMemo(
		() => ({
			// 与文件面板的编辑器同一套代码配色。
			theme: mode === "dark" ? "dark-plus" : "light-plus",
			diffStyle,
			overflow: "wrap" as const,
			disableFileHeader: true,
			diffIndicators: "classic" as const,
			hunkSeparators: "line-info-basic" as const,
			unsafeCSS: DIFF_CSS,
			// 渲染器把「N unmodified lines」写死成英文，渲染完按界面语言改写；locale 参与依赖，切语言会重渲染。
			onPostRender: (node: HTMLElement) => localizeSkippedLines(node, locale, translate.current),
			...(commentable
				? {
						enableGutterUtility: true,
						enableLineSelection: true,
						lineHoverHighlight: "number" as const,
						onGutterUtilityClick: (range: SelectedLineRange) => onCommentRange?.(range),
					}
				: {}),
		}),
		[mode, diffStyle, commentable, onCommentRange, locale],
	);

	if (parsed.binary && binaryVersions) return <BinaryFilePreview versions={binaryVersions} />;
	if (parsed.binary || parsed.lines.length === 0) return <DiffView patch={patch} />;
	return (
		<DiffErrorBoundary patch={patch}>
			{/* 虚拟滚动的渲染实例只认第一次拿到的差异，内容变了必须换一个实例。 */}
			<CleanDetach key={patch}>
				<PatchDiff<A>
					patch={patch}
					options={options}
					metrics={METRICS}
					style={DIFF_VARS}
					lineAnnotations={annotations}
					renderAnnotation={renderAnnotation}
					disableWorkerPool
				/>
			</CleanDetach>
		</DiffErrorBoundary>
	);
}

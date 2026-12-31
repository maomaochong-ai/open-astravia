import type { JSX, ReactNode } from "react";
import { TOOL_PANEL_DIVIDER, TOOL_PANEL_FRAME, TOOL_PANEL_HEADER, ToolPanelIcon } from "./ToolPanel";

export type DiffLineKind = "added" | "removed" | "context" | "meta";

export interface DiffLineView {
	text: string;
	kind: DiffLineKind;
	marker: string;
	content: string;
	rowClass: string;
	markerClass: string;
}

const CODE_AREA = "max-h-[420px] overflow-auto py-3 font-mono text-[12px] leading-[1.6]";

interface EditPanelProps {
	/** 头部标题，通常是文件名。 */
	title: string;
	/** 悬停标题时显示的完整路径。 */
	titleHint?: string;
	/** 编辑模式（如「分块编辑」）。undefined = 不显示。 */
	modeBadge?: string;
	/** 头部右侧：增删行数、复制按钮等。 */
	trailing?: ReactNode;
	children: ReactNode;
}

function EditPanel({ title, titleHint, modeBadge, trailing, children }: EditPanelProps): JSX.Element {
	return (
		<div className={TOOL_PANEL_FRAME}>
			<div className={TOOL_PANEL_HEADER}>
				<ToolPanelIcon icon="icon-[mdi--pencil]" />
				<div className="flex min-w-0 flex-1 items-baseline gap-2">
					<span className="min-w-0 truncate font-mono text-[12px] text-foreground/85" title={titleHint}>
						{title}
					</span>
					{modeBadge !== undefined && (
						<span className="shrink-0 text-[11px] text-muted-foreground/60">{modeBadge}</span>
					)}
				</div>
				{trailing}
			</div>
			{children}
		</div>
	);
}

export interface DiffPreviewViewProps {
	lines: readonly DiffLineView[];
	statsAdded: number;
	statsRemoved: number;
	title: string;
	titleHint?: string;
	modeBadge?: string;
	/** 头部最右侧的操作，例如复制按钮。 */
	action?: ReactNode;
}

export function DiffPreviewView({
	lines,
	statsAdded,
	statsRemoved,
	title,
	titleHint,
	modeBadge,
	action,
}: DiffPreviewViewProps): JSX.Element {
	return (
		<EditPanel
			title={title}
			titleHint={titleHint}
			modeBadge={modeBadge}
			trailing={
				<>
					<span className="flex shrink-0 items-center gap-1.5 font-mono text-[11px] tabular-nums">
						<span className="text-emerald-600 dark:text-emerald-400">+{statsAdded}</span>
						<span className="text-red-600 dark:text-red-400">-{statsRemoved}</span>
					</span>
					{action}
				</>
			}
		>
			<div className={CODE_AREA}>
				{/* 行底色要铺满最长的一行，横向滚动时才不会断开。 */}
				<div className="w-max min-w-full">
					{lines.map((line, index) => (
						<div key={`${index}-${line.text}`} data-diff-line={line.kind} className={`flex px-4 ${line.rowClass}`}>
							<span className={`w-4 shrink-0 select-none ${line.markerClass}`}>{line.marker}</span>
							<span className="whitespace-pre">{line.content}</span>
						</div>
					))}
				</div>
			</div>
		</EditPanel>
	);
}

export interface AnchorEditItemView {
	/** 定位文本（块首行；区间为「首行 – 末行」） */
	anchorLabel: string;
	/** 动作描述（替换/插入/删除，已本地化） */
	actionLabel: string;
	/** 新文本；null = 删除（无新文本） */
	text: string | null;
}

export interface AnchorEditsFallbackViewProps {
	title: string;
	titleHint?: string;
	/** 模式徽标（如「分块编辑」） */
	badge: string;
	items: readonly AnchorEditItemView[];
	/** 新文本为空时显示的说明。 */
	emptyLabel: string;
}

/** 分块模式的降级视图：diff 尚未产出时展示每块编辑的定位文本与新文本。 */
export function AnchorEditsFallbackView({
	title,
	titleHint,
	badge,
	items,
	emptyLabel,
}: AnchorEditsFallbackViewProps): JSX.Element | null {
	if (items.length === 0) return null;
	return (
		<EditPanel
			title={title}
			titleHint={titleHint}
			modeBadge={badge}
			trailing={<span className="shrink-0 text-[11px] tabular-nums text-muted-foreground/60">×{items.length}</span>}
		>
			{items.map((item, index) => (
				<div
					key={`${index}-${item.anchorLabel}`}
					className={`space-y-2 px-4 py-3 ${index > 0 ? TOOL_PANEL_DIVIDER : ""}`}
				>
					<div className="flex min-w-0 items-baseline gap-2 text-[11px] text-muted-foreground/70">
						<span className="min-w-0 truncate font-mono">{item.anchorLabel}</span>
						<span className="shrink-0 text-muted-foreground/60">{item.actionLabel}</span>
					</div>
					{item.text !== null && (
						<pre className="m-0 max-h-[200px] overflow-auto whitespace-pre-wrap break-words font-mono text-[12px] leading-[1.6] text-foreground/85">
							{item.text.length > 0 ? item.text : emptyLabel}
						</pre>
					)}
				</div>
			))}
		</EditPanel>
	);
}

export interface EditTextFallbackViewProps {
	title: string;
	titleHint?: string;
	oldText: string | null;
	newText: string | null;
	oldTextEmptyLabel: string;
	newTextEmptyLabel: string;
}

/** 精确文本模式的降级视图：diff 尚未产出时，先列被替换的文本，再列新文本。 */
export function EditTextFallbackView({
	title,
	titleHint,
	oldText,
	newText,
	oldTextEmptyLabel,
	newTextEmptyLabel,
}: EditTextFallbackViewProps): JSX.Element | null {
	if (oldText === null && newText === null) return null;
	return (
		<EditPanel title={title} titleHint={titleHint}>
			<div className={CODE_AREA}>
				{oldText !== null && (
					<pre className="m-0 whitespace-pre-wrap break-words bg-red-500/10 px-4 text-red-700 dark:text-red-300">
						{oldText.length > 0 ? oldText : oldTextEmptyLabel}
					</pre>
				)}
				{newText !== null && (
					<pre className="m-0 whitespace-pre-wrap break-words bg-emerald-500/10 px-4 text-emerald-700 dark:text-emerald-300">
						{newText.length > 0 ? newText : newTextEmptyLabel}
					</pre>
				)}
			</div>
		</EditPanel>
	);
}

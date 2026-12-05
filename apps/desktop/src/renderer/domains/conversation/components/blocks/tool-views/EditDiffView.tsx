import { AnchorEditsFallbackView, DiffPreviewView, EditTextFallbackView } from "@astravia-org/theme-ui/chat/EditDiffView";
import type { AnchorEditItemView, DiffLineView } from "@astravia-org/theme-ui/chat";
import { useTranslation } from "react-i18next";
import { formatSignedCount } from "./shared/format";
import { parseDiff } from "./shared/parse-diff";
import { getStringArg } from "./shared/parse-tool";

interface EditDiffBlock {
	args: Record<string, unknown>;
	uiDetails?: { diff?: string };
}

/**
 * edit 分块模式的单条编辑。当前字段是 oldText / oldEndText / newText；
 * 旧会话里还留着哈希锚点时代的 anchor / end_anchor / new_text / insert_after，一并宽松解析。
 */
interface BlockEditArg {
	oldText?: unknown;
	oldEndText?: unknown;
	newText?: unknown;
	anchor?: unknown;
	end_anchor?: unknown;
	new_text?: unknown;
	insert_after?: unknown;
}

/** 从工具参数里取分块编辑数组；精确文本模式返回 null。 */
function getBlockEdits(args: Record<string, unknown>): BlockEditArg[] | null {
	return Array.isArray(args.edits) ? (args.edits as BlockEditArg[]) : null;
}

const TARGET_LABEL_MAX = 60;

/** 定位文本可能是多行，徽标里只放首个非空行，过长截断。 */
function targetLabel(text: string): string {
	const firstLine =
		text
			.split("\n")
			.map((line) => line.trim())
			.find((line) => line.length > 0) ?? "";
	return firstLine.length > TARGET_LABEL_MAX ? `${firstLine.slice(0, TARGET_LABEL_MAX)}…` : firstLine;
}

function stringField(...values: unknown[]): string | null {
	for (const value of values) if (typeof value === "string") return value;
	return null;
}

function DiffPreview({ diff, blockMode }: { diff: string; blockMode: boolean }): JSX.Element {
	const { t } = useTranslation("chat");
	const { lines, stats } = parseDiff(diff);
	const net = stats.added - stats.removed;

	const viewLines: DiffLineView[] = lines.map((line) => {
		const rowClass =
			line.kind === "added"
				? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
				: line.kind === "removed"
					? "bg-red-500/10 text-red-700 dark:text-red-300"
					: line.kind === "meta"
						? "text-muted-foreground/45"
						: "text-foreground/70";
		const markerClass =
			line.kind === "added"
				? "text-emerald-600 dark:text-emerald-400"
				: line.kind === "removed"
					? "text-red-600 dark:text-red-400"
					: "text-muted-foreground/35";
		const marker = line.kind === "added" ? "+" : line.kind === "removed" ? "-" : " ";
		const content = line.kind === "added" || line.kind === "removed" ? line.text.slice(1) : line.text;
		return {
			text: line.text,
			kind: line.kind,
			marker,
			content,
			rowClass,
			markerClass,
		};
	});

	return (
		<DiffPreviewView
			lines={viewLines}
			statsAdded={stats.added}
			statsRemoved={stats.removed}
			netLabel={t("editDiff.netChangeLabel", { net: formatSignedCount(net) })}
			modeBadge={blockMode ? t("editDiff.block.badge") : undefined}
		/>
	);
}

/** 分块模式降级视图：diff 尚未产出（流式中或编辑被拒）时展示每块的定位文本与新文本。 */
function BlockEditsFallback({ edits }: { edits: BlockEditArg[] }): JSX.Element | null {
	const { t } = useTranslation("chat");
	const items: AnchorEditItemView[] = edits.map((edit) => {
		const start = stringField(edit.oldText, edit.anchor);
		const end = stringField(edit.oldEndText, edit.end_anchor);
		// 流式中 newText 可能还没到：未知不等于删除，只有明确的空串才是删除。
		const newText = stringField(edit.newText, edit.new_text);
		const isInsert = edit.insert_after === true;
		const isDelete = !isInsert && newText === "";
		const startLabel = start !== null && start.trim().length > 0 ? targetLabel(start) : t("editDiff.block.unknownTarget");
		return {
			anchorLabel: end !== null ? `${startLabel} – ${targetLabel(end)}` : startLabel,
			actionLabel: isInsert
				? t("editDiff.block.insertAfter")
				: isDelete
					? t("editDiff.block.delete")
					: end !== null
						? t("editDiff.block.replaceRange")
						: t("editDiff.block.replace"),
			text: isDelete || newText === null ? null : newText,
		};
	});

	return (
		<AnchorEditsFallbackView
			badge={t("editDiff.block.badge")}
			items={items}
			textPreviewLabels={{
				characterUnit: t("textPreview.characterUnit"),
				emptyLabel: t("textPreview.emptyLabel"),
				lineUnit: t("textPreview.lineUnit"),
			}}
		/>
	);
}

function EditTextFallback({ block }: { block: EditDiffBlock }): JSX.Element | null {
	const { t } = useTranslation("chat");
	const oldText = getStringArg(block.args, "oldText");
	const newText = getStringArg(block.args, "newText");
	if (oldText === null && newText === null) return null;

	return (
		<EditTextFallbackView
			oldText={oldText}
			newText={newText}
			oldTextEmptyLabel={t("editDiff.oldTextEmpty")}
			newTextEmptyLabel={t("editDiff.newTextEmpty")}
			textPreviewLabels={{
				characterUnit: t("textPreview.characterUnit"),
				emptyLabel: t("textPreview.emptyLabel"),
				lineUnit: t("textPreview.lineUnit"),
			}}
		/>
	);
}

/** Desktop adapter: parse tool block + i18n into props-driven theme-ui views. */
export function EditDiffView({ block }: { block: EditDiffBlock }): JSX.Element | null {
	const blockEdits = getBlockEdits(block.args);
	if (block.uiDetails?.diff) return <DiffPreview diff={block.uiDetails.diff} blockMode={blockEdits !== null} />;
	if (blockEdits !== null) return <BlockEditsFallback edits={blockEdits} />;
	return <EditTextFallback block={block} />;
}

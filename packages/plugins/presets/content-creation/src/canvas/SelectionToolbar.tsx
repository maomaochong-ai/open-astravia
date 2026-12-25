import { useTranslation } from "@astravia-org/plugin-sdk";
import {
	Button,
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuTrigger,
} from "@astravia-org/ui";
import type { ContentNodeAlignment, ContentNodeLayout } from "../node/layout";

interface SelectionToolbarProps {
	nodeIds: readonly string[];
	allLocked: boolean;
	onAlign: (alignment: ContentNodeAlignment) => void;
	onLayout: (layout: ContentNodeLayout) => void;
	onRunSelected: () => void;
	onDuplicate: () => void;
	onDelete: () => void;
	onToggleLock: () => void;
	onClearSelection: () => void;
}

const ALIGNMENTS: readonly ContentNodeAlignment[] = [
	"left",
	"center-x",
	"right",
	"top",
	"center-y",
	"bottom",
];

const ALIGN_LABEL_KEY: Record<ContentNodeAlignment, string> = {
	left: "selection.align.left",
	"center-x": "selection.align.centerX",
	right: "selection.align.right",
	top: "selection.align.top",
	"center-y": "selection.align.centerY",
	bottom: "selection.align.bottom",
};

export function SelectionToolbar({
	nodeIds,
	allLocked,
	onAlign,
	onLayout,
	onRunSelected,
	onDuplicate,
	onDelete,
	onToggleLock,
	onClearSelection,
}: SelectionToolbarProps) {
	const { t } = useTranslation();
	if (nodeIds.length <= 1) return null;

	return (
		<div
			className="otv-multiselect-bar nowheel nodrag"
			role="toolbar"
			aria-label={t("selection.toolbarLabel")}
			onPointerDown={(event) => event.stopPropagation()}
		>
			<span className="otv-multiselect-badge">{t("selection.count", { count: nodeIds.length })}</span>
			<span className="otv-multiselect-sep" aria-hidden="true" />
			<DropdownMenu>
				<DropdownMenuTrigger asChild>
					<Button type="button" size="xs" variant="ghost">
						{t("selection.align")}
					</Button>
				</DropdownMenuTrigger>
				<DropdownMenuContent align="start" className="z-[100] min-w-[9rem]">
					{ALIGNMENTS.map((alignment) => (
						<DropdownMenuItem key={alignment} onSelect={() => onAlign(alignment)}>
							{t(ALIGN_LABEL_KEY[alignment])}
						</DropdownMenuItem>
					))}
				</DropdownMenuContent>
			</DropdownMenu>
			<Button type="button" size="xs" variant="ghost" onClick={() => onLayout("row")}>
				{t("selection.layout.row")}
			</Button>
			<Button type="button" size="xs" variant="ghost" onClick={() => onLayout("column")}>
				{t("selection.layout.column")}
			</Button>
			<Button type="button" size="xs" variant="ghost" onClick={() => onLayout("grid")}>
				{t("selection.layout.grid")}
			</Button>
			<span className="otv-multiselect-sep" aria-hidden="true" />
			<Button
				type="button"
				size="xs"
				variant="primary"
				className="otv-multiselect-run-btn"
				onClick={onRunSelected}
				title={t("selection.runSelectedHint")}
				aria-label={t("selection.runSelected")}
			>
				<span className="icon-[lucide--play] block size-3 shrink-0" aria-hidden="true" />
				<span>{t("selection.runSelected")}</span>
			</Button>
			<Button
				type="button"
				size="icon-xs"
				variant="ghost"
				onClick={onToggleLock}
				title={t(allLocked ? "action.unlockNodes" : "action.lockNodes")}
				aria-label={t(allLocked ? "action.unlockNodes" : "action.lockNodes")}
			>
				{allLocked ? (
					<span className="icon-[lucide--lock-open] block size-4 shrink-0" aria-hidden="true" />
				) : (
					<span className="icon-[lucide--lock] block size-4 shrink-0" aria-hidden="true" />
				)}
			</Button>
			<Button
				type="button"
				size="icon-xs"
				variant="ghost"
				onClick={onDuplicate}
				title={t("action.duplicateNodes")}
				aria-label={t("action.duplicateNodes")}
			>
				<span className="icon-[lucide--copy] block size-4 shrink-0" aria-hidden="true" />
			</Button>
			<Button
				type="button"
				size="icon-xs"
				variant="ghost"
				className="otv-multiselect-danger"
				disabled={allLocked}
				onClick={onDelete}
				title={allLocked ? t("action.lockedNodeDeleteHint") : t("action.deleteNodes")}
				aria-label={t(allLocked ? "action.lockedNodeDeleteHint" : "action.deleteNodes")}
			>
				<span className="icon-[lucide--trash-2] block size-4 shrink-0" aria-hidden="true" />
			</Button>
			<span className="otv-multiselect-sep" aria-hidden="true" />
			<Button
				type="button"
				size="icon-xs"
				variant="ghost"
				onClick={onClearSelection}
				title={t("selection.clear")}
				aria-label={t("selection.clear")}
			>
				<span className="icon-[lucide--x] block size-4 shrink-0" aria-hidden="true" />
			</Button>
		</div>
	);
}

import type { DiffLineAnnotation, SelectedLineRange } from "@pierre/diffs";
import { useTranslation } from "@astravia-org/plugin-sdk";
import { FileIcon } from "@astravia-org/theme-ui/plugin-ui";
import { Button } from "@astravia-org/ui";
import type { ReactNode } from "react";
import { useMemo } from "react";
import type { FileVersions } from "../git/fileVersions";
import { parseDiff } from "../git/parseDiff";
import { splitPath } from "../git/paths";
import { SplitViewIcon, UnifiedViewIcon } from "./icons";
import { LineCounts } from "./LineCounts";
import { PatchContent } from "./PatchContent";
import type { DiffStyle } from "./useDiffStyle";
import type { PatchState } from "./usePatch";

/** One file of a {@link DiffStack}: a slim title that sticks while its diff, a rounded card, scrolls by. */
export function DiffSection<A = undefined>({
	path,
	origPath,
	active,
	state,
	diffStyle,
	onToggleDiffStyle,
	actions,
	banner,
	hideDiff = false,
	binaryVersions,
	annotations,
	renderAnnotation,
	onCommentRange,
}: {
	path: string;
	origPath?: string;
	/** The current file keeps its actions visible; the others show them on hover. */
	active: boolean;
	state: PatchState;
	diffStyle: DiffStyle;
	onToggleDiffStyle: () => void;
	actions?: ReactNode;
	/** A line above the diff about this file's state. */
	banner?: ReactNode;
	/** There is no diff to load (the file was too large to keep); the banner says why. */
	hideDiff?: boolean;
	binaryVersions?: FileVersions | null;
	annotations?: DiffLineAnnotation<A>[];
	renderAnnotation?: (annotation: DiffLineAnnotation<A>) => ReactNode;
	onCommentRange?: (range: SelectedLineRange) => void;
}): JSX.Element {
	const { t } = useTranslation();
	const { dir, name } = splitPath(path);
	const { patch, error } = state;
	const counts = useMemo(() => {
		if (!patch) return null;
		const { lines } = parseDiff(patch);
		return {
			additions: lines.filter((line) => line.type === "add").length,
			deletions: lines.filter((line) => line.type === "del").length,
		};
	}, [patch]);
	const nextStyle = diffStyle === "unified" ? "split" : "unified";
	const styleLabel = t(nextStyle === "split" ? "diff.switchToSplit" : "diff.switchToUnified");

	return (
		<>
			<div className="sticky top-0 z-10 flex h-8 items-center gap-2 bg-panel pl-3 pr-1">
				<span className="flex min-w-0 flex-1 items-center gap-2" title={origPath ? `${origPath} → ${path}` : path}>
					<FileIcon name={path} className="h-4 w-4" />
					<span className={`truncate text-[13px] font-medium text-foreground ${dir ? "shrink-0 max-w-full" : "min-w-0"}`}>{name}</span>
					<span className="min-w-0 truncate text-[11.5px] text-muted-foreground/80">
						{origPath ? `${origPath} → ${path}` : dir.replace(/\/$/, "")}
					</span>
					{counts && <LineCounts {...counts} className="text-[11.5px]" />}
				</span>
				<span
					className={`flex shrink-0 items-center gap-0.5 transition-opacity ${
						active ? "" : "not-group-hover/section:not-focus-within:opacity-0"
					}`}
				>
					{actions}
					<Button type="button" variant="ghost" size="icon-xs" onClick={onToggleDiffStyle} title={styleLabel} aria-label={styleLabel}>
						{nextStyle === "split" ? <SplitViewIcon className="size-3.5" /> : <UnifiedViewIcon className="size-3.5" />}
					</Button>
				</span>
			</div>
			{banner && <div className="px-3 pb-2 text-[12px] text-muted-foreground">{banner}</div>}
			{!hideDiff && (
				// 右边不留边距：滚动区一直为滚动条留着同样宽的一条，两侧看起来相等。
				<div className="mb-2 ml-2 overflow-clip rounded-lg bg-background">
					{error ? (
						<div className="whitespace-pre-wrap px-4 py-3 text-[12px] text-destructive">{error}</div>
					) : patch === null ? (
						// 给未加载的文件留出一段高度，否则几百个空标题会同时落进预加载范围。
						<div className="min-h-32 px-4 py-3 text-[12px] text-muted-foreground">{t("diff.loading")}</div>
					) : patch.trim().length === 0 ? (
						<div className="px-4 py-3 text-[12px] text-muted-foreground">{t("diff.empty")}</div>
					) : (
						<PatchContent<A>
							patch={patch}
							diffStyle={diffStyle}
							annotations={annotations}
							renderAnnotation={renderAnnotation}
							onCommentRange={onCommentRange}
							binaryVersions={binaryVersions}
						/>
					)}
				</div>
			)}
		</>
	);
}

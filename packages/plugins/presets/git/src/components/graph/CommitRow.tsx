import type { MouseEvent } from "react";
import { splitCommitSubject } from "../../git/commitSubject";
import type { CommitNode } from "../../git/types";

/** Distance of the fill from both edges, the same as a file row's. */
const ROW_INSET = 6;

type RefKind = "head" | "branch" | "tag";

/** Branch and tag names at a commit. HEAD is drawn on its dot, so it is only named when it stands alone. */
function refChips(refs: readonly string[]): Array<{ label: string; kind: RefKind }> {
	const named = refs.filter((ref) => ref !== "HEAD");
	if (named.length === 0) return refs.length > 0 ? [{ label: "HEAD", kind: "head" }] : [];
	return named.map((ref) => (ref.startsWith("tag: ") ? { label: ref.slice(5), kind: "tag" } : { label: ref, kind: "branch" }));
}

const CHIP_CLASS: Record<RefKind, string> = {
	head: "bg-foreground/10 text-foreground",
	branch: "bg-primary/15 text-[color-mix(in_srgb,var(--primary)_60%,var(--foreground))]",
	tag: "bg-amber-500/15 text-[var(--git-note)]",
};

/** A commit in the graph: what it did, and at the end where it sits or what it is about. */
export function CommitRow({
	node,
	selected,
	graphWidth,
	top,
	height,
	onContextMenu,
	onSelect,
}: {
	node: CommitNode;
	selected: boolean;
	graphWidth: number;
	top: number;
	height: number;
	onContextMenu?: (node: CommitNode, event: MouseEvent<HTMLElement>) => void;
	onSelect: (hash: string) => void;
}): JSX.Element {
	const refs = refChips(node.refs);
	const { title, topic } = splitCommitSubject(node.subject);
	return (
		<button
			type="button"
			aria-pressed={selected}
			// 悬停给出完整标题：行里去掉了前缀，也可能被截断。
			title={[node.subject, ...refs.map(({ label }) => label)].join("\n")}
			onContextMenu={(event) => onContextMenu?.(node, event)}
			onClick={() => onSelect(node.hash)}
			style={{ position: "absolute", top, height, left: ROW_INSET, right: ROW_INSET, paddingLeft: graphWidth - ROW_INSET }}
			className={`flex cursor-pointer items-center gap-2 rounded-md pr-1.5 text-left text-[12px] text-foreground outline-none transition-colors focus-visible:bg-accent/50 ${
				selected ? "bg-accent" : "hover:bg-accent/50"
			}`}
		>
			<span className="min-w-0 flex-1 truncate">{title}</span>
			{refs.length > 0 ? (
				<span className="flex min-w-0 max-w-[55%] shrink-0 gap-1 overflow-hidden">
					{refs.map(({ label, kind }) => (
						<span key={label} className={`min-w-0 truncate rounded px-1.5 text-[10.5px] font-medium leading-[18px] ${CHIP_CLASS[kind]}`}>
							{label}
						</span>
					))}
				</span>
			) : (
				topic && <span className="max-w-[35%] shrink-0 truncate text-[11px] text-muted-foreground/70">{topic}</span>
			)}
		</button>
	);
}

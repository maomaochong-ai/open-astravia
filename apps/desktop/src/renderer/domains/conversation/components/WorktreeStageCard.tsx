import { cn } from "@shared/lib/utils";
import type { ReactNode } from "react";

/** 与插件审批舞台同一套淡斜线，按语气染色。 */
const STRIPES = "repeating-linear-gradient(135deg, currentColor 0 1.5px, transparent 1.5px 9px)";

const TONES = {
	danger: { stripes: "text-destructive opacity-[0.06] dark:opacity-[0.09]", tag: "text-destructive" },
	success: {
		stripes: "text-emerald-500 opacity-[0.08] dark:opacity-[0.1]",
		tag: "text-emerald-600 dark:text-emerald-400",
	},
} as const;

/**
 * worktree 舞台左边的卡片（ADR-0172）：上半是染色淡斜线的名片区（图标、右上角小签、大字标题），
 * 下半是标签 / 值清单。
 */
export function WorktreeStageCard({
	tone,
	icon,
	tag,
	tagIcon,
	title,
	children,
}: {
	readonly tone: keyof typeof TONES;
	readonly icon: string;
	readonly tag: string;
	readonly tagIcon: string;
	readonly title: string;
	/** `WorktreeStageRow` 清单。 */
	readonly children: ReactNode;
}): JSX.Element {
	return (
		<div className="w-[min(460px,calc(100vw-64px))] overflow-hidden rounded-[22px] bg-muted dark:bg-white/[0.05]">
			<div className="relative px-7 pt-7 pb-8">
				<div aria-hidden className={cn("absolute inset-0", TONES[tone].stripes)} style={{ backgroundImage: STRIPES }} />
				<div className="relative flex items-center justify-between gap-4">
					<span className="flex size-12 items-center justify-center rounded-[14px] bg-background text-foreground">
						<span aria-hidden className={cn(icon, "h-6 w-6")} />
					</span>
					<span className={cn("inline-flex items-center gap-1.5 text-[12px]", TONES[tone].tag)}>
						<span aria-hidden className={cn(tagIcon, "h-3.5 w-3.5")} />
						{tag}
					</span>
				</div>
				<div
					className="relative mt-12 line-clamp-2 text-[26px] leading-tight font-semibold tracking-tight text-foreground"
					title={title}
				>
					{title}
				</div>
			</div>
			<dl className="flex flex-col gap-2.5 px-7 pt-5 pb-6 text-[13px]">{children}</dl>
		</div>
	);
}

export function WorktreeStageRow({ label, children }: { readonly label: string; readonly children: ReactNode }): JSX.Element {
	return (
		<div className="grid min-h-7 grid-cols-[88px_minmax(0,1fr)] items-center gap-4">
			<dt className="text-muted-foreground">{label}</dt>
			<dd className="flex min-w-0 items-center gap-2">{children}</dd>
		</div>
	);
}

/** 路径拆成灰色的父目录和醒目的末段；`struck` 给末段加删除线，表示它已经不在了。 */
export function WorktreePath({ path, struck = false }: { readonly path: string; readonly struck?: boolean }): JSX.Element {
	const cut = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\")) + 1;
	return (
		<span className="flex min-w-0 font-mono text-[12px]" title={path}>
			<span className="truncate text-muted-foreground">{path.slice(0, cut)}</span>
			<span
				className={cn(
					"max-w-full shrink-0 truncate font-medium text-foreground",
					struck && "line-through decoration-destructive/60",
				)}
			>
				{path.slice(cut)}
			</span>
		</span>
	);
}

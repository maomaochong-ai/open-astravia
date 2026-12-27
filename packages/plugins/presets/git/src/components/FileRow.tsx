import { FileIcon } from "@astravia-org/theme-ui/plugin-ui";
import type { MouseEvent, ReactNode } from "react";
import { useEffect, useRef } from "react";
import { splitPath } from "../git/paths";
import { ChevronIcon } from "./icons";

const INDENT = 14;

/**
 * The shell of every row in the panel's lists, sized like a row of the host's
 * file panel: a rounded fill set in from both edges of the list.
 */
function Row({
	title,
	depth = 0,
	filled,
	current,
	pressed,
	expanded,
	meta,
	action,
	onClick,
	onContextMenu,
	children,
}: {
	title: string;
	depth?: number;
	filled: boolean;
	current: boolean;
	pressed?: boolean;
	expanded?: boolean;
	meta?: ReactNode;
	action?: ReactNode;
	onClick: (event: MouseEvent) => void;
	onContextMenu?: (event: MouseEvent) => void;
	children: ReactNode;
}): JSX.Element {
	const rowRef = useRef<HTMLDivElement>(null);

	// 右侧滚到别的文件时，列表里对应的行也要看得见。
	useEffect(() => {
		if (current) rowRef.current?.scrollIntoView?.({ block: "nearest" });
	}, [current]);

	return (
		<div
			ref={rowRef}
			className={`group/row mx-1.5 mb-px flex h-[26px] shrink-0 items-center rounded-md transition-colors ${
				filled ? "bg-accent" : "hover:bg-accent/50"
			}`}
		>
			<button
				type="button"
				onClick={onClick}
				onContextMenu={onContextMenu}
				title={title}
				aria-current={current || undefined}
				aria-pressed={pressed}
				aria-expanded={expanded}
				className="flex h-full min-w-0 flex-1 items-center gap-1.5 rounded-md pr-1.5 text-left text-[12px] text-foreground outline-none focus-visible:bg-accent/50"
				style={{ paddingLeft: 6 + depth * INDENT }}
			>
				{children}
				{meta && (
					<span
						className={`ml-auto flex shrink-0 items-center gap-1.5 text-[11px] text-muted-foreground ${
							action ? "group-focus-within/row:hidden! group-hover/row:hidden!" : ""
						}`}
					>
						{meta}
					</span>
				)}
			</button>
			{/* 占位而不是浮在上面：名字很长时会让出宽度，不会和按钮叠在一起。
			    宿主的工具类优先级高于插件：先写 hidden 再在悬停时改回来会被宿主压住，只能写成「没悬停才隐藏」。 */}
			{action && <span className="flex shrink-0 pr-0.5 not-group-hover/row:not-group-focus-within/row:hidden!">{action}</span>}
		</div>
	);
}

/** One file: the type icon of the host's file panel, its name, and what happened to it at the end. */
export function FileRow({
	path,
	origPath,
	depth,
	active = false,
	selected = false,
	dimmed = false,
	meta,
	action,
	onClick,
	onContextMenu,
}: {
	path: string;
	origPath?: string;
	/** Level in a tree. Without it the row stands alone and names its directory after the file. */
	depth?: number;
	/** Its diff is the one on screen. */
	active?: boolean;
	/** Part of a multi-selection. */
	selected?: boolean;
	/** Put back: struck through, still listed. */
	dimmed?: boolean;
	/** Line counts or a short tag at the end of the row. */
	meta?: ReactNode;
	/** Buttons that take the place of `meta` while the row is hovered or focused. */
	action?: ReactNode;
	onClick: (event: MouseEvent) => void;
	onContextMenu?: (event: MouseEvent) => void;
}): JSX.Element {
	const { dir, name } = splitPath(path);
	const inTree = depth !== undefined;
	return (
		<Row
			title={origPath ? `${origPath} → ${path}` : path}
			depth={depth}
			filled={active || selected}
			current={active}
			pressed={selected}
			meta={meta}
			action={action}
			onClick={onClick}
			onContextMenu={onContextMenu}
		>
			{/* 与目录行的箭头同宽，文件图标才和目录图标对齐。 */}
			{inTree && <span className="w-3 shrink-0" />}
			<FileIcon name={path} className={dimmed ? "opacity-40" : ""} />
			<span
				className={`max-w-full truncate ${dir && !inTree ? "shrink-0" : "min-w-0"} ${dimmed ? "text-muted-foreground line-through" : ""}`}
			>
				{name}
			</span>
			{!inTree && <span className="min-w-0 flex-1 truncate text-[11px] text-muted-foreground/70">{dir.replace(/\/$/, "")}</span>}
		</Row>
	);
}

/** One directory of a tree list; clicking folds it. */
export function DirRow({
	path,
	label,
	depth,
	collapsed,
	active,
	action,
	onClick,
	onContextMenu,
}: {
	path: string;
	label: string;
	depth: number;
	collapsed: boolean;
	/** The current file is folded away inside. */
	active: boolean;
	action?: ReactNode;
	onClick: () => void;
	onContextMenu?: (event: MouseEvent) => void;
}): JSX.Element {
	return (
		<Row
			title={path}
			depth={depth}
			filled={active}
			current={active}
			expanded={!collapsed}
			action={action}
			onClick={onClick}
			onContextMenu={onContextMenu}
		>
			<ChevronIcon className={`h-3 w-3 shrink-0 text-muted-foreground transition-transform ${collapsed ? "-rotate-90" : ""}`} />
			<FileIcon name={label} directory />
			<span className="min-w-0 truncate text-muted-foreground">{label}</span>
		</Row>
	);
}

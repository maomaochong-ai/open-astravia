import { splitPath } from "./paths";

/** How a list of files is laid out: one row each, or nested under their directories. */
export type ListMode = "flat" | "tree";

export type ListRow<T> =
	| { type: "file"; file: T; depth: number }
	| {
			type: "dir";
			/** Full path with a trailing slash; identifies the row. */
			path: string;
			/** What the row says: a chain of single directories is folded into one label. */
			label: string;
			depth: number;
			collapsed: boolean;
			/** Every file below, shown or not. */
			files: readonly T[];
	  };

interface HasPath {
	path: string;
}

/** Directories before files at every level, each group by name. */
function compareInTree(a: string, b: string): number {
	const left = splitPath(a);
	const right = splitPath(b);
	const leftDirs = left.dir.split("/").slice(0, -1);
	const rightDirs = right.dir.split("/").slice(0, -1);
	const shared = Math.min(leftDirs.length, rightDirs.length);
	for (let i = 0; i < shared; i++) {
		const order = (leftDirs[i] ?? "").localeCompare(rightDirs[i] ?? "");
		if (order !== 0) return order;
	}
	if (leftDirs.length !== rightDirs.length) return rightDirs.length - leftDirs.length;
	return left.name.localeCompare(right.name);
}

/**
 * The files in the order the list shows them. The diffs beside the list are
 * stacked in this same order, so the marked row moves down as they scroll.
 */
export function sortForList<T extends HasPath>(files: readonly T[], mode: ListMode): T[] {
	return [...files].sort((a, b) => (mode === "tree" ? compareInTree(a.path, b.path) : a.path.localeCompare(b.path)));
}

/** The rows to draw; files under a collapsed directory are left out. */
export function listRows<T extends HasPath>(files: readonly T[], mode: ListMode, collapsed: ReadonlySet<string>): ListRow<T>[] {
	const sorted = sortForList(files, mode);
	if (mode === "flat") return sorted.map((file) => ({ type: "file", file, depth: 0 }));

	const rows: ListRow<T>[] = [];
	const walk = (group: readonly T[], prefix: string, depth: number): void => {
		let i = 0;
		while (i < group.length) {
			const file = group[i] as T;
			const rest = splitPath(file.path).dir.slice(prefix.length);
			if (!rest) {
				rows.push({ type: "file", file, depth });
				i++;
				continue;
			}
			let dir = prefix + rest.slice(0, rest.indexOf("/") + 1);
			let end = i;
			while (end < group.length && splitPath((group[end] as T).path).dir.startsWith(dir)) end++;
			const inside = group.slice(i, end);
			// 只有一个子目录、没有别的文件的目录并进同一行，窄列表里少占几级缩进。
			const deepest = splitPath((inside[0] as T).path).dir;
			while (dir.length < deepest.length) {
				const next = deepest.slice(0, deepest.indexOf("/", dir.length) + 1);
				if (!inside.every((item) => splitPath(item.path).dir.startsWith(next))) break;
				dir = next;
			}
			const isCollapsed = collapsed.has(dir);
			rows.push({ type: "dir", path: dir, label: dir.slice(prefix.length, -1), depth, collapsed: isCollapsed, files: inside });
			if (!isCollapsed) walk(inside, dir, depth + 1);
			i = end;
		}
	};
	walk(sorted, "", 0);
	return rows;
}

import { useState, type ReactNode } from "react";
import {
	ChevronRight,
	FileCode2,
	FileImage,
	FileJson,
	FileText,
	FileType,
	Folder,
	FolderOpen,
} from "lucide-react";
import { useTr } from "../../../../app/i18n";
import type { HostSession } from "../data";
import "./hive-files.css";

type FileState = "A" | "M";

type FileEntry = {
	name: string;
	path: string;
	state: FileState;
};

type FileNode = { key: string; name: string; file: FileEntry };

type DirNode = {
	kind: "dir";
	name: string;
	path: string;
	dirs: Map<string, DirNode>;
	files: FileNode[];
	order: ({ type: "dir"; key: string } | { type: "file"; node: FileNode })[];
};

/** 各会话对应的项目文件树（顺序即展示顺序）。 */
const FILES_BY_SESSION: Record<string, FileEntry[]> = {
	swarm: [
		{ name: "subscribe-form.tsx", path: "website/src/components", state: "A" },
		{ name: "subscribe.css", path: "website/src/components", state: "A" },
		{ name: "api/subscribe.ts", path: "website/src/routes", state: "M" },
		{ name: "en/swarm.json", path: "website/src/i18n", state: "M" },
	],
	github: [
		{ name: "pull-request-card.tsx", path: "packages/plugins/github", state: "A" },
		{ name: "issue-queue.ts", path: "packages/plugins/github", state: "M" },
		{ name: "ci-status.tsx", path: "packages/plugins/github", state: "M" },
	],
	git: [
		{ name: "CommandPalette.tsx", path: "apps/desktop/src/renderer", state: "M" },
		{ name: "shortcut.ts", path: "apps/desktop/src/renderer", state: "M" },
		{ name: "app.test.tsx", path: "apps/desktop/src/test", state: "M" },
	],
	design: [
		{ name: "design.json", path: "firn.astd", state: "M" },
		{ name: "today-frame.tsx", path: "firn.astd/frames", state: "A" },
		{ name: "runs-frame.tsx", path: "firn.astd/frames", state: "A" },
		{ name: "watch-frame.tsx", path: "firn.astd/frames", state: "M" },
		{ name: "home-frame.tsx", path: "firn.astd/frames", state: "A" },
		{ name: "theme.css", path: "firn.astd", state: "M" },
	],
	poster: [
		{ name: "brand-kit.md", path: "apps/design", state: "M" },
		{ name: "release-0.6.58.tsx", path: "apps/design", state: "A" },
		{ name: "release-0.6.58.png", path: "apps/design", state: "A" },
		{ name: "README.md", path: "packages", state: "M" },
		{ name: "package.json", path: "", state: "M" },
		{ name: "tsconfig.json", path: "", state: "M" },
	],
};

function iconKind(name: string): "code" | "style" | "data" | "doc" | "image" {
	const ext = name.slice(name.lastIndexOf(".") + 1).toLowerCase();
	if (ext === "css") return "style";
	if (ext === "json") return "data";
	if (ext === "md") return "doc";
	if (ext === "webp" || ext === "png" || ext === "jpg" || ext === "jpeg") return "image";
	return "code";
}

const ICONS: Record<string, typeof FileText> = {
	code: FileCode2,
	style: FileType,
	data: FileJson,
	doc: FileText,
	image: FileImage,
};

function createDir(name: string, path: string): DirNode {
	return { kind: "dir", name, path, dirs: new Map(), files: [], order: [] };
}

/** 按路径构建嵌套文件树，目录与文件顺序沿用数据中的插入顺序。 */
function buildTree(files: FileEntry[]): DirNode {
	const root = createDir("", "");
	for (const file of files) {
		const segments = `${file.path}/${file.name}`.split("/").filter(Boolean);
		const baseName = segments.pop() ?? file.name;
		let dir = root;
		for (const segment of segments) {
			const path = dir.path ? `${dir.path}/${segment}` : segment;
			let next = dir.dirs.get(segment);
			if (!next) {
				next = createDir(segment, path);
				dir.dirs.set(segment, next);
				dir.order.push({ type: "dir", key: segment });
			}
			dir = next;
		}
		const node: FileNode = { key: `${file.path}/${file.name}`, name: baseName, file };
		dir.files.push(node);
		dir.order.push({ type: "file", node });
	}
	return root;
}

function TreeNodes({
	dir,
	depth,
	activeKey,
	collapsed,
	onToggle,
	onSelect,
}: {
	dir: DirNode;
	depth: number;
	activeKey: string;
	collapsed: ReadonlySet<string>;
	onToggle: (path: string) => void;
	onSelect: (key: string) => void;
}): ReactNode {
	return dir.order.map((entry) => {
		if (entry.type === "dir") {
			const child = dir.dirs.get(entry.key);
			if (!child) return null;
			const open = !collapsed.has(child.path);
			return (
				<li key={`dir:${child.path}`}>
					<button
						className="host-files__dir"
						type="button"
						aria-expanded={open}
						title={child.path}
						style={{ paddingLeft: `${6 + depth * 14}px` }}
						onClick={() => onToggle(child.path)}
					>
						<ChevronRight
							className={open ? "host-files__chevron host-files__chevron--open" : "host-files__chevron"}
							size={12}
							aria-hidden="true"
						/>
						{open ? (
							<FolderOpen className="host-files__folder" size={14} aria-hidden="true" />
						) : (
							<Folder className="host-files__folder" size={14} aria-hidden="true" />
						)}
						<span className="host-files__name">{child.name}</span>
					</button>
					{open ? (
						<ul className="host-files__children">
							<TreeNodes
								dir={child}
								depth={depth + 1}
								activeKey={activeKey}
								collapsed={collapsed}
								onToggle={onToggle}
								onSelect={onSelect}
							/>
						</ul>
					) : null}
				</li>
			);
		}
		const { node } = entry;
		const kind = iconKind(node.file.name);
		const Icon = ICONS[kind] ?? FileText;
		const active = activeKey === node.key;
		return (
			<li key={`file:${node.key}`}>
				<button
					className={active ? "host-files__row is-active" : "host-files__row"}
					type="button"
					aria-pressed={active}
					title={node.file.path ? `${node.file.path}/${node.file.name}` : node.file.name}
					style={{ paddingLeft: `${6 + depth * 14}px` }}
					onClick={() => onSelect(node.key)}
				>
					<Icon className={`host-files__icon host-files__icon--${kind}`} size={14} aria-hidden="true" />
					<span className="host-files__name">{node.name}</span>
				</button>
			</li>
		);
	});
}

function HiveFilesInner({ session }: { session: HostSession }) {
	const t = useTr();
	const files = FILES_BY_SESSION[session.id] ?? [];
	const tree = buildTree(files);
	const [activeKey, setActiveKey] = useState(() => {
		const first = files[0];
		return first ? `${first.path}/${first.name}` : "";
	});
	const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set());

	const toggleDir = (path: string): void => {
		setCollapsed((prev) => {
			const next = new Set(prev);
			if (next.has(path)) next.delete(path);
			else next.add(path);
			return next;
		});
	};

	return (
		<div className="host-files">
			<header className="host-files__head">
				<p className="host-files__title">{t("项目文件")}</p>
			</header>
			<div className="host-files__body">
				<div className="host-files__tree" role="tree" aria-label={t("项目文件")}>
					{files.length === 0 ? (
						<div className="host-files__empty">
							<FolderOpen className="host-files__empty-icon" size={20} aria-hidden="true" />
							<span className="host-files__empty-title">{t("文件")}</span>
							<span className="host-files__empty-meta">{t("项目文件")}</span>
						</div>
					) : (
						<ul className="host-files__list">
							<TreeNodes
								dir={tree}
								depth={0}
								activeKey={activeKey}
								collapsed={collapsed}
								onToggle={toggleDir}
								onSelect={setActiveKey}
							/>
						</ul>
					)}
				</div>
			</div>
		</div>
	);
}

/** 活动栏「文件」视图：参考目标站点的项目文件树（纯树，无附加卡片）。 */
export function HiveFilesView({ session }: { session: HostSession }) {
	return <HiveFilesInner key={session.id} session={session} />;
}

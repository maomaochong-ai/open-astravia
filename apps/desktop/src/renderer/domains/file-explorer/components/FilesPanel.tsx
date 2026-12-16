import { FilesPanelView } from "@astravia-org/theme-ui/file-explorer/FilesPanelView";
import type { FileExplorerRevealRequest, FsEntry } from "@shared/store/atoms";
import { useEffect, useRef, type JSX } from "react";
import { useFilesPanelModel } from "../hooks/useFilesPanelModel";

interface FilesPanelProps {
	/** 显式根目录（项目详情页等无 active session 场景使用） */
	cwd?: string | null;
	/** 在树展开祖先目录并选中/聚焦这个文件（文件预览标签页使用）。 */
	focusPath?: string | null;
	/** 本面板实例的一次性定位请求（预览标签的「在文件树中定位」使用）。 */
	revealRequest?: FileExplorerRevealRequest | null;
	/** 同根目录并存的独立树应关掉，避免抢走全局定位请求。 */
	consumeGlobalRevealRequests?: boolean;
	/** 当前标签是否为前台：为 true 时把键盘焦点交给树里那个选中的文件。 */
	active?: boolean;
	/** 覆盖点击文件时的打开方式（预览标签页在自己的右侧面板切换预览）。 */
	onOpenFile?: (entry: FsEntry) => void;
	/** 在活动栏新标签页打开文件（文件树右键菜单）。 */
	onOpenInNewTab?: (entry: FsEntry) => void;
}

export function FilesPanel({
	cwd,
	focusPath = null,
	revealRequest = null,
	consumeGlobalRevealRequests = true,
	active = false,
	onOpenFile,
	onOpenInNewTab,
}: FilesPanelProps = {}): JSX.Element {
	const containerRef = useRef<HTMLDivElement>(null);
	const model = useFilesPanelModel(cwd, {
		focusPath,
		revealRequest,
		consumeGlobalRevealRequests,
		onOpenFile,
		onOpenInNewTab,
	});
	const { focusNonce, rootDir, loadingRoot } = model;
	const handledFocusNonceRef = useRef(0);
	useEffect(() => {
		const explicit = focusNonce !== handledFocusNonceRef.current;
		if ((!active && !explicit) || !rootDir) return;
		let cancelled = false;
		let frame = 0;
		const attempt = (): void => {
			if (cancelled) return;
			const tree = containerRef.current?.querySelector<HTMLElement>('[role="tree"]');
			if (tree) {
				tree.focus({ preventScroll: true });
				handledFocusNonceRef.current = focusNonce;
				return;
			}
			frame = requestAnimationFrame(attempt);
		};
		frame = requestAnimationFrame(attempt);
		return () => {
			cancelled = true;
			cancelAnimationFrame(frame);
		};
	}, [active, focusPath, focusNonce, rootDir, loadingRoot]);
	return (
		<div ref={containerRef} className="flex h-full min-h-0 min-w-0 flex-1 flex-col">
			<FilesPanelView {...model} />
		</div>
	);
}

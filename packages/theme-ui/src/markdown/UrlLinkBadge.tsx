import { useState } from "react";
import type { JSX, MouseEvent, ReactNode } from "react";
import { ContextMenuView } from "../shared/ContextMenuView";
import type { ContextMenuNode } from "../shared/ContextMenuView";

export interface UrlLinkMenuLabels {
	/** 按用户设置的默认方式打开，如「在 Astravia 中打开」。 */
	open: string;
	/** 另一种方式，如「在系统浏览器中打开」。 */
	openAlternate: string;
	copy: string;
}

/** `alternate` 为 true 表示不走默认方式，改用另一种（右键第二项或 ⌘/Ctrl+点击）。 */
export type OpenUrlHandler = (url: string, options?: { alternate?: boolean }) => void;

export interface UrlLinkBadgeProps {
	url: string;
	className: string;
	children: ReactNode;
	menuLabels?: UrlLinkMenuLabels;
	onOpen: OpenUrlHandler;
}

/** 消息里的网址徽标：左键按默认方式打开，⌘/Ctrl+点击换另一种，右键可选打开方式或复制链接。 */
export function UrlLinkBadge({ url, className, children, menuLabels, onOpen }: UrlLinkBadgeProps): JSX.Element {
	const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);

	const handleContextMenu = (event: MouseEvent<HTMLAnchorElement>): void => {
		if (!menuLabels) return;
		// 有选中文字时让会话的「复制 / 加入输入框」菜单接手。
		const selection = window.getSelection();
		if (selection && !selection.isCollapsed) return;
		event.preventDefault();
		event.stopPropagation();
		setMenu({ x: event.clientX, y: event.clientY });
	};

	const items: ContextMenuNode[] = menuLabels
		? [
				{
					kind: "item",
					id: "open",
					label: menuLabels.open,
					iconClassName: "icon-[solar--global-linear]",
					onSelect: () => onOpen(url),
				},
				{
					kind: "item",
					id: "open-alternate",
					label: menuLabels.openAlternate,
					iconClassName: "icon-[solar--square-top-down-linear]",
					onSelect: () => onOpen(url, { alternate: true }),
				},
				{ kind: "separator", id: "separator" },
				{
					kind: "item",
					id: "copy",
					label: menuLabels.copy,
					iconClassName: "icon-[solar--copy-linear]",
					onSelect: () => void navigator.clipboard?.writeText(url).catch(() => undefined),
				},
			]
		: [];

	return (
		<>
			<a
				href={url}
				title={url}
				className={className}
				onClick={(event) => {
					event.preventDefault();
					if (event.metaKey || event.ctrlKey) onOpen(url, { alternate: true });
					else onOpen(url);
				}}
				onContextMenu={handleContextMenu}
			>
				{children}
			</a>
			{menu ? <ContextMenuView items={items} x={menu.x} y={menu.y} onClose={() => setMenu(null)} /> : null}
		</>
	);
}

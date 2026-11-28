import { useAtom } from "jotai";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { Button } from "@astravia-org/ui";
import { ContextMenuView, type ContextMenuNode } from "@astravia-org/theme-ui/shared";
import {
	DEFAULT_SIDEBAR_SESSION_GROUPING,
	DEFAULT_SIDEBAR_SESSION_SORT,
	sidebarSessionGroupingAtom,
	sidebarSessionSortAtom,
} from "@shared/store/sidebar-session-view-atoms";

/**
 * 侧栏「视图」菜单：分组方式与排序方式。
 *
 * 与参照实现同形态——标题行只放一个「更多」按钮，两项设置各是一个子菜单。把它们拆成两个
 * 独立图标按钮会让标题行凭空多出两个看不出含义的按钮，而真正需要一眼看到的「新建项目」被挤小。
 */
export function SidebarSessionViewMenuButton(): JSX.Element {
	const { t } = useTranslation("project");
	const [grouping, setGrouping] = useAtom(sidebarSessionGroupingAtom);
	const [sort, setSort] = useAtom(sidebarSessionSortAtom);
	const [anchor, setAnchor] = useState<{ x: number; y: number } | null>(null);
	const close = useCallback(() => setAnchor(null), []);
	const triggerRef = useRef<HTMLButtonElement>(null);
	const wasOpenRef = useRef(false);

	// 菜单关闭后把焦点还给按钮：否则键盘用户按 Esc 后焦点落到 body，Tab 要从头开始。
	useEffect(() => {
		if (anchor) {
			wasOpenRef.current = true;
			return;
		}
		if (!wasOpenRef.current) return;
		wasOpenRef.current = false;
		triggerRef.current?.focus();
	}, [anchor]);

	const items: ContextMenuNode[] = [
		{
			kind: "submenu",
			id: "session-grouping",
			label: t("sidebar.view.grouping"),
			iconClassName: "icon-[solar--layers-minimalistic-linear]",
			items: [
				{
					kind: "item",
					id: "grouping-project",
					label: t("sidebar.view.groupByProject"),
					checked: grouping !== "flat",
					onSelect: () => {
						setGrouping(DEFAULT_SIDEBAR_SESSION_GROUPING);
						close();
					},
				},
				{
					kind: "item",
					id: "grouping-flat",
					label: t("sidebar.view.flat"),
					checked: grouping === "flat",
					onSelect: () => {
						setGrouping("flat");
						close();
					},
				},
			],
		},
		{
			kind: "submenu",
			id: "session-sort",
			label: t("sidebar.view.sort"),
			iconClassName: "icon-[solar--sort-vertical-linear]",
			items: [
				{
					kind: "item",
					id: "sort-updated",
					label: t("sidebar.view.sortUpdated"),
					checked: sort !== "created",
					onSelect: () => {
						setSort(DEFAULT_SIDEBAR_SESSION_SORT);
						close();
					},
				},
				{
					kind: "item",
					id: "sort-created",
					label: t("sidebar.view.sortCreated"),
					checked: sort === "created",
					onSelect: () => {
						setSort("created");
						close();
					},
				},
			],
		},
	];

	return (
		<>
			<Button
				ref={triggerRef}
				type="button"
				variant="ghost"
				size="icon-sm"
				aria-haspopup="menu"
				aria-expanded={anchor !== null}
				aria-label={t("sidebar.view.menu")}
				title={t("sidebar.view.menu")}
				className="text-muted-foreground hover:text-foreground"
				onClick={(event) => {
					const rect = event.currentTarget.getBoundingClientRect();
					setAnchor({ x: rect.left, y: rect.bottom + 4 });
				}}
			>
				<span aria-hidden="true" className="icon-[solar--menu-dots-bold] h-4 w-4" />
			</Button>
			{anchor ? createPortal(<ContextMenuView items={items} onClose={close} x={anchor.x} y={anchor.y} />, document.body) : null}
		</>
	);
}

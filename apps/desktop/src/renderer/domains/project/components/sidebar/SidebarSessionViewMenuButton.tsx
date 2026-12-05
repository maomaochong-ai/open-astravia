import { useAtom } from "jotai";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { ContextMenuView, type ContextMenuNode } from "@astravia-org/theme-ui/shared";
import { SidebarSectionActionButton } from "@astravia-org/theme-ui/sidebar/SidebarSectionActionButton";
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
			{/* 与对话区「更多」用同一个组件：项目区与对话区的标题行图标按钮必须同尺寸、同内边距，
			    否则悬停背景与图标位置差一两像素，两段标题行看上去就不齐。 */}
			<SidebarSectionActionButton
				ref={triggerRef}
				aria-haspopup="menu"
				expanded={anchor !== null}
				iconClassName="icon-[solar--menu-dots-bold]"
				label={t("sidebar.view.menu")}
				onClick={(event) => {
					const rect = event.currentTarget.getBoundingClientRect();
					setAnchor({ x: rect.left, y: rect.bottom + 4 });
				}}
			/>
			{anchor ? createPortal(<ContextMenuView items={items} onClose={close} x={anchor.x} y={anchor.y} />, document.body) : null}
		</>
	);
}

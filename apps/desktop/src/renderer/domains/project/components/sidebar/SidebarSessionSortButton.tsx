import { useAtom } from "jotai";
import { useTranslation } from "react-i18next";
import { Button } from "@astravia-org/ui";
import {
	DEFAULT_SIDEBAR_SESSION_SORT,
	sidebarSessionSortAtom,
	type SidebarSessionSort,
} from "@shared/store/sidebar-session-view-atoms";

/**
 * 侧栏排序切换：按回复时间 / 按创建时间。
 *
 * 用一个按钮循环切换而不是下拉菜单：只有两种取值，且切换的反馈立刻完整显示在下面的列表里，
 * 多一层菜单反而多一次点击。
 */
export function SidebarSessionSortButton(): JSX.Element {
	const { t } = useTranslation("project");
	const [sort, setSort] = useAtom(sidebarSessionSortAtom);
	const next: SidebarSessionSort = sort === "updated" ? "created" : DEFAULT_SIDEBAR_SESSION_SORT;
	const label = sort === "created" ? t("sidebar.view.sortCreated") : t("sidebar.view.sortUpdated");

	return (
		<Button
			type="button"
			variant="ghost"
			size="icon-sm"
			aria-label={t("sidebar.view.sortButton", { mode: label })}
			title={t("sidebar.view.sortButton", { mode: label })}
			className="text-muted-foreground hover:text-foreground"
			onClick={() => setSort(next)}
		>
			<span
				aria-hidden="true"
				className={
					sort === "created"
						? "icon-[solar--calendar-minimalistic-linear] h-4 w-4"
						: "icon-[solar--sort-vertical-linear] h-4 w-4"
				}
			/>
		</Button>
	);
}

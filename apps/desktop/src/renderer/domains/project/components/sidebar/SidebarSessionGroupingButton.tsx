import { useAtom } from "jotai";
import { useTranslation } from "react-i18next";
import { Button } from "@astravia-org/ui";
import {
	DEFAULT_SIDEBAR_SESSION_GROUPING,
	sidebarSessionGroupingAtom,
	type SidebarSessionGrouping,
} from "@shared/store/sidebar-session-view-atoms";

/**
 * 侧栏分组切换：按项目分组 / 平铺所有会话。
 *
 * 与排序按钮一样用单键循环：只有两种取值，切换结果立刻体现在下面的列表上。
 */
export function SidebarSessionGroupingButton(): JSX.Element {
	const { t } = useTranslation("project");
	const [grouping, setGrouping] = useAtom(sidebarSessionGroupingAtom);
	const next: SidebarSessionGrouping = grouping === "flat" ? DEFAULT_SIDEBAR_SESSION_GROUPING : "flat";
	const label = grouping === "flat" ? t("sidebar.view.flat") : t("sidebar.view.groupByProject");

	return (
		<Button
			type="button"
			variant="ghost"
			size="icon-sm"
			aria-label={t("sidebar.view.groupingButton", { mode: label })}
			title={t("sidebar.view.groupingButton", { mode: label })}
			className="text-muted-foreground hover:text-foreground"
			onClick={() => setGrouping(next)}
		>
			<span
				aria-hidden="true"
				className={
					grouping === "flat"
						? "icon-[solar--list-check-linear] h-4 w-4"
						: "icon-[solar--layers-minimalistic-linear] h-4 w-4"
				}
			/>
		</Button>
	);
}

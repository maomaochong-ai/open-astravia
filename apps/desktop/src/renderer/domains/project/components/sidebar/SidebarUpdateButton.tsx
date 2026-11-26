import { useAtomValue } from "jotai";
import { useTranslation } from "react-i18next";
import { SidebarUpdateIcon } from "@astravia-org/theme-ui/sidebar/SidebarUpdateIcon";
import { updaterStateAtom } from "@shared/store/updater-atoms";

/**
 * 侧栏顶栏的更新入口。
 *
 * 只在有更新可装、正在下载或待重启时出现；其余阶段（空闲、检查中、出错）不占位，
 * 否则侧栏顶部会长期挂着一枚点了没反应的图标。点击进设置里的更新页——那里有完整的
 * 版本说明与操作，侧栏这枚只做「有更新」的提示。
 */
export function SidebarUpdateButton({ onClick }: { onClick?: () => void }): JSX.Element | null {
	const { t } = useTranslation("settings");
	const state = useAtomValue(updaterStateAtom);

	if (state.phase === "idle" || state.phase === "checking" || state.phase === "error") return null;

	return (
		<button
			type="button"
			title={t("updaterNewVersion", { version: state.latestVersion ?? "" })}
			aria-label={t("updaterNewVersion", { version: state.latestVersion ?? "" })}
			onClick={onClick}
			className="relative flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
		>
			<SidebarUpdateIcon
				downloadProgressLabel={t("updaterDownloading", { progress: state.progress ?? 0 })}
				// 图标只区分「在下载 / 可装 / 待重启」，安装中与下载中同一形态。
				phase={state.phase === "installing" ? "downloading" : state.phase}
				progress={state.progress}
			/>
		</button>
	);
}

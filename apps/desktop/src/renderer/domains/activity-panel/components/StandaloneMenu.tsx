import { exitStandaloneModeAtom } from "@shared/store/activity-standalone-actions";
import {
	closeAllStandaloneActivityTabsAtom,
	standaloneActivityViewAtom,
} from "@shared/store/standalone-activity-atoms";
import { ButtonGroupItem } from "@astravia-org/ui/button-group";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuTrigger,
} from "@astravia-org/ui/dropdown-menu";
import { useAtomValue, useSetAtom } from "jotai";
import { useTranslation } from "react-i18next";

/** 独立模式下占用活动面板开关的位置。退出会换掉整页布局，收进菜单里免得误点。只放作用于当前会话的操作。 */
export function StandaloneMenu(): JSX.Element {
	const { t } = useTranslation("project");
	const hasTabs = useAtomValue(standaloneActivityViewAtom).tabs.length > 0;
	const exit = useSetAtom(exitStandaloneModeAtom);
	const closeAll = useSetAtom(closeAllStandaloneActivityTabsAtom);
	const label = t("standalone.menu");
	return (
		<DropdownMenu>
			<DropdownMenuTrigger asChild>
				<ButtonGroupItem
					title={label}
					aria-label={label}
					icon={<span aria-hidden className="icon-[solar--widget-linear] text-[14px]" />}
				/>
			</DropdownMenuTrigger>
			<DropdownMenuContent align="end" className="min-w-44">
				<DropdownMenuItem onSelect={() => exit()}>
					<span
						aria-hidden
						className="icon-[solar--sidebar-minimalistic-linear] size-4 shrink-0 -scale-x-100 text-muted-foreground"
					/>
					{t("standalone.exit")}
				</DropdownMenuItem>
				<DropdownMenuItem disabled={!hasTabs} onSelect={() => closeAll()}>
					<span aria-hidden className="icon-[solar--close-circle-linear] size-4 shrink-0 text-muted-foreground" />
					{t("standalone.closeAll")}
				</DropdownMenuItem>
			</DropdownMenuContent>
		</DropdownMenu>
	);
}

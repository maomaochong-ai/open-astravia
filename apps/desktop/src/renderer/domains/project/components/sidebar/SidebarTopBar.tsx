import { useAppIcon } from "@shared/hooks/useAppIcon";
import { SidebarTopBar as ThemeSidebarTopBar } from "@astravia-org/theme-ui/sidebar/SidebarTopBar";
import { useTranslation } from "react-i18next";
import { useAppIconPreview } from "@domains/settings/useAppIconPreview";
import { SquircleIcon } from "@domains/settings/components/SquircleIcon";
import { SidebarCommandMenuTrigger } from "./SidebarCommandMenuTrigger";
import { SidebarUpdateButton } from "./update/SidebarUpdateButton";

interface SidebarTopBarProps {
	className?: string;
	classNames?: {
		actions?: string;
		brand?: string;
		collapseButton?: string;
	};
	floating: boolean;
	onCollapse?: () => void;
}

/** Desktop adapter：注入 i18n 文案，品牌位放当前选中的应用图标（只在 Windows / Linux 显示，macOS 那里是红绿灯）。 */
export function SidebarTopBar({ className, classNames, floating, onCollapse }: SidebarTopBarProps): JSX.Element {
	const { t } = useTranslation("project");
	const { iconId } = useAppIcon();
	const iconPreview = useAppIconPreview(iconId);

	return (
		<ThemeSidebarTopBar
			className={className}
			classNames={classNames}
			actions={<SidebarUpdateButton />}
			groupedActions={<SidebarCommandMenuTrigger />}
			brandIcon={
				<span role="img" aria-label="Astravia" title="Astravia" className="flex shrink-0">
					<SquircleIcon src={iconPreview} className="size-[18px]" />
				</span>
			}
			floating={floating}
			labels={{
				hide: t("sidebar.hide"),
			}}
			onCollapse={onCollapse}
		/>
	);
}

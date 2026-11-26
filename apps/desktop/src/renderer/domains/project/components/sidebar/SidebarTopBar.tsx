import { SidebarTopBar as ThemeSidebarTopBar } from "@astravia-org/theme-ui/sidebar/SidebarTopBar";
import { useTranslation } from "react-i18next";
import { SidebarCommandMenuTrigger } from "./SidebarCommandMenuTrigger";
import { SidebarUpdateButton } from "./SidebarUpdateButton";
import { WorkspaceSwitcher } from "./WorkspaceSwitcher";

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

/** Desktop adapter: 只做 i18n 文案注入。 */
export function SidebarTopBar({ className, classNames, floating, onCollapse }: SidebarTopBarProps): JSX.Element {
	const { t } = useTranslation("project");

	return (
		<ThemeSidebarTopBar
			className={className}
			classNames={classNames}
			actions={
				<>
					<WorkspaceSwitcher />
					<SidebarCommandMenuTrigger />
				</>
			}
			brandTrailing={<SidebarUpdateButton />}
			floating={floating}
			labels={{
				hide: t("sidebar.hide"),
			}}
			onCollapse={onCollapse}
		/>
	);
}

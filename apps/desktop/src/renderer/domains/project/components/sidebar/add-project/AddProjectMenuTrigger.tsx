import { AddProjectMenuTriggerView } from "@astravia-org/theme-ui/sidebar/AddProjectMenuTriggerView";
import { useTranslation } from "react-i18next";
import type { AddProjectMenuProps } from "./types";

interface AddProjectMenuTriggerProps {
	onClick: () => void;
	open: boolean;
	variant: NonNullable<AddProjectMenuProps["variant"]>;
	/** `icon` 变体的显示方式：还没有项目时常驻，有项目后悬停标题行才出现。 */
	reveal?: "hover" | "always";
	iconClassName?: string;
}

export function AddProjectMenuTrigger({
	onClick,
	open,
	variant,
	reveal,
	iconClassName,
}: AddProjectMenuTriggerProps): JSX.Element {
	const { t } = useTranslation("project");
	return (
		<AddProjectMenuTriggerView
			label={t("actions.addProject")}
			onClick={onClick}
			open={open}
			variant={variant}
			reveal={reveal}
			iconClassName={iconClassName}
		/>
	);
}

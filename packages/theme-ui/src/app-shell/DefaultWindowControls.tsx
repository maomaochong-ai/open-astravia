import type { JSX } from "react";
import { useThemeComponent } from "@astravia-org/theme-sdk";
import type { WindowControlsComponentProps } from "@astravia-org/theme-sdk/app-shell";
import { ButtonGroup, useInButtonGroup } from "@astravia-org/ui/button-group";
import { cn } from "@astravia-org/ui/utils";
import { ThemeSurface } from "../appearance/ThemeSurface";
import { chromeButtonGroupVariant } from "../shared/platform";
import { WindowControlButton } from "./WindowControlButton";

/**
 * Windows / Linux 的最小化、最大化、关闭。按钮与页头按钮组的项同尺寸、无间距：
 * 已在某个按钮组里（页头把它交给活动面板开关那一组）时只出按钮，否则自己包一个玻璃按钮组。
 */
export function DefaultWindowControls({ className, classNames, model }: WindowControlsComponentProps): JSX.Element | null {
	const ThemeWindowControlButton = useThemeComponent("app.windowControlButton", WindowControlButton);
	const inGroup = useInButtonGroup();

	// macOS uses system traffic lights; do not reserve a 70px empty slot that
	// would squeeze PageHeader rightSlot (matches pre-migration host behavior).
	if (model.isMac) {
		return null;
	}

	const buttons = model.controls.map((control) => (
		<ThemeWindowControlButton
			key={control.kind}
			control={control}
			className={cn(classNames?.button, control.kind === "close" && classNames?.closeButton)}
			iconClassName={classNames?.icon}
		/>
	));

	if (inGroup) {
		return <>{buttons}</>;
	}

	return (
		<div className={cn("relative overflow-visible", className)} data-theme-surface-root="app.windowControls">
			<ThemeSurface slot="app.windowControls" />
			<ButtonGroup blur={false} variant={chromeButtonGroupVariant()} className="relative z-10">
				{buttons}
			</ButtonGroup>
		</div>
	);
}

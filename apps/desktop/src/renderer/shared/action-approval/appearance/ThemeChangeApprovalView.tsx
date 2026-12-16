import { ThemeChangeApprovalView as ThemeThemeChangeApprovalView } from "@astravia-org/theme-ui/action-approval/ThemeChangeApprovalView";
import { AppearanceActionPicker } from "./AppearanceActionPicker";
import type { ThemeChangeApprovalModel } from "./useThemeChangeApprovalModel";

export function ThemeChangeApprovalView(model: ThemeChangeApprovalModel): JSX.Element {
	return (
		<ThemeThemeChangeApprovalView
			{...model.stage}
			picker={
				<AppearanceActionPicker
					mode={model.mode}
					themeId={model.themeId}
					cursorStyle={model.cursorStyle}
					onModeChange={model.onModeChange}
					onThemeChange={model.onThemeChange}
					onCursorStyleChange={model.onCursorStyleChange}
				/>
			}
		/>
	);
}

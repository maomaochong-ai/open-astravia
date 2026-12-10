import { forwardRef, type ComponentPropsWithoutRef, type JSX } from "react";
import { ButtonGroup, ButtonGroupItem } from "@astravia-org/ui/button-group";
import { cn } from "@astravia-org/ui/utils";
import { chromeButtonGroupVariant } from "../shared/platform";

export interface SettingsMenuTriggerViewProps extends ComponentPropsWithoutRef<"button"> {
	/** Claw 在线状态徽章，仅在线时展示。 */
	readonly clawOnline?: boolean;
	readonly clawTitle?: string;
	/** 当前是否停在设置页，用于按钮组的高亮状态。 */
	readonly active?: boolean;
	readonly iconOnly?: boolean;
	readonly settingsFallbackLabel: string;
}

/**
 * 侧栏底栏设置按钮：与工作空间切换同一个按钮组语言，点击后直接进入设置页。
 *
 * 底栏高度有限，头像 + 昵称 + Claw 徽章挤成一排会把工作空间图标组压窄；身份信息在设置页里，
 * 这里只保留入口与在线圆点。
 */
export const SettingsMenuTriggerView = forwardRef<HTMLButtonElement, SettingsMenuTriggerViewProps>(
	function SettingsMenuTriggerView(
		{ className, clawOnline, clawTitle, active, iconOnly, settingsFallbackLabel, ...props },
		ref,
	): JSX.Element {
		const label = clawOnline && clawTitle ? `${settingsFallbackLabel} · ${clawTitle}` : settingsFallbackLabel;

		return (
			<ButtonGroup blur={false} variant={chromeButtonGroupVariant()} className="no-drag shrink-0">
				<ButtonGroupItem
					ref={ref}
					active={Boolean(active)}
					aria-label={label}
					title={label}
					icon={<span aria-hidden="true" className="icon-[solar--settings-minimalistic-linear] size-4 shrink-0" />}
					label={iconOnly ? undefined : settingsFallbackLabel}
					badge={
						clawOnline ? (
							<span aria-hidden="true" className="absolute top-1 right-1 size-1.5 rounded-full bg-primary" />
						) : undefined
					}
					className={cn(!iconOnly && "w-full justify-start", className)}
					{...props}
				/>
			</ButtonGroup>
		);
	},
);

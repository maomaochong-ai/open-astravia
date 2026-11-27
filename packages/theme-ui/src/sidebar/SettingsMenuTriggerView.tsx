import { forwardRef, type ComponentPropsWithoutRef, type JSX } from "react";
import { ButtonGroup, ButtonGroupItem } from "@astravia-org/ui/button-group";
import { chromeButtonGroupVariant } from "../shared/platform";
import { cn } from "@astravia-org/ui/utils";

export interface SettingsMenuTriggerViewProps extends ComponentPropsWithoutRef<"button"> {
	/** Claw 在线状态徽章，仅在线时展示。 */
	readonly clawOnline?: boolean;
	readonly clawTitle?: string;
	/** 展开列表是否打开，用于按钮组的选中态。 */
	readonly open: boolean;
	readonly settingsFallbackLabel: string;
}

/**
 * 侧栏底栏设置按钮：与工作空间切换同一个按钮组语言，只画图标。
 *
 * 底栏高度有限，头像 + 昵称 + Claw 徽章挤成一排会把工作空间图标组压窄；身份信息移进
 * 展开列表的账号区块，这里只保留入口与在线圆点（见 ADR-0193）。
 */
export const SettingsMenuTriggerView = forwardRef<HTMLButtonElement, SettingsMenuTriggerViewProps>(
	function SettingsMenuTriggerView(
		{ className, clawOnline, clawTitle, open, settingsFallbackLabel, ...props },
		ref,
	): JSX.Element {
		const label = clawOnline && clawTitle ? `${settingsFallbackLabel} · ${clawTitle}` : settingsFallbackLabel;

		return (
			<ButtonGroup blur={false} variant={chromeButtonGroupVariant()} className={cn("no-drag shrink-0", className)}>
				<ButtonGroupItem
					ref={ref}
					active={open}
					aria-pressed={open}
					aria-label={label}
					title={label}
					icon={<span aria-hidden="true" className="icon-[solar--settings-minimalistic-linear] size-4 shrink-0" />}
					badge={
						clawOnline ? (
							<span aria-hidden="true" className="absolute top-1 right-1 size-1.5 rounded-full bg-primary" />
						) : undefined
					}
					{...props}
				/>
			</ButtonGroup>
		);
	},
);

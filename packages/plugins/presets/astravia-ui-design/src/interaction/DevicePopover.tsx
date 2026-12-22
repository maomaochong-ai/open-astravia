import { useTranslation } from "@astravia-org/plugin-sdk";
import {
	ButtonGroup,
	ButtonGroupItem,
	DropdownMenuRadioGroup,
	DropdownMenuRadioItem,
	DropdownMenuSeparator,
} from "@astravia-org/ui";
import { useState } from "react";
import { categoryIcons } from "../canvas/FrameSizeUi";
import type { InteractionMode } from "../astravia-design/interaction-mode";
import { formatSize, type Orientation, presetSize, SIZE_CATEGORIES } from "../astravia-design/size-presets";
import { type DeviceChoice, defaultCategory, resolveChoice } from "./device-choice";

interface DevicePopoverProps {
	mode: InteractionMode;
	/** 当前生效的设备预设；null = 跟随设计稿（或选的预设与设备类型对不上而被忽略）。 */
	device: DeviceChoice | null;
	onPickDevice(choice: DeviceChoice | null): void;
}

/** 「跟随设计稿」在单选组里的哨兵值。 */
const FOLLOW_VALUE = "__follow__";

/**
 * 设备预设菜单的内容（放在宿主 DropdownMenuContent 里）。
 *
 * 没有单独的「设备类型」：类型由选的预设所属的分类决定（见 device-choice.ts），
 * 再留一个独立的类型选择就会和预设互相冲突。
 * 预设与画布底部的尺寸面板同源（SIZE_CATEGORIES：Phone / Desktop / Watch / 纸张 / iPad），
 * 名称、像素、圆角、iPad 的横竖屏都一样，都能选。选了预设，交互视图的视口就是它的尺寸。
 * 分类与横竖屏用 Astravia ButtonGroup，预设列表用 Astravia 单选菜单项。
 */
export function DevicePopover({ mode, device, onPickDevice }: DevicePopoverProps) {
	const { t } = useTranslation();
	const [active, setActive] = useState(() => defaultCategory(device, mode));
	const [orientation, setOrientation] = useState<Orientation>(device?.orientation ?? "portrait");
	const category = SIZE_CATEGORIES.find((entry) => entry.id === active) ?? SIZE_CATEGORIES[0];
	const chosen = resolveChoice(device);
	const selectedPresetId =
		chosen && (!category.orientable || device?.orientation === orientation) ? chosen.preset.id : null;
	const radioValue = device === null ? FOLLOW_VALUE : (selectedPresetId ?? "");

	return (
		<div className="w-64 text-foreground">
			<div className="flex items-center justify-between gap-2 px-2 pb-1 pt-0.5">
				<span className="text-[11px] text-muted-foreground">{t("interaction.device")}</span>
				{category.orientable ? (
					<ButtonGroup variant="flat" className="shrink-0">
						{(["portrait", "landscape"] as const).map((option) => (
							<ButtonGroupItem
								key={option}
								label={t(`canvas.size.${option}`)}
								active={orientation === option}
								aria-pressed={orientation === option}
								onClick={() => setOrientation(option)}
								className="h-6! px-2! text-[11px]!"
							/>
						))}
					</ButtonGroup>
				) : null}
			</div>
			<ButtonGroup variant="flat" className="mb-1 flex w-full" role="tablist">
				{SIZE_CATEGORIES.map((entry) => (
					<ButtonGroupItem
						key={entry.id}
						role="tab"
						aria-selected={active === entry.id}
						aria-label={t(`canvas.size.category.${entry.id}`)}
						title={t(`canvas.size.category.${entry.id}`)}
						icon={categoryIcons[entry.id]}
						onClick={() => setActive(entry.id)}
						className={`flex-1 ${active === entry.id ? "bg-foreground/[0.1] text-foreground" : "text-muted-foreground hover:text-foreground"}`}
					/>
				))}
			</ButtonGroup>
			<div className="px-2 pb-1 text-[11px] text-muted-foreground">{t(`canvas.size.category.${category.id}`)}</div>
			<div className="max-h-56 overflow-y-auto">
				<DropdownMenuRadioGroup
					value={radioValue}
					onValueChange={(value) => {
						if (value === FOLLOW_VALUE) {
							onPickDevice(null);
							return;
						}
						const preset = category.presets.find((entry) => entry.id === value);
						if (!preset) return;
						onPickDevice({ id: preset.id, orientation: category.orientable ? orientation : "portrait" });
					}}
				>
					<DropdownMenuRadioItem value={FOLLOW_VALUE} textValue={t("interaction.device.follow")}>
						<span className="min-w-0 flex-1 truncate">{t("interaction.device.follow")}</span>
					</DropdownMenuRadioItem>
					<DropdownMenuSeparator />
					{category.presets.map((preset) => {
						const size = presetSize(category, preset, orientation);
						return (
							<DropdownMenuRadioItem
								key={preset.id}
								value={preset.id}
								textValue={preset.name}
								className="pr-8"
							>
								<span className="min-w-0 flex-1 truncate">{preset.name}</span>
								<span className="ml-auto shrink-0 pr-5 text-[11px] tabular-nums text-muted-foreground">
									{formatSize(size)}
								</span>
							</DropdownMenuRadioItem>
						);
					})}
				</DropdownMenuRadioGroup>
			</div>
		</div>
	);
}

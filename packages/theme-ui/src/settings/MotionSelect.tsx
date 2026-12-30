import type { JSX, ReactNode } from "react";
import {
	cn,
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuLabel,
	DropdownMenuRadioGroup,
	DropdownMenuRadioItem,
	DropdownMenuTrigger,
	SELECT_TRIGGER_CLASS,
} from "@astravia-org/ui";

/**
 * 设置页下拉：触发器与 `@astravia-org/ui` 的 Select 同皮，弹出的是通用 DropdownMenu 的玻璃外观。
 *
 * 不用 Radix Select 的条件 Content：SelectValue 依赖已挂载 Item 把文案 portal
 * 到触发器，Content 关闭卸载后触发器会空白。这里由触发器自己显示选中项的 label。
 */

export interface MotionSelectOption {
	readonly value: string;
	readonly label: ReactNode;
	readonly disabled?: boolean;
	/** 禁用时 title / 提示 */
	readonly title?: string;
	/** 所属分组的标题。相邻且同组的选项排在同一个标题下，选中后触发器显示「分组 · 选项」。 */
	readonly group?: string;
}

export interface MotionSelectProps {
	readonly value: string;
	readonly onValueChange: (value: string) => void;
	readonly options: readonly MotionSelectOption[];
	readonly placeholder?: string;
	readonly disabled?: boolean;
	/** 触发器额外 class（宽高等） */
	readonly triggerClassName?: string;
	readonly "aria-label"?: string;
}

/** 选项被截断时给 title 兜底：只有纯文本 label 能直接当悬停提示。 */
function textOf(label: ReactNode): string | undefined {
	return typeof label === "string" ? label : undefined;
}

interface OptionSection {
	readonly group: string | undefined;
	readonly options: MotionSelectOption[];
}

function sectionsOf(options: readonly MotionSelectOption[]): OptionSection[] {
	const sections: OptionSection[] = [];
	for (const option of options) {
		const last = sections.at(-1);
		if (last && last.group === option.group) last.options.push(option);
		else sections.push({ group: option.group, options: [option] });
	}
	return sections;
}

export function MotionSelect({
	value,
	onValueChange,
	options,
	placeholder,
	disabled,
	triggerClassName,
	"aria-label": ariaLabel,
}: MotionSelectProps): JSX.Element {
	const selected = options.find((option) => option.value === value);
	const display = selected?.label ?? placeholder ?? "";

	const renderOption = (option: MotionSelectOption): JSX.Element => (
		<DropdownMenuRadioItem
			key={option.value}
			value={option.value}
			disabled={option.disabled}
			title={option.title ?? textOf(option.label)}
		>
			<span className="min-w-0 flex-1 truncate">{option.label}</span>
		</DropdownMenuRadioItem>
	);

	return (
		// 会放在弹窗里，也常与整页设置同屏：modal 会锁住外层并触发整页样式重算。
		<DropdownMenu modal={false}>
			<DropdownMenuTrigger asChild>
				<button
					type="button"
					aria-label={ariaLabel}
					disabled={disabled}
					className={cn(
						// 与 @astravia-org/ui SelectTrigger 同皮
						"flex h-8 w-fit items-center justify-between gap-1.5 rounded-lg px-2.5 text-[12px] font-medium whitespace-nowrap transition-colors outline-none",
						SELECT_TRIGGER_CLASS,
						"disabled:cursor-not-allowed disabled:opacity-50",
						!selected && placeholder ? "text-muted-foreground" : "text-foreground",
						triggerClassName,
					)}
				>
					<span className="min-w-0 flex-1 truncate text-left">
						{selected?.group ? `${selected.group} · ` : null}
						{display}
					</span>
					<span className="icon-[mdi--chevron-down] ml-auto h-4 w-4 shrink-0 text-muted-foreground" />
				</button>
			</DropdownMenuTrigger>
			<DropdownMenuContent
				variant="glass"
				align="start"
				className={cn(
					// 面板宽度按选项内容撑开，只保证不窄于触发器：触发器按当前值自适应后可能很窄，
					// 固定成触发器宽度会把别的选项截成省略号。
					// 选项文案长度不受控（例如 shell 的安装路径），所以同时限制宽度上限并截断文字。
					"w-max min-w-(--radix-dropdown-menu-trigger-width) max-w-[min(360px,var(--radix-dropdown-menu-content-available-width))]",
					// 选项可能有几十上百个（按服务商列模型），超出时面板内滚动。
					"max-h-[min(360px,var(--radix-dropdown-menu-content-available-height))]",
				)}
			>
				<DropdownMenuRadioGroup value={value} onValueChange={onValueChange}>
					{sectionsOf(options).map((section, index) =>
						section.group === undefined ? (
							section.options.map(renderOption)
						) : (
							<div key={`group-${index}`} role="group" aria-label={section.group}>
								<DropdownMenuLabel aria-hidden="true" className="truncate">
									{section.group}
								</DropdownMenuLabel>
								{section.options.map(renderOption)}
							</div>
						),
					)}
				</DropdownMenuRadioGroup>
			</DropdownMenuContent>
		</DropdownMenu>
	);
}

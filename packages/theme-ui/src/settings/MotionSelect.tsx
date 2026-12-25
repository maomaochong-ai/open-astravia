import { useState, type JSX, type ReactNode } from "react";
import { AnimatePresence, motion } from "motion/react";
import { cn, Popover, PopoverContent, PopoverTrigger, SELECT_PANEL_CLASS, SELECT_TRIGGER_CLASS } from "@astravia-org/ui";

/**
 * 设置页 motion 下拉（对齐原 Agent 人设）。
 *
 * 不用 Radix Select 的条件 Content：SelectValue 依赖已挂载 Item 把文案 portal
 * 到触发器，Content 关闭卸载后触发器会空白。本组件用 Popover + 显式 label。
 *
 * 视觉与 `@astravia-org/ui` Select 默认皮一致。
 * 仅保留面板极轻淡入（无缩放/位移），选项列表不再逐项 stagger。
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
	const [open, setOpen] = useState(false);
	const selected = options.find((option) => option.value === value);
	const display = selected?.label ?? placeholder ?? "";

	const renderOption = (option: MotionSelectOption): JSX.Element => {
		const isSelected = option.value === value;
		return (
			<button
				key={option.value}
				type="button"
				disabled={option.disabled}
				title={option.title}
				onClick={() => {
					if (option.disabled) return;
					setOpen(false);
					onValueChange(option.value);
				}}
				className={cn(
					// 与 @astravia-org/ui SelectItem / 原 Agent 菜单项同皮
					"flex w-full items-center gap-2 rounded-md px-2 py-[5px] text-[12px] font-medium transition-colors outline-none",
					"disabled:pointer-events-none disabled:opacity-50",
					isSelected ? "bg-accent text-foreground" : "text-foreground hover:bg-accent",
				)}
			>
				<span
					className="min-w-0 flex-1 truncate whitespace-nowrap text-left"
					title={option.title ?? textOf(option.label)}
				>
					{option.label}
				</span>
				{isSelected ? (
					<span className="icon-[mdi--check] ml-auto h-3.5 w-3.5 shrink-0 text-primary" />
				) : null}
			</button>
		);
	};

	return (
		<Popover open={open} onOpenChange={setOpen}>
			<PopoverTrigger asChild>
				<button
					type="button"
					aria-label={ariaLabel}
					disabled={disabled}
					className={cn(
						// 与 @astravia-org/ui SelectTrigger 同皮（皮肤常量见 packages/ui/src/select.tsx）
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
			</PopoverTrigger>
			<AnimatePresence>
				{open ? (
					<PopoverContent
						forceMount
						asChild
						align="start"
						sideOffset={6}
						// asChild 时 className 会合并到 motion.div：背景/边框必须写在这里，
						// 勿用 bg-transparent（会盖掉 bg-popover，面板变「没背景」）
						className={cn(
							// 面板宽度按选项内容撑开，只保证不窄于触发器：触发器按当前值自适应后可能很窄，
							// 固定成触发器宽度会把别的选项截成省略号。
							// 但选项文案长度不受控（例如 shell 的安装路径），只靠 max-w 仍会让整条面板溢出窗口，
							// 所以同时限制宽度上限并让选项文字截断——截断比面板跑出屏幕好。
							"z-50 w-max min-w-[var(--radix-popover-trigger-width)] max-w-[min(360px,var(--radix-popover-content-available-width))]",
							// 选项可能有几十上百个（按服务商列模型），超出可用高度时面板内滚动
							"max-h-[min(360px,var(--radix-popover-content-available-height))] overflow-x-hidden overflow-y-auto",
							"gap-0 rounded-lg border bg-popover p-1 text-popover-foreground shadow-md outline-hidden",
							SELECT_PANEL_CLASS,
							"data-open:animate-none data-closed:animate-none",
						)}
						style={{ animation: "none" }}
					>
						<motion.div
							initial={{ opacity: 0 }}
							animate={{ opacity: 1 }}
							exit={{ opacity: 0 }}
							transition={{ duration: 0.12, ease: "easeOut" }}
						>
							{sectionsOf(options).map((section, index) =>
								section.group === undefined ? (
									section.options.map(renderOption)
								) : (
									<div key={`group-${index}`} role="group" aria-label={section.group}>
										<div
											aria-hidden="true"
											className="truncate px-2 pt-2 pb-1 text-[11px] text-muted-foreground"
										>
											{section.group}
										</div>
										{section.options.map(renderOption)}
									</div>
								),
							)}
						</motion.div>
					</PopoverContent>
				) : null}
			</AnimatePresence>
		</Popover>
	);
}

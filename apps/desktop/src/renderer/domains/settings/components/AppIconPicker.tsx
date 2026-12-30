import { cn } from "@shared/lib/utils";
import { StageDialogContent } from "@astravia-org/theme-ui/shared";
import { SELECT_TRIGGER_CLASS } from "@astravia-org/ui";
import { Dialog as DialogPrimitive } from "radix-ui";
import { useState } from "react";
import type { AppIconChoice } from "@/shared/app-icon";
import { AppIconHoneycomb } from "./AppIconHoneycomb";
import { SquircleIcon } from "./SquircleIcon";
import type { AppearanceAppIconOption } from "./useAppearanceSettingsModel";

/** 设置项右侧显示当前图标与名字，点开是舞台浮层，里面只有一块可拖动的图标表盘，点哪枚换哪枚。 */
export function AppIconPicker({
	options,
	labels,
	onSelect,
}: {
	options: AppearanceAppIconOption[];
	labels: { title: string; description: string; close: string };
	onSelect: (id: AppIconChoice) => void;
}): JSX.Element | null {
	const [open, setOpen] = useState(false);
	const current = options.find((option) => option.active) ?? options[0];
	if (!current) return null;
	return (
		<DialogPrimitive.Root open={open} onOpenChange={setOpen}>
			<DialogPrimitive.Trigger asChild>
				<button
					type="button"
					className={cn(
						"group flex h-10 items-center gap-2 rounded-lg px-2 text-[12px] font-medium outline-none transition-colors",
						SELECT_TRIGGER_CLASS,
					)}
				>
					<SquircleIcon src={current.preview} className="h-6 w-6 shrink-0" />
					<span className="min-w-0 flex-1 truncate text-left text-foreground">{current.label}</span>
					<span className="icon-[mdi--chevron-right] ml-auto h-4 w-4 shrink-0 text-muted-foreground" />
				</button>
			</DialogPrimitive.Trigger>
			<StageDialogContent
				closeLabel={labels.close}
				onOpenAutoFocus={(event) => event.preventDefault()}
				artwork={
					<>
						<DialogPrimitive.Title className="sr-only">{labels.title}</DialogPrimitive.Title>
						<DialogPrimitive.Description className="sr-only">{labels.description}</DialogPrimitive.Description>
						<AppIconHoneycomb options={options} onSelect={onSelect} onDismiss={() => setOpen(false)} />
					</>
				}
			/>
		</DialogPrimitive.Root>
	);
}

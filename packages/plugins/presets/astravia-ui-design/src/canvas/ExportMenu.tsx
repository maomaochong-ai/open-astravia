import { useTranslation } from "@astravia-org/plugin-sdk";
import {
	ButtonGroupItem,
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuSeparator,
	DropdownMenuSub,
	DropdownMenuSubContent,
	DropdownMenuSubTrigger,
	DropdownMenuTrigger,
} from "@astravia-org/ui";
import { Fragment, type JSX, useEffect, useState } from "react";

/** 下拉里的四个动作：范围（选中 / 全部）× 形态（图片 / PDF）。 */
export type MaterialAction = "selected-images" | "all-images" | "selected-pdf" | "all-pdf";

export interface MaterialProgress {
	done: number;
	total: number;
}

interface ExportMenuProps {
	selectedCount: number;
	totalCount: number;
	/** 非 null 表示正在导出：按钮显示进度，且不再接受新的动作。 */
	progress: MaterialProgress | null;
	onPick(action: MaterialAction): void;
	/** 「制作渲染图」：进渲染图工作台排版。 */
	onMakeMockup(): void;
	/** 窄档：按钮只留图标（导出进行中仍显示进度文字）。 */
	iconOnly?: boolean;
}

const icons = {
	download: (
		<svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden>
			<path d="M12 4v11" strokeLinecap="round" />
			<path d="M8 11l4 4 4-4" strokeLinecap="round" strokeLinejoin="round" />
			<path d="M4 15v3a3 3 0 003 3h10a3 3 0 003-3v-3" strokeLinecap="round" strokeLinejoin="round" />
		</svg>
	),
	chevron: (
		<svg viewBox="0 0 24 24" className="size-3" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
			<path d="M6 9l6 6 6-6" strokeLinecap="round" strokeLinejoin="round" />
		</svg>
	),
	mockup: (
		<svg viewBox="0 0 24 24" className="size-3.5 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
			<rect x="7" y="3" width="10" height="18" rx="2" />
			<path d="M11 18h2" strokeLinecap="round" />
		</svg>
	),
	image: (
		<svg viewBox="0 0 24 24" className="size-3.5 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
			<rect x="3" y="5" width="18" height="14" rx="2" />
			<path d="M3 16l5-5 4 4 3-3 6 6" strokeLinecap="round" strokeLinejoin="round" />
			<circle cx="16" cy="9" r="1.5" />
		</svg>
	),
	pdf: (
		<svg viewBox="0 0 24 24" className="size-3.5 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
			<path d="M7 3h7l5 5v13H7z" strokeLinejoin="round" />
			<path d="M14 3v5h5" strokeLinejoin="round" />
			<path d="M9 13h6M9 17h6" strokeLinecap="round" />
		</svg>
	),
};

interface Item {
	action: MaterialAction;
	icon: JSX.Element;
	label: string;
	disabled: boolean;
}

/**
 * 画布右上角的「导出」下拉，整颗按钮与菜单都用宿主 Astravia 的 ButtonGroupItem / DropdownMenu：
 * 「制作渲染图」进工作台排版；「导出 Frame」展开二级菜单，直接落文件。二级的四个选项按
 * 「图片 / PDF」分两组，各组里先选中后全部。没选中时选中项禁用而不是隐藏——让人知道这个能力存在。
 */
export function ExportMenu({ selectedCount, totalCount, progress, onPick, onMakeMockup, iconOnly = false }: ExportMenuProps) {
	const { t } = useTranslation();
	const [open, setOpen] = useState(false);
	const busy = progress !== null;

	// 导出一开始就收起菜单：进度显示在按钮上，菜单留着只会挡住它。
	useEffect(() => {
		if (busy) setOpen(false);
	}, [busy]);

	const items: Item[] = [
		{ action: "selected-images", icon: icons.image, label: t("canvas.download.selectedImages"), disabled: selectedCount === 0 },
		{ action: "all-images", icon: icons.image, label: t("canvas.download.allImages"), disabled: totalCount === 0 },
		{ action: "selected-pdf", icon: icons.pdf, label: t("canvas.download.selectedPdf"), disabled: selectedCount === 0 },
		{ action: "all-pdf", icon: icons.pdf, label: t("canvas.download.allPdf"), disabled: totalCount === 0 },
	];

	const label = busy ? t("canvas.download.running", { done: progress.done, total: progress.total }) : t("canvas.export.label");

	return (
		<DropdownMenu open={open} onOpenChange={setOpen} modal={false}>
			<DropdownMenuTrigger asChild>
				<ButtonGroupItem
					title={t("canvas.export.label")}
					aria-label={t("canvas.export.label")}
					aria-busy={busy || undefined}
					disabled={busy}
					active={open}
					icon={icons.download}
					label={
						iconOnly && !busy ? undefined : (
							<span className="flex items-center gap-1">
								<span className="whitespace-nowrap tabular-nums">{label}</span>
								{icons.chevron}
							</span>
						)
					}
				/>
			</DropdownMenuTrigger>
			<DropdownMenuContent
				align="end"
				side="bottom"
				className="min-w-44"
				onCloseAutoFocus={(event) => event.preventDefault()}
			>
				<DropdownMenuItem onSelect={onMakeMockup}>
					{icons.mockup}
					<span className="min-w-0 flex-1 truncate">{t("canvas.export.mockup")}</span>
				</DropdownMenuItem>
				<DropdownMenuSub>
					<DropdownMenuSubTrigger>
						{icons.image}
						<span className="min-w-0 flex-1 truncate">{t("canvas.export.frames")}</span>
					</DropdownMenuSubTrigger>
					<DropdownMenuSubContent className="min-w-52">
						{items.map((item, index) => (
							<Fragment key={item.action}>
								{index === 2 ? <DropdownMenuSeparator /> : null}
								<DropdownMenuItem disabled={item.disabled} onSelect={() => onPick(item.action)}>
									{item.icon}
									<span className="min-w-0 flex-1 truncate">{item.label}</span>
								</DropdownMenuItem>
							</Fragment>
						))}
					</DropdownMenuSubContent>
				</DropdownMenuSub>
			</DropdownMenuContent>
		</DropdownMenu>
	);
}

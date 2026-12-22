import { useTranslation } from "@astravia-org/plugin-sdk";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuLabel,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "@astravia-org/ui";
import type { GalleryDesign } from "./gallery-model";
import type { GalleryCard } from "./gallery-store";

export interface CardMenuAnchor {
	card: GalleryCard;
	/** 光标位置（视口坐标）。 */
	x: number;
	y: number;
}

interface CardContextMenuProps {
	anchor: CardMenuAnchor;
	onExport(design: GalleryDesign): void;
	onReveal(): void;
	onArchive(): void;
	onDelete(): void;
	onClose(): void;
}

const exportIcon = (
	<svg viewBox="0 0 24 24" className="size-3.5 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
		<path d="M12 3v12m0 0l-4-4m4 4l4-4M4 17v2a2 2 0 002 2h12a2 2 0 002-2v-2" strokeLinecap="round" strokeLinejoin="round" />
	</svg>
);

const revealIcon = (
	<svg viewBox="0 0 24 24" className="size-3.5 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
		<path d="M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2V7z" strokeLinejoin="round" />
	</svg>
);

const archiveIcon = (
	<svg viewBox="0 0 24 24" className="size-3.5 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
		<rect x="3" y="4" width="18" height="4" rx="1" />
		<path d="M5 8v11a1 1 0 001 1h12a1 1 0 001-1V8M10 12h4" strokeLinecap="round" />
	</svg>
);

const deleteIcon = (
	<svg viewBox="0 0 24 24" className="size-3.5 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
		<path d="M4 7h16M9 7V4h6v3M7 7l1 13h8l1-13M10 11v6M14 11v6" strokeLinecap="round" strokeLinejoin="round" />
	</svg>
);

/**
 * 卡片右键菜单，使用宿主 Astravia 的 DropdownMenu。
 *
 * 导出是**设计**级动作而卡片是**项目**级的：只有一份设计时直接导，多份时把歧义
 * 显式摊开给用户选，而不是替他挑一份。
 * 菜单以光标处一个 0×0 的虚拟锚点驱动 radix 菜单，保留「全局单例 + 视口坐标」模型。
 */
export function CardContextMenu({ anchor, onExport, onReveal, onArchive, onDelete, onClose }: CardContextMenuProps) {
	const { t } = useTranslation();
	const designs = anchor.card.designs;

	return (
		<DropdownMenu
			open
			modal={false}
			onOpenChange={(open) => {
				if (!open) onClose();
			}}
		>
			<DropdownMenuTrigger asChild>
				<span
					aria-hidden="true"
					className="fixed h-0 w-0"
					style={{ left: `${anchor.x}px`, top: `${anchor.y}px` }}
				/>
			</DropdownMenuTrigger>
			<DropdownMenuContent
				align="start"
				side="bottom"
				sideOffset={0}
				className="w-max min-w-[170px] max-w-[min(320px,calc(100vw-16px))]"
				onCloseAutoFocus={(event) => event.preventDefault()}
				onContextMenu={(event) => event.preventDefault()}
			>
				{designs.length === 1 ? (
					<DropdownMenuItem onSelect={() => onExport(designs[0])}>
						{exportIcon}
						<span className="min-w-0 flex-1 truncate">{t("gallery.menu.export")}</span>
					</DropdownMenuItem>
				) : (
					<>
						<DropdownMenuLabel>{t("gallery.menu.exportWhich")}</DropdownMenuLabel>
						{designs.map((design) => (
							<DropdownMenuItem key={design.astraviaDesignPath} onSelect={() => onExport(design)}>
								<span className="min-w-0 flex-1 truncate">{design.name}</span>
							</DropdownMenuItem>
						))}
					</>
				)}
				<DropdownMenuSeparator />
				<DropdownMenuItem onSelect={onReveal}>
					{revealIcon}
					<span className="min-w-0 flex-1 truncate">{t("gallery.menu.reveal")}</span>
				</DropdownMenuItem>
				<DropdownMenuItem onSelect={onArchive} className="text-destructive">
					{archiveIcon}
					<span className="min-w-0 flex-1 truncate">{t("gallery.menu.archive")}</span>
				</DropdownMenuItem>
				<DropdownMenuItem onSelect={onDelete} className="text-destructive">
					{deleteIcon}
					<span className="min-w-0 flex-1 truncate">{t("gallery.menu.delete")}</span>
				</DropdownMenuItem>
			</DropdownMenuContent>
		</DropdownMenu>
	);
}

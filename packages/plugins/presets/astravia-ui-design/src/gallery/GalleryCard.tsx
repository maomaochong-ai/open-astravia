import { useTranslation } from "@astravia-org/plugin-sdk";
import { fallbackPreviewBackground } from "./card-backdrop";
import { designCountBadge } from "./gallery-model";
import type { GalleryCard as GalleryCardData } from "./gallery-store";
import { formatRelativeTime } from "./relative-time";

interface GalleryCardProps {
	card: GalleryCardData;
	onOpen(): void;
	onContextMenu(event: React.MouseEvent): void;
}

/**
 * 一张卡：上方封面、下方 info。
 *
 * 卡片本身没有背景：只有上方 16:10 四边圆角的封面色块，标题与时间同排放在下面。
 * 全景图是原比例存的（frame 横排时会很扁），卡面统一比例才能排出整齐的网格，
 * 代价是很扁的全景只看得到中间一段。
 */
export function GalleryCard({ card, onOpen, onContextMenu }: GalleryCardProps) {
	const { t, locale } = useTranslation();
	const count = designCountBadge(card);
	const relative = formatRelativeTime(card.modifiedAt, locale);

	const relativeLabel = relative ?? t("gallery.card.justNow");

	return (
		<button
			type="button"
			onClick={onOpen}
			onContextMenu={onContextMenu}
			// 插件不引入 preflight：原生 <button> 在 Windows 上带着系统边框与圆角底，
			// 会围在封面外多出一圈框；这里显式清掉外观，只保留卡片自己的封面圆角。
			className="group flex w-full cursor-pointer appearance-none flex-col border-0 bg-transparent p-0 text-left font-[inherit] outline-none transition-transform duration-200 hover:-translate-y-0.5 focus-visible:rounded-xl focus-visible:ring-2 focus-visible:ring-ring"
		>
			<div className="relative aspect-[16/10] w-full overflow-hidden rounded-xl bg-muted/40">
				{card.coverDataUrl ? (
					<img
						src={card.coverDataUrl}
						alt=""
						className="h-full w-full object-cover transition duration-200 group-hover:scale-[1.02]"
						draggable={false}
					/>
				) : (
					// 还没在这台机器上开过画布：用多色离散渐变撑住卡面，至少每张卡都不一样。
					// 不在卡面中间写设计名或路径——项目名已在下方信息行，卡面只留安静的占位图形。
					<div
						className="flex h-full w-full items-center justify-center"
						style={{ backgroundImage: fallbackPreviewBackground(card.name, card.accent) }}
					>
						<span
							aria-hidden="true"
							className="icon-[solar--layers-minimalistic-linear] h-7 w-7 text-white/70"
						/>
					</div>
				)}
				{card.running ? (
					<span className="absolute right-2 top-2 flex items-center gap-1 rounded-full bg-black/55 px-2 py-0.5 text-[10px] text-white">
						<span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" />
						{t("gallery.card.running")}
					</span>
				) : null}
			</div>
			<div className="mt-2 flex items-center gap-2 px-1">
				<span className="min-w-0 truncate text-sm font-medium text-foreground">{card.name}</span>
				{count ? (
					<span className="shrink-0 text-[11px] text-muted-foreground">
						{t("gallery.card.designCount", { count })}
					</span>
				) : null}
				<span className="ml-auto shrink-0 text-xs text-muted-foreground">{relativeLabel}</span>
			</div>
		</button>
	);
}

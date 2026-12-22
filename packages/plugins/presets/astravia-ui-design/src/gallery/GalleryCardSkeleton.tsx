/**
 * 「我的设计」首次扫描时的占位卡：和 {@link GalleryCard} 同一副骨架（16:10 圆角封面 + 单行 info），
 * 数据到了直接原位换成真卡，版面不跳。
 */
export function GalleryCardSkeleton() {
	return (
		<div aria-hidden className="flex w-full animate-pulse flex-col">
			<div className="aspect-[16/10] w-full rounded-xl bg-accent/40" />
			<div className="mt-2 flex items-center justify-between gap-2 px-1">
				<span className="h-3.5 w-1/2 rounded bg-accent/60" />
				<span className="h-3 w-12 shrink-0 rounded bg-accent/40" />
			</div>
		</div>
	);
}

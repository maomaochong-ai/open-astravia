import type { JSX } from "react";

export interface IconLinkRow {
	readonly id: string;
	/** 图片地址。 */
	readonly icon: string;
	readonly title: string;
	readonly description: string;
	readonly onOpen: () => void;
}

/** 整块可点的一行：左边小图标，右边名称和一句说明。自带 8px 内边距，外层用 `-mx-2` 与正文对齐。 */
export function IconLinkRowView({ row }: { readonly row: IconLinkRow }): JSX.Element {
	return (
		<button
			type="button"
			onClick={row.onOpen}
			title={row.description}
			className="flex w-full min-w-0 items-center gap-2.5 rounded-lg px-2 py-1.5 text-left outline-none transition-colors hover:bg-foreground/5 focus-visible:ring-1 focus-visible:ring-ring"
		>
			<img src={row.icon} alt="" draggable={false} className="size-6 shrink-0 object-contain select-none" />
			<span className="min-w-0 flex-1">
				<span className="block truncate text-[12px] leading-snug font-medium text-foreground">{row.title}</span>
				<span className="block truncate text-[11px] leading-snug text-muted-foreground">{row.description}</span>
			</span>
		</button>
	);
}

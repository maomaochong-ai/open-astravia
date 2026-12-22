import type { ReactNode } from "react";

/**
 * 画廊首页的分区标题（「我的设计」「从一套风格开始」）。
 *
 * 首页只有一套分区语言：可选的标题 + 右侧动作，数量以纯文字放在同行最右侧。
 */
export interface SectionHeaderProps {
	/** 分区标题；不传时只保留右侧的数量、动作与附加控件。 */
	title?: string;
	/** 同行最右侧的纯文字数量，例如「4 个项目」。 */
	count?: string;
	/** 右端动作区，例如「查看全部」。 */
	action?: ReactNode;
	/** 最右侧的附加控件，例如可展开的搜索。 */
	trailing?: ReactNode;
}

export function SectionHeader({ title, count, action, trailing }: SectionHeaderProps) {
	return (
		<header className="mb-4 flex min-w-0 items-center gap-2">
			{title ? (
				<h2 className="shrink-0 text-[15px] font-semibold tracking-tight text-foreground">{title}</h2>
			) : null}
			<div className="flex-1" />
			{action}
			{count ? <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">{count}</span> : null}
			{trailing}
		</header>
	);
}

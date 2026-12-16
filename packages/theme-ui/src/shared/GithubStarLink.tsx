import type { JSX } from "react";
import { cn } from "@astravia-org/ui/utils";

export interface GithubStarLinkProps {
	readonly label: string;
	readonly onClick: () => void;
	/** 悬停提示与无障碍名称；省略时用 label。 */
	readonly title?: string;
	readonly className?: string;
}

/**
 * 「去 GitHub 给 Astravia 点 Star」的文字链接：GitHub 图标 + 虚线下划线文字，主题高亮色，无背景。
 * 字号跟随所在的文字行，可以直接接在一句话末尾。
 * 新会话页问候语、更新弹窗与版本介绍弹窗共用这一份，样式保持一致。
 */
export function GithubStarLink({ label, onClick, title, className }: GithubStarLinkProps): JSX.Element {
	const name = title ?? label;
	return (
		<button
			type="button"
			onClick={onClick}
			title={name}
			aria-label={name}
			className={cn(
				// 用普通行内元素而不是 inline-flex：inline-flex 的基线取自第一个子元素（图标）的底边，接在一句话后面会整体上浮。
				"inline rounded-sm bg-transparent whitespace-nowrap",
				"font-medium text-primary outline-none transition-colors hover:text-primary/80",
				"focus-visible:ring-2 focus-visible:ring-ring/50",
				className,
			)}
		>
			<span aria-hidden className="icon-[mdi--github] mr-1 inline-block size-[1.1em] align-[-0.2em]" />
			<span className="underline decoration-current/50 decoration-dashed decoration-1 underline-offset-[3px]">
				{label}
			</span>
		</button>
	);
}

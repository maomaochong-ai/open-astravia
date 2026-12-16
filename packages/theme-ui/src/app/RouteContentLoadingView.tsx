import type { JSX } from "react";

export function RouteContentLoadingView(): JSX.Element {
	return (
		<div
			className="flex h-full min-h-0 w-full flex-1 overflow-hidden px-8 pb-8 pt-5 [[data-header-overlay=true]_&]:pt-11"
			aria-busy="true"
		>
			<div className="mx-auto flex w-full max-w-5xl flex-col">
				{/* 顶栏标题始终由宿主 PageHeader 渲染；这里只占位正文内容，避免出现第二个标题。 */}
				<div className="grid grid-cols-[repeat(auto-fill,minmax(280px,1fr))] gap-3">
					{Array.from({ length: 6 }, (_, index) => (
						<div
							key={index}
							className="h-32 animate-pulse rounded-xl border border-border/40 bg-card/30"
						/>
					))}
				</div>
			</div>
		</div>
	);
}

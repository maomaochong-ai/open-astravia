import type { JSX, ReactNode } from "react";

export interface SettingsPageShellViewProps {
	readonly loading?: boolean;
	readonly loadingLabel?: string;
	readonly children?: ReactNode;
	readonly footer?: ReactNode;
	readonly pb?: boolean;
}

/**
 * 设置子页的公共外壳：只负责内容栏宽度与加载态。
 * 标题、描述与右上角操作已交给全局页头（见宿主的 `useSettingsPageHeader`）。
 */
export function SettingsPageShellView({
	loading = false,
	loadingLabel,
	children,
	footer,
	pb = false,
}: SettingsPageShellViewProps): JSX.Element {
	return (
		<div className={`mx-auto w-full max-w-[680px] px-8 pt-2 pb-4${pb ? " pb-10" : ""}`}>
			{loading ? (
				<div className="flex items-center justify-center py-16">
					<span className="text-[13px] text-muted-foreground">{loadingLabel}</span>
				</div>
			) : (
				<>
					{children}
					{footer}
				</>
			)}
		</div>
	);
}

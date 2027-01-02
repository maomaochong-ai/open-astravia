/**
 * 站内图标：语义映射集中在这里，页面只按 key 取，不各自写 SVG。
 */
/** 宿主活动面板「蜂巢」标签图标：MDI `beehive-outline`，与桌面端 `swarm-tab.tsx` 保持一致。 */
export function HiveIcon({ size = 14, className }: { size?: number; className?: string }) {
	return (
		<svg
			aria-hidden="true"
			width={size}
			height={size}
			viewBox="0 0 24 24"
			fill="currentColor"
			className={className}
		>
			<path d="M23 14.5c0-1.56-1.03-2.87-2.45-3.32c.28-.5.45-1.07.45-1.68c0-1.56-1.03-2.87-2.45-3.32c.28-.5.45-1.07.45-1.68C19 2.57 17.43 1 15.5 1h-7C6.57 1 5 2.57 5 4.5c0 .61.17 1.18.45 1.68C4.04 6.63 3 7.94 3 9.5c0 .61.17 1.18.45 1.68C2.04 11.63 1 12.94 1 14.5c0 1.26.67 2.34 1.67 2.96c-.42.57-.67 1.28-.67 2.04C2 21.43 3.57 23 5.5 23h13c1.93 0 3.5-1.57 3.5-3.5c0-.76-.25-1.47-.67-2.04c1-.62 1.67-1.7 1.67-2.96M8.5 3h7c.83 0 1.5.67 1.5 1.5S16.33 6 15.5 6h-7C7.67 6 7 5.33 7 4.5S7.67 3 8.5 3m-2 5h11c.83 0 1.5.67 1.5 1.5s-.67 1.5-1.5 1.5h-11C5.67 11 5 10.33 5 9.5S5.67 8 6.5 8M4 19.5c0-.83.67-1.5 1.5-1.5H9v3H5.5c-.83 0-1.5-.67-1.5-1.5M18.5 21H15v-3h3.5c.83 0 1.5.67 1.5 1.5s-.67 1.5-1.5 1.5m1-5h-4.68c-.42-1.16-1.52-2-2.82-2s-2.4.84-2.82 2H4.5c-.83 0-1.5-.67-1.5-1.5S3.67 13 4.5 13h15c.83 0 1.5.67 1.5 1.5s-.67 1.5-1.5 1.5" />
		</svg>
	);
}


/** 下载页平台图标：按参考站补齐 Apple / Windows / Linux / 手机端入口。 */
export type PlatformKind = "apple" | "windows" | "linux" | "mobile";

export function PlatformGlyph({
	kind,
	size = 18,
	className,
}: {
	kind: PlatformKind;
	size?: number;
	className?: string;
}) {
	if (kind === "windows") {
		return (
			<svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="currentColor" className={className}>
				<path d="M3 4.5 10.5 3.5v8H3v-7Zm8.5-1.15L21 2v9.5h-9.5v-8.15ZM3 12.5h7.5v8L3 19.5v-7Zm8.5 0H21V22l-9.5-1.35V12.5Z" />
			</svg>
		);
	}
	if (kind === "apple") {
		return (
			<svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="currentColor" className={className}>
				<path d="M16.37 12.6c-.02-2.2 1.8-3.26 1.88-3.31-1.02-1.5-2.62-1.7-3.18-1.73-1.36-.14-2.65.8-3.34.8-.7 0-1.75-.78-2.88-.76-1.48.02-2.85.86-3.61 2.18-1.54 2.67-.39 6.62 1.1 8.78.73 1.05 1.6 2.24 2.74 2.2 1.1-.04 1.52-.71 2.85-.71 1.32 0 1.7.71 2.85.69 1.18-.02 1.94-1.08 2.66-2.14.84-1.22 1.19-2.4 1.21-2.46-.03-.01-2.3-.88-2.32-3.52M14.26 5.96c.6-.73 1.01-1.74.9-2.75-.87.04-1.93.58-2.55 1.3-.56.64-1.05 1.68-.92 2.66.97.08 1.96-.49 2.57-1.21" />
			</svg>
		);
	}
	if (kind === "linux") {
		return (
			<svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="currentColor" className={className}>
				<path d="M12 2c-2.2 0-3.7 1.9-3.6 4.4.05 1.3-.5 2.3-1.3 3.5C5.8 11.8 5 13.5 5 15.2c0 1 .5 1.6 1.2 1.6.6 0 1.1-.4 1.5-1 .6 1.6 2.1 2.7 4.3 2.7s3.7-1.1 4.3-2.7c.4.6.9 1 1.5 1 .7 0 1.2-.6 1.2-1.6 0-1.7-.8-3.4-2-5.1-.8-1.2-1.35-2.2-1.3-3.5C15.7 3.9 14.2 2 12 2Zm-1.6 4.1a.9 1.1 0 1 1 0-2.2.9 1.1 0 0 1 0 2.2Zm3.2 0a.9 1.1 0 1 1 0-2.2.9 1.1 0 0 1 0 2.2ZM9.7 9.2c.8-.5 2.2-.5 3 0 .3.2.1.6-.2.6-.8-.2-1.8-.2-2.6 0-.3 0-.5-.4-.2-.6Zm2.3 1.4 1 1.9h-2l1-1.9Z" />
			</svg>
		);
	}
	return (
		<svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={className}>
			<rect x="6" y="2.5" width="12" height="19" rx="2.4" />
			<path d="M10 5.5h4M11 18.5h2" />
		</svg>
	);
}

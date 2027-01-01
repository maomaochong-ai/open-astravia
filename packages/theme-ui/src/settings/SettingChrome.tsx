import type { JSX, ReactNode } from "react";
import { cn } from "@astravia-org/ui";

/** Minimal section meta used by settings chrome (desktop registry satisfies this). */
export interface SettingSectionMeta {
	readonly id: string;
	readonly title?: string;
	readonly titleKey?: string;
}

/**
 * 卡片行分隔线：两端各让出 `px-4`（与内容缩进对齐）。浅色下 `border` 色偏重，降到 60%
 * 才不抢内容；深色维持原色。由 `SettingRow` 的 `border` 显式控制，不靠 `last:` 收线：
 * 调用方常在外面包一层搜索锚点 div，那样末行就不是最后一个子节点了。
 */
const SETTING_ROW_LINE_CLASS =
	"after:absolute after:inset-x-4 after:bottom-0 after:h-px after:bg-border/60 dark:after:bg-border";

/** 自有列表的行分隔线：行是直接兄弟节点时，末行自动收线。 */
export const settingRowDividerClass = cn(SETTING_ROW_LINE_CLASS, "last:after:hidden");


export function SettingRow({
	title,
	description,
	children,
	border = true,
	icon,
	titleBadge,
	descriptionMultiline = false,
}: {
	title: string;
	description?: string;
	children: ReactNode;
	border?: boolean;
	/** 标题前的图标，如品牌标识。 */
	icon?: ReactNode;
	/** 标题右侧的小徽标（如已下载/运行中）。 */
	titleBadge?: ReactNode;
	/** 描述较长时完整换行展示，不使用两行省略。 */
	descriptionMultiline?: boolean;
}): JSX.Element {
	return (
		<div
			className={cn("relative flex items-center justify-between gap-6 px-4 py-2.5", border && SETTING_ROW_LINE_CLASS)}
		>
			<div className="flex min-w-0 flex-1 basis-0 items-center gap-1.5">
				{icon ? <span className="mr-1 flex shrink-0 items-center text-foreground">{icon}</span> : null}
				<div className="min-w-0 flex-1 basis-0">
					<div className="flex min-w-0 items-center gap-1.5">
						<div className="truncate text-[13px] font-medium text-foreground" title={title}>
							{title}
						</div>
						{titleBadge}
					</div>
					{description && (
						<div
							className={cn(
								"mt-0.5 text-[12px] text-muted-foreground",
								descriptionMultiline ? "whitespace-normal break-words" : "line-clamp-2",
							)}
							title={description}
						>
							{description}
						</div>
					)}
				</div>
			</div>
			<div className="max-w-[min(100%,24rem)] shrink-0">{children}</div>
		</div>
	);
}

export function SettingSection({
	section,
	title,
	description,
	children,
	t,
}: {
	section: SettingSectionMeta;
	title?: ReactNode;
	description?: string;
	children: ReactNode;
	t?: (key: string) => string;
}): JSX.Element {
	const renderedTitle = title !== undefined ? title : t && section.titleKey ? t(section.titleKey) : section.title;
	const hasTitle =
		renderedTitle != null &&
		renderedTitle !== false &&
		!(typeof renderedTitle === "string" && renderedTitle.trim() === "");
	return (
		<div className="mb-6 py-1.5" data-setting-section-highlight-target={section.id}>
			{hasTitle &&
				(typeof renderedTitle === "string" ? (
					<h2
						id={section.id}
						className={cn("text-[15px] font-semibold text-foreground", description ? "mb-1" : "mb-3")}
					>
						{renderedTitle}
					</h2>
				) : (
					<div
						id={section.id}
						className={cn("text-[15px] font-semibold text-foreground", description ? "mb-1" : "mb-3")}
					>
						{renderedTitle}
					</div>
				))}
			{description && <p className="mb-3 text-[12px] text-muted-foreground">{description}</p>}
			<div
				id={hasTitle ? undefined : section.id}
				className="overflow-hidden rounded-xl bg-card [contain:layout_style]"
				data-setting-section-id={section.id}
			>
				{children}
			</div>
		</div>
	);
}

export function SettingHeading({
	section,
	title,
	className,
	t,
}: {
	section: SettingSectionMeta;
	title?: ReactNode;
	className?: string;
	t?: (key: string) => string;
}): JSX.Element {
	const renderedTitle = title ?? (t && section.titleKey ? t(section.titleKey) : section.title);
	return (
		<h2 id={section.id} className={cn("text-[15px] font-semibold text-foreground", className)}>
			{renderedTitle}
		</h2>
	);
}

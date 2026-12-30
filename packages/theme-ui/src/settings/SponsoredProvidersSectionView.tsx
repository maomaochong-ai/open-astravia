import type { JSX, ReactNode } from "react";
import { cn } from "@astravia-org/ui";
import { SettingSection, type SettingSectionMeta } from "./SettingChrome";

const SECTION: SettingSectionMeta = { id: "models-sponsored-providers" };

/** 「赞助供应商」：版式与预设服务商一致，行由调用方给出。 */
export function SponsoredProvidersSectionView({
	title,
	children,
}: {
	readonly title: string;
	readonly children: ReactNode;
}): JSX.Element {
	return (
		<div className="mt-6">
			<SettingSection section={SECTION} title={title}>
				{children}
			</SettingSection>
		</div>
	);
}

/** 只有介绍和链接的赞助行：对方还没有可直接启用的模型服务时用它。 */
export function SponsoredProviderLinkRowView({
	name,
	description,
	icon,
	linkLabel,
	onOpenLink,
}: {
	readonly name: string;
	readonly description: string;
	readonly icon: ReactNode;
	readonly linkLabel: string;
	readonly onOpenLink: () => void;
}): JSX.Element {
	return (
		<div className="border-b border-border last:border-b-0">
			<div className="flex min-h-14 items-center gap-3 px-5 py-3">
				{/* 占住可展开行的箭头位置，图标才能与它们对齐。 */}
				<span aria-hidden className="h-4 w-4 shrink-0" />
				{icon}
				<div className="flex min-w-0 items-center gap-2 text-[13px] font-medium text-foreground">
					<span className="truncate">{name}</span>
					<ProviderLink label={linkLabel} onClick={onOpenLink} />
				</div>
			</div>
			<ProviderIntro text={description} />
		</div>
	);
}

/** 赞助介绍：在名称行下面独立成块，从图标左缘一直排到卡片右边，长短都完整显示；每个换行是一段。 */
export function ProviderIntro({ text }: { readonly text: string }): JSX.Element {
	return (
		<div className="-mt-1 space-y-1.5 pr-5 pb-4 pl-12 text-[12px] leading-[1.7] break-words text-muted-foreground select-text">
			{text.split("\n").map((paragraph) => (
				<p key={paragraph}>{paragraph}</p>
			))}
		</div>
	);
}

/** 铺满所在区域的展开按钮。按钮里不能再放按钮，所以它与内容并列、盖在上面，行内链接再浮到它之上。 */
export function RowToggle({
	label,
	expanded,
	title,
	onToggle,
}: {
	readonly label: string;
	readonly expanded: boolean;
	readonly title?: string;
	readonly onToggle: () => void;
}): JSX.Element {
	return (
		<button
			type="button"
			aria-label={label}
			aria-expanded={expanded}
			title={title}
			onClick={onToggle}
			className="absolute inset-0 rounded-md outline-none focus-visible:ring-1 focus-visible:ring-ring"
		/>
	);
}

/** 名称右边的快捷链接，在浏览器里打开服务商网站。 */
export function ProviderLink({
	label,
	onClick,
}: {
	readonly label: string;
	readonly onClick: () => void;
}): JSX.Element {
	return (
		<button
			type="button"
			onClick={onClick}
			className="relative z-10 inline-flex shrink-0 items-center gap-0.5 rounded-sm text-[11px] font-normal text-primary outline-none transition-colors hover:text-primary/80 focus-visible:ring-1 focus-visible:ring-ring"
		>
			{label}
			<span aria-hidden className="icon-[mdi--arrow-top-right] h-3 w-3" />
		</button>
	);
}

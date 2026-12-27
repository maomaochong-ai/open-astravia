import {
	type ComponentPropsWithoutRef,
	type JSX,
	type ReactElement,
	type ReactNode,
	forwardRef,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import {
	Dialog,
	DialogContent,
	DialogHeader,
	DialogTitle,
	DialogTrigger,
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuTrigger,
	Popover,
	PopoverContent,
	PopoverTrigger,
	Tooltip,
} from "@astravia-org/ui";
import { SessionTopMenuItems } from "@astravia-org/ui/session-top-item";
import { cn } from "@astravia-org/ui/utils";
import { composerActionRowWidth, fitComposerActions } from "./composer-action-fit";
import type { HeaderActionBarItem } from "./HeaderActionBarView";
import { headerActionToneBadgeClass } from "./HeaderActionBarView";
import { ActionOverflowEntries } from "./HeaderActionOverflowMenu";

/**
 * 输入栏模型选择器左侧的一行插件动作。
 *
 * 每项与顶栏动作是同一份声明（点击 / 菜单 / 气泡），只是只有图标、外观跟输入栏的附件、语音按钮一致。
 * 这一行的宽度按「全部摊开」声明、可以被挤压：分到的宽度放不下时，从右往左收进最右边的收纳按钮，
 * 收纳里的项点开即用（菜单展开二级，气泡内联展开）。本组件只管渲染与测量，顺序由调用方决定。
 */

/** 悬停提示卡里的快捷入口，例如「设置」。 */
export interface ComposerActionLink {
	readonly id: string;
	readonly label: string;
	readonly icon?: ReactNode;
	readonly onSelect: () => void;
}

export type ComposerActionItem = Omit<HeaderActionBarItem, "label" | "labelRole" | "promoteWhenActive" | "retainWhenNarrow"> & {
	/** 正在处理：图标换成转圈，点击无效。 */
	readonly busy?: boolean;
	/** 排在提示卡标题右边的入口；收进收纳时不显示。 */
	readonly tooltipLinks?: readonly ComposerActionLink[];
	/** 提示卡里标题下面的一句说明；收进收纳时不显示。 */
	readonly tooltipDescription?: string;
};

export interface ComposerActionRowViewProps {
	readonly items: readonly ComposerActionItem[];
	readonly labels: {
		/** 收纳按钮的名称（悬浮提示与读屏）。 */
		readonly more: string;
	};
}

const BUTTON_CLASS =
	"relative flex size-7 shrink-0 items-center justify-center rounded-lg text-foreground outline-none transition-[transform,background-color] duration-150 ease-out hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-ring data-[state=open]:bg-accent/60 disabled:pointer-events-none disabled:opacity-30";
/** hover / press 缩放走 CSS：这一行常驻输入栏，和 InputBarToolbarButton 一样不用 motion。 */
const INTERACTION_CLASS = "will-change-transform hover:scale-[1.06] active:scale-[0.92]";
const SPINNER = <span className="icon-[solar--refresh-linear] size-3.5 animate-spin" />;

const POPOVER_WIDTH = {
	sm: "w-max max-w-[min(92vw,16rem)]",
	md: "w-max max-w-[min(92vw,24rem)]",
	lg: "w-max max-w-[min(92vw,32rem)]",
} as const;

function Badge({ badge, tone }: Pick<ComposerActionItem, "badge" | "tone">): JSX.Element | null {
	if (badge === undefined) return null;
	const color = headerActionToneBadgeClass(tone) ?? "bg-red-500";
	if (badge === true) return <span className={`absolute top-0.5 right-0.5 size-1.5 rounded-full ${color}`} />;
	return (
		<span
			className={`absolute -top-0.5 -right-0.5 flex h-3.5 min-w-3.5 items-center justify-center rounded-full px-1 text-[9px] leading-none font-semibold text-white tabular-nums ${color}`}
		>
			{badge > 99 ? "99+" : badge}
		</span>
	);
}

interface ActionButtonProps extends Omit<ComponentPropsWithoutRef<"button">, "title"> {
	readonly title: string;
	readonly icon: ReactNode;
	/** 原生悬浮提示；行内按钮平时用 HoverHint 代替，只在禁用时（收不到悬停）传。 */
	readonly tooltip?: string;
	readonly badge?: ComposerActionItem["badge"];
	readonly tone?: ComposerActionItem["tone"];
	readonly active?: boolean;
	readonly busy?: boolean;
}

/** 一格图标按钮；可以直接作为 Radix 触发器（`asChild`）使用。 */
const ActionButton = forwardRef<HTMLButtonElement, ActionButtonProps>(function ActionButton(
	{ title, icon, tooltip, badge, tone, active, busy, disabled, className, ...props },
	ref,
) {
	const inert = disabled || busy;
	return (
		<button
			ref={ref}
			type="button"
			title={tooltip}
			aria-label={title}
			aria-busy={busy || undefined}
			aria-pressed={active || undefined}
			disabled={inert}
			className={cn(BUTTON_CLASS, !inert && INTERACTION_CLASS, active && "bg-primary/10 text-primary", className)}
			{...props}
		>
			{/* 与右侧模型选择器的图标同高（14px），比顶栏按钮小一号；点击区域仍是 28px。 */}
			<span className="pointer-events-none flex size-3.5 items-center justify-center overflow-hidden text-[14px] [&>*]:max-h-3.5 [&>*]:max-w-3.5">
				{busy ? SPINNER : icon}
			</span>
			<Badge badge={badge} tone={tone} />
		</button>
	);
});

const HINT_LINK_ICON =
	"pointer-events-none flex size-3.5 shrink-0 items-center justify-center text-[14px] [&>*]:max-h-3.5 [&>*]:max-w-3.5";
const HINT_ICON_LINK =
	"flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground outline-none transition-colors hover:bg-foreground/[0.07] hover:text-foreground focus-visible:bg-foreground/[0.07] focus-visible:text-foreground";
/** 文字入口：主题色加粗、虚线下划线，像正文里的一个链接；悬停时下划线变实。 */
const HINT_TEXT_LINK =
	"inline rounded-sm font-semibold text-primary underline decoration-primary/50 decoration-dashed underline-offset-[3px] outline-none transition-colors hover:decoration-solid focus-visible:ring-2 focus-visible:ring-ring/60";

/**
 * 悬停按钮时的提示：标题，有说明时下面再排一句。插件给的入口分两种摆法：
 * 带图标的是标题右边的图标按钮（名称作悬浮提示）；不带图标的是文字链接，接在说明（没有说明时是标题下一行）的末尾，
 * 读起来是一句话里的一个去处，不像多出来的按钮。
 * 用通用 `Tooltip`：代替原生 title，入口才点得到；按下按钮、键盘焦点都不弹（理由见 `Tooltip`）。
 * `children` 是触发器（可以是另一个 Radix 触发器），提示的事件经 asChild 合并到它身上。
 */
function HoverHint({ item, children }: { readonly item: ComposerActionItem; readonly children: ReactElement }): JSX.Element {
	const links = item.tooltipLinks ?? [];
	const iconLinks = links.filter((link) => link.icon);
	const textLinks = links.filter((link) => !link.icon);
	const description = item.tooltipDescription;
	const tall = Boolean(description) || textLinks.length > 0;
	return (
		<Tooltip
			data-composer-action-hint={item.key}
			className={cn(tall ? "max-w-60 py-2 pl-3" : iconLinks.length > 0 && "py-1 pr-1", tall && (iconLinks.length > 0 ? "pr-1.5" : "pr-3"))}
			content={({ close }) => {
				const select = (link: ComposerActionLink) => {
					close();
					link.onSelect();
				};
				return (
					<div className={cn("flex min-w-0 gap-1.5", tall ? "items-start gap-3" : "items-center")}>
						<div className="min-w-0 flex-1">
							<p className={cn("font-medium", tall ? "leading-5" : "truncate")}>{item.title}</p>
							{tall ? (
								<p className="mt-0.5 text-[11.5px] leading-[1.15rem] text-muted-foreground">
									{description}
									{textLinks.map((link, index) => (
										<span key={link.id}>
											{description || index > 0 ? " " : null}
											<button type="button" onClick={() => select(link)} className={HINT_TEXT_LINK}>
												{link.label}
											</button>
										</span>
									))}
								</p>
							) : null}
						</div>
						{iconLinks.length > 0 ? (
							<div className="flex shrink-0 items-center">
								{iconLinks.map((link) => (
									<button
										key={link.id}
										type="button"
										title={link.label}
										aria-label={link.label}
										onClick={() => select(link)}
										className={HINT_ICON_LINK}
									>
										<span className={HINT_LINK_ICON}>{link.icon}</span>
									</button>
								))}
							</div>
						) : null}
					</div>
				);
			}}
		>
			{children}
		</Tooltip>
	);
}

function ItemButton({
	item,
	...props
}: { readonly item: ComposerActionItem } & ComponentPropsWithoutRef<"button">): JSX.Element {
	return (
		<ActionButton
			title={item.title}
			// 禁用的按钮收不到悬停、弹不出提示卡，退回原生提示，并把原因放在首位：只说「不可用」用户没法自救。
			tooltip={item.disabled ? (item.disabledReason ? `${item.disabledReason}\n${item.title}` : item.title) : undefined}
			icon={item.icon}
			badge={item.badge}
			tone={item.tone}
			active={item.active}
			busy={item.busy}
			disabled={item.disabled}
			data-composer-action={item.key}
			{...props}
		/>
	);
}

function InlineAction({ item }: { readonly item: ComposerActionItem }): JSX.Element {
	const [open, setOpen] = useState(false);
	const { behavior } = item;
	const trigger = <ItemButton item={item} />;
	if (behavior.type === "menu") {
		return (
			<DropdownMenu>
				<HoverHint item={item}>
					<DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
				</HoverHint>
				<DropdownMenuContent side="top" align="end" sideOffset={8} className="min-w-40">
					<SessionTopMenuItems items={behavior.items} />
				</DropdownMenuContent>
			</DropdownMenu>
		);
	}
	if (behavior.type === "popover") {
		const content = behavior.render({ close: () => setOpen(false) });
		const width = POPOVER_WIDTH[behavior.size ?? "md"];
		if (behavior.host === "dialog") {
			return (
				<Dialog open={open} onOpenChange={setOpen}>
					<HoverHint item={item}>
						<DialogTrigger asChild>{trigger}</DialogTrigger>
					</HoverHint>
					<DialogContent className={cn("max-h-[min(80vh,40rem)] overflow-auto", width)}>
						<DialogHeader>
							<DialogTitle className="text-[15px]">{behavior.dialogTitle ?? item.title}</DialogTitle>
						</DialogHeader>
						{content}
					</DialogContent>
				</Dialog>
			);
		}
		return (
			<Popover open={open} onOpenChange={setOpen}>
				<HoverHint item={item}>
					<PopoverTrigger asChild>{trigger}</PopoverTrigger>
				</HoverHint>
				<PopoverContent side="top" align="end" sideOffset={8} className={cn("max-h-[min(70vh,32rem)] overflow-auto", width)}>
					{content}
				</PopoverContent>
			</Popover>
		);
	}
	return (
		<HoverHint item={item}>
			<ItemButton item={item} onClick={behavior.onClick} />
		</HoverHint>
	);
}

/** 收纳里的项沿用顶栏「更多」的渲染；忙碌中的项在那里显示转圈且不可点。 */
function toTrayItem(item: ComposerActionItem): HeaderActionBarItem {
	return item.busy ? { ...item, icon: SPINNER, disabled: true } : item;
}

function Tray({ items, label }: { readonly items: readonly ComposerActionItem[]; readonly label: string }): JSX.Element {
	const [open, setOpen] = useState(false);
	const badged = items.find((item) => item.badge !== undefined);
	return (
		<DropdownMenu open={open} onOpenChange={setOpen}>
			<DropdownMenuTrigger asChild>
				<ActionButton
					title={label}
					tooltip={label}
					icon={<span className="icon-[solar--box-minimalistic-linear]" />}
					badge={badged ? true : undefined}
					tone={badged?.tone}
					data-composer-action-tray="true"
				/>
			</DropdownMenuTrigger>
			<DropdownMenuContent side="top" align="end" sideOffset={8} className="min-w-44">
				<ActionOverflowEntries items={items.map(toTrayItem)} onClose={() => setOpen(false)} />
			</DropdownMenuContent>
		</DropdownMenu>
	);
}

export function ComposerActionRowView({ items, labels }: ComposerActionRowViewProps): JSX.Element | null {
	const rowRef = useRef<HTMLDivElement>(null);
	const itemCount = items.length;
	const [shown, setShown] = useState<number>(() => itemCount);
	const itemCountRef = useRef(itemCount);
	itemCountRef.current = itemCount;

	const hasItems = itemCount > 0;
	useLayoutEffect(() => {
		setShown((prev) => Math.min(prev, itemCount));
		if (!hasItems) return;
		const row = rowRef.current;
		if (!row || typeof ResizeObserver === "undefined") return;
		const observer = new ResizeObserver(([entry]) => {
			const width = entry?.contentRect.width ?? 0;
			// 0 说明还没参与布局（隐藏中），当作没量到，别把所有按钮都收进去。
			const nextShown = fitComposerActions(itemCountRef.current, width > 0 ? width : null);
			setShown((prev) => (prev === nextShown ? prev : nextShown));
		});
		observer.observe(row);
		return () => observer.disconnect();
	}, [hasItems, itemCount]);

	if (!hasItems) return null;
	const clampedShown = Math.min(shown, itemCount);
	const inline = items.slice(0, clampedShown);
	const stowed = items.slice(clampedShown);
	return (
		<div
			ref={rowRef}
			data-composer-actions="true"
			// 宽度按「全部摊开」声明，挤压优先落在这一行（shrink 远大于模型选择器），放不下的进收纳；
			// 宽度不随显示个数变化，所以测量不会来回振荡。
			style={{ width: composerActionRowWidth(items.length) }}
			className="flex min-w-7 shrink-[100] items-center justify-end gap-0.5"
		>
			{inline.map((item) => (
				<InlineAction key={item.key} item={item} />
			))}
			{stowed.length > 0 ? <Tray items={stowed} label={labels.more} /> : null}
		</div>
	);
}

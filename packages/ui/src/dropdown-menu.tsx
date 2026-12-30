import * as React from "react";
import { DropdownMenu as DropdownMenuPrimitive } from "radix-ui";
import { CheckIcon, ChevronRightIcon } from "lucide-react";
import type { ButtonGroupVariant } from "./button-group";
import { cn } from "./utils";

function DropdownMenu(props: React.ComponentProps<typeof DropdownMenuPrimitive.Root>) {
	return <DropdownMenuPrimitive.Root data-slot="dropdown-menu" {...props} />;
}

function DropdownMenuTrigger(props: React.ComponentProps<typeof DropdownMenuPrimitive.Trigger>) {
	return <DropdownMenuPrimitive.Trigger data-slot="dropdown-menu-trigger" {...props} />;
}

/**
 * 菜单外观，与 `ButtonGroup`、`Tooltip` 同一个约定：
 * - `glass`（默认）：深色是玻璃——半透明底、同一组内阴影（上沿亮线、下沿淡线、内辉光）加一层投影，
 *   高亮项也带一条上沿亮线；浅色画出来与 `flat` 相同（浅色上的玻璃不好看）。
 *   始终带背景模糊：菜单比气泡大、整列都是文字，不模糊的话背后的正文会透上来，读不清。
 * - `flat`：实色底、一圈极淡的细边加投影，没有高光。
 * 组件不判断平台：桌面端在 Windows / Linux 上把 `glass` 按 `flat` 画，见应用的 `styles.css`。
 */
export type DropdownMenuVariant = Extract<ButtonGroupVariant, "glass" | "flat">;

/** 子菜单默认跟随父菜单的外观。 */
const VariantContext = React.createContext<DropdownMenuVariant>("glass");

/** 圆角与内边距成套：外 12px − 内边距 4px = 菜单项 8px。 */
const CONTENT_CLASS = [
	"no-drag z-50 min-w-[10rem] overflow-x-hidden overflow-y-auto rounded-xl bg-popover p-1 text-popover-foreground outline-hidden",
	"shadow-[0_0_0_1px_rgb(0_0_0/0.08),0_4px_12px_-4px_rgb(0_0_0/0.08),0_16px_40px_-12px_rgb(0_0_0/0.18)]",
	"duration-100 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95",
	"data-[side=bottom]:slide-in-from-top-1 data-[side=left]:slide-in-from-right-1 data-[side=right]:slide-in-from-left-1 data-[side=top]:slide-in-from-bottom-1",
].join(" ");

/** 深色才分得出两种外观。`--menu-item-sheen` 是高亮项的上沿亮线，只有玻璃给值。 */
const VARIANT_CLASS: Record<DropdownMenuVariant, string> = {
	glass: [
		"dark:bg-[color-mix(in_srgb,var(--popover)_90%,transparent)] dark:backdrop-blur-xl dark:backdrop-saturate-150",
		"dark:shadow-[inset_0_1px_0_rgb(255_255_255/0.12),inset_0_-1px_0_rgb(255_255_255/0.05),inset_0_0_20px_rgb(255_255_255/0.03),0_6px_20px_rgb(0_0_0/0.4)]",
		"dark:[--menu-item-sheen:inset_0_1px_0_rgb(255_255_255/0.1)]",
	].join(" "),
	flat: "dark:shadow-[0_0_0_1px_rgb(255_255_255/0.1),0_6px_20px_rgb(0_0_0/0.4)]",
};

/** 放不下时在菜单里滚动，并从触发器那一角展开；两种内容面的 Radix 变量相同。 */
const CONTENT_PLACEMENT_CLASS =
	"max-h-(--radix-dropdown-menu-content-available-height) origin-(--radix-dropdown-menu-content-transform-origin)";

function DropdownMenuContent({
	className,
	variant = "glass",
	sideOffset = 6,
	portalContainer,
	...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Content> & {
	/** 外观：`glass` 玻璃（默认，浅色下是扁平）或 `flat` 扁平。子菜单跟随。 */
	variant?: DropdownMenuVariant;
	portalContainer?: React.ComponentProps<typeof DropdownMenuPrimitive.Portal>["container"];
}) {
	return (
		<DropdownMenuPrimitive.Portal container={portalContainer}>
			<VariantContext.Provider value={variant}>
				<DropdownMenuPrimitive.Content
					data-slot="dropdown-menu-content"
					data-variant={variant}
					sideOffset={sideOffset}
					className={cn(CONTENT_CLASS, VARIANT_CLASS[variant], CONTENT_PLACEMENT_CLASS, className)}
					{...props}
				/>
			</VariantContext.Provider>
		</DropdownMenuPrimitive.Portal>
	);
}

/**
 * 高亮用前景色叠加而不是 `accent`：部分主题的 `accent` 比菜单底色还暗，悬停会像凹下去一块。
 * 上沿亮线由菜单面的 `--menu-item-sheen` 给，只有深色玻璃有。
 */
/** 不含左右内边距：带选中标记的项两侧不等宽，各写一条，不靠「`pl-*` 排在 `px-*` 后面」取胜，插件漏进来的同名工具类才盖不掉。 */
const ITEM_BASE_CLASS = [
	"relative flex min-h-7 cursor-default select-none items-center gap-2 rounded-lg py-1 text-[13px] outline-hidden",
	"data-highlighted:bg-foreground/[0.06] dark:data-highlighted:bg-foreground/10 data-highlighted:[box-shadow:var(--menu-item-sheen,none)]",
	"data-disabled:pointer-events-none data-disabled:opacity-50",
].join(" ");
const ITEM_CLASS = `${ITEM_BASE_CLASS} px-2`;

function DropdownMenuItem({ className, ...props }: React.ComponentProps<typeof DropdownMenuPrimitive.Item>) {
	return (
		<DropdownMenuPrimitive.Item data-slot="dropdown-menu-item" className={cn(ITEM_CLASS, className)} {...props} />
	);
}

function DropdownMenuRadioGroup(props: React.ComponentProps<typeof DropdownMenuPrimitive.RadioGroup>) {
	return <DropdownMenuPrimitive.RadioGroup data-slot="dropdown-menu-radio-group" {...props} />;
}

/** 选中标记：勾选项与单选项共用同一个位置和图标。 */
function MenuItemIndicator({ className }: { className?: string }) {
	return (
		<span
			className={cn(
				"pointer-events-none absolute right-2 flex size-3.5 items-center justify-center text-primary",
				className,
			)}
		>
			<DropdownMenuPrimitive.ItemIndicator>
				<CheckIcon className="size-3.5" />
			</DropdownMenuPrimitive.ItemIndicator>
		</span>
	);
}

/** 多选项。选中后菜单默认会关闭；要连续勾选时在 `onSelect` 里 `preventDefault()`。 */
function DropdownMenuCheckboxItem({
	className,
	children,
	trailing,
	...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.CheckboxItem> & {
	/** 贴右的附加信息（如数量）。有它时选中标记让到它左边，否则附加信息会被标记的预留位置挤离右缘。 */
	trailing?: React.ReactNode;
}) {
	const hasTrailing = trailing !== undefined && trailing !== null;
	return (
		<DropdownMenuPrimitive.CheckboxItem
			data-slot="dropdown-menu-checkbox-item"
			className={cn(ITEM_BASE_CLASS, "pl-2", hasTrailing ? "pr-13" : "pr-8", className)}
			{...props}
		>
			<MenuItemIndicator className={hasTrailing ? "right-9" : undefined} />
			{children}
			{hasTrailing ? (
				<span
					data-slot="dropdown-menu-item-trailing"
					className="pointer-events-none absolute right-2 text-[11px] text-muted-foreground tabular-nums"
				>
					{trailing}
				</span>
			) : null}
		</DropdownMenuPrimitive.CheckboxItem>
	);
}

/**
 * 单选项。`asChild` 时只提供单选行为与键盘导航，外观完全由子元素决定（不加菜单项样式与选中标记），
 * 用来把一组单选画成别的样子，例如菜单里横排的 `ButtonGroup`。
 */
function DropdownMenuRadioItem({
	className,
	children,
	asChild = false,
	...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.RadioItem>) {
	if (asChild) {
		return (
			<DropdownMenuPrimitive.RadioItem asChild className={className} {...props}>
				{children}
			</DropdownMenuPrimitive.RadioItem>
		);
	}
	return (
		<DropdownMenuPrimitive.RadioItem
			data-slot="dropdown-menu-radio-item"
			className={cn(ITEM_BASE_CLASS, "pl-2 pr-8", className)}
			{...props}
		>
			<MenuItemIndicator />
			{children}
		</DropdownMenuPrimitive.RadioItem>
	);
}

function DropdownMenuLabel({ className, ...props }: React.ComponentProps<typeof DropdownMenuPrimitive.Label>) {
	return (
		<DropdownMenuPrimitive.Label
			data-slot="dropdown-menu-label"
			className={cn("px-2 py-1 text-[12px] font-medium text-muted-foreground", className)}
			{...props}
		/>
	);
}

/** 分隔线两端与菜单项的文字齐平，不通栏。 */
function DropdownMenuSeparator({ className, ...props }: React.ComponentProps<typeof DropdownMenuPrimitive.Separator>) {
	return (
		<DropdownMenuPrimitive.Separator
			data-slot="dropdown-menu-separator"
			className={cn("mx-2 my-1 h-px bg-foreground/10", className)}
			{...props}
		/>
	);
}

function DropdownMenuSub(props: React.ComponentProps<typeof DropdownMenuPrimitive.Sub>) {
	return <DropdownMenuPrimitive.Sub data-slot="dropdown-menu-sub" {...props} />;
}

function DropdownMenuSubTrigger({
	className,
	children,
	...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.SubTrigger>) {
	return (
		<DropdownMenuPrimitive.SubTrigger
			data-slot="dropdown-menu-sub-trigger"
			className={cn(
				ITEM_CLASS,
				"data-open:bg-foreground/[0.06] dark:data-open:bg-foreground/10 data-open:[box-shadow:var(--menu-item-sheen,none)]",
				className,
			)}
			{...props}
		>
			{children}
			<ChevronRightIcon className="ml-auto size-3.5 shrink-0 text-muted-foreground" />
		</DropdownMenuPrimitive.SubTrigger>
	);
}

function DropdownMenuSubContent({
	className,
	variant,
	// 紧贴触发项展开、略微压住父菜单；上移一个内边距，让第一项与触发项平齐。
	sideOffset = 0,
	alignOffset = -4,
	portalContainer,
	...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.SubContent> & {
	/** 外观，默认跟随父菜单。 */
	variant?: DropdownMenuVariant;
	portalContainer?: React.ComponentProps<typeof DropdownMenuPrimitive.Portal>["container"];
}) {
	const inherited = React.useContext(VariantContext);
	const look = variant ?? inherited;
	return (
		<DropdownMenuPrimitive.Portal container={portalContainer}>
			<DropdownMenuPrimitive.SubContent
				data-slot="dropdown-menu-sub-content"
				data-variant={look}
				sideOffset={sideOffset}
				alignOffset={alignOffset}
				className={cn(CONTENT_CLASS, VARIANT_CLASS[look], CONTENT_PLACEMENT_CLASS, className)}
				{...props}
			/>
		</DropdownMenuPrimitive.Portal>
	);
}

export {
	DropdownMenu,
	DropdownMenuCheckboxItem,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuLabel,
	DropdownMenuRadioGroup,
	DropdownMenuRadioItem,
	DropdownMenuSeparator,
	DropdownMenuSub,
	DropdownMenuSubContent,
	DropdownMenuSubTrigger,
	DropdownMenuTrigger,
};

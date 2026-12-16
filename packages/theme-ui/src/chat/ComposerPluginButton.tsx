import { Popover, PopoverContent, PopoverTrigger } from "@astravia-org/ui/popover";
import { type JSX, type ReactNode, useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";

function cn(...parts: Array<string | false | null | undefined>): string {
	return parts.filter(Boolean).join(" ");
}

/**
 * 提示卡里的一条快捷入口（插件自己给的节点与点击）。
 * 宿主只负责排布：它不知道这些入口打开的是什么。
 */
export interface ComposerButtonCardEntryView {
	readonly key: string;
	readonly label: string;
	readonly icon?: ReactNode;
	readonly onSelect: () => void;
}

export interface ComposerButtonCardView {
	/** 一行说明。固定不换行：卡宽由它定，长了就截断。 */
	readonly description: string;
	readonly entries?: readonly ComposerButtonCardEntryView[];
	/** 卡里高亮的文字入口（如「配置优化提示词」）；比一枚齿轮图标更容易被看见。 */
	readonly link?: ComposerButtonCardEntryView;
	/** 卡右上角的设置入口（关闭按钮位置的左侧由宿主留位）。 */
	readonly onOpenSettings?: () => void;
	readonly settingsLabel?: string;
}

export interface ComposerPluginButtonViewProps {
	readonly id: string;
	readonly label: string;
	readonly icon: ReactNode;
	readonly disabled?: boolean;
	readonly card?: ComposerButtonCardView | null;
	/**
	 * 此刻允不允许弹卡；缺省允许。只在**要开卡的那一刻**问一次，插件不必为此订阅或重渲染。
	 * 动作已经开始执行（图标换成进度）时插件返回 false：那时弹出的是一张答非所问的卡，
	 * 还压在输入框上。
	 */
	readonly canShowCard?: () => boolean;
	/**
	 * 动作正在执行：按钮换成转圈并置为不可点，因此悬停/聚焦都收不到事件，卡片不可能出现。
	 *
	 * 与 `canShowCard` 的分工：后者只能拦「开卡」这一步，按钮仍可悬停、可再点。点击后立刻进入
	 * 进度态靠的是这一条 + {@link subscribeState}。
	 */
	readonly busy?: () => boolean;
	/** 忙态变化通知；缺省只读一次（静态忙态），仍能正确禁用与转圈。 */
	readonly subscribeState?: (listener: () => void) => () => void;
	readonly onClick: () => void;
}

/** 打开提示卡的悬停延迟：指针扫过整排按钮时不该一路弹卡。 */
const OPEN_DELAY_MS = 220;
/** 关闭延迟：指针从按钮移到卡上要留出这段路。 */
const CLOSE_DELAY_MS = 120;

/**
 * 开卡判定。缺省开；插件是不可信边界，判定抛错就当「这次不弹」，
 * 免得一次悬停把未捕获异常丢进渲染进程。
 */
function cardAllowed(canShowCard: (() => boolean) | undefined): boolean {
	if (typeof canShowCard !== "function") return true;
	try {
		return canShowCard() !== false;
	} catch {
		return false;
	}
}

const NEVER_SUBSCRIBE = (): (() => void) => () => undefined;

/** 插件是不可信边界：订阅抛错就当「不会变」，仍能正常渲染。 */
function safeSubscribe(
	subscribe: ((listener: () => void) => () => void) | undefined,
	listener: () => void,
): () => void {
	if (typeof subscribe !== "function") return NEVER_SUBSCRIBE();
	try {
		const unsubscribe = subscribe(listener);
		return typeof unsubscribe === "function" ? unsubscribe : NEVER_SUBSCRIBE();
	} catch {
		return NEVER_SUBSCRIBE();
	}
}

/** 读忙态：判定抛错按「不忙」处理，至少不会把按钮永久禁用。 */
function readBusy(busy: (() => boolean) | undefined): boolean {
	if (typeof busy !== "function") return false;
	try {
		return busy() === true;
	} catch {
		return false;
	}
}

/**
 * 输入栏里的插件按钮：模型选择器左侧一枚图标按钮，悬停出提示卡。
 *
 * 为什么按钮与卡都长在宿主里：插件运行时拿不到输入栏的布局上下文，自己画按钮会各长一套尺寸，
 * 而提示卡的定位、层级与可访问名必须跟宿主的其它浮层一致。插件只提供图标、文案与点击行为。
 *
 * 按下按钮即收起卡：否则「点按钮 → 卡还挂着」看起来像点了两次。
 */
export function ComposerPluginButtonView({
	id,
	label,
	icon,
	disabled = false,
	card,
	canShowCard,
	busy,
	subscribeState,
	onClick,
}: ComposerPluginButtonViewProps): JSX.Element {
	const [open, setOpen] = useState(false);
	const openTimerRef = useRef<number | null>(null);
	const closeTimerRef = useRef<number | null>(null);
	const cardRef = useRef<HTMLDivElement | null>(null);

	const busyNow = useSyncExternalStore(
		useCallback((listener: () => void) => safeSubscribe(subscribeState, listener), [subscribeState]),
		useCallback(() => readBusy(busy), [busy]),
		useCallback(() => false, []),
	);
	const inert = disabled || busyNow;

	const clearTimers = useCallback((): void => {
		if (openTimerRef.current !== null) window.clearTimeout(openTimerRef.current);
		if (closeTimerRef.current !== null) window.clearTimeout(closeTimerRef.current);
		openTimerRef.current = null;
		closeTimerRef.current = null;
	}, []);

	const scheduleOpen = useCallback((): void => {
		if (!card || busyNow) return;
		clearTimers();
		openTimerRef.current = window.setTimeout(() => {
			openTimerRef.current = null;
			// 判定放在这一刻：延迟期间动作可能已经开始（那时按钮上是转圈，不该再弹卡）。
			if (readBusy(busy) || !cardAllowed(canShowCard)) return;
			setOpen(true);
		}, OPEN_DELAY_MS);
	}, [busy, canShowCard, card, busyNow, clearTimers]);

	const scheduleClose = useCallback((): void => {
		clearTimers();
		closeTimerRef.current = window.setTimeout(() => {
			closeTimerRef.current = null;
			setOpen(false);
		}, CLOSE_DELAY_MS);
	}, [clearTimers]);

	const handleClick = useCallback((): void => {
		clearTimers();
		setOpen(false);
		onClick();
	}, [clearTimers, onClick]);

	// 忙态一旦开始就收起卡片并停掉待执行的打开定时器：
	// 只靠「点按钮时关一次」拦不住键盘回车与流式重渲染造成的迟到定时器。
	useEffect(() => {
		if (!busyNow) return;
		clearTimers();
		setOpen(false);
	}, [busyNow, clearTimers]);

	return (
		<Popover
			open={open && !busyNow}
			onOpenChange={(next) => {
				// 打开由悬停/聚焦的延迟决定；这里只处理「请求关闭」（点空白、按 Esc）。
				if (next) return;
				clearTimers();
				setOpen(false);
			}}
		>
			<PopoverTrigger asChild>
				<button
					type="button"
					data-composer-plugin-button={id}
					aria-label={label}
					aria-busy={busyNow || undefined}
					// 不设 title：原生提示与提示卡会同时出现，看起来像弹框在跳。
					// 键盘用户可以聚焦出卡（与悬停同一条路径），说明仍然读得到。
					// 忙态禁用：disabled 的元素收不到悬停与聚焦，卡片因此不可能在进度期间冒出来。
					disabled={inert}
					onClick={handleClick}
					onFocus={scheduleOpen}
					onBlur={(event) => {
						// 焦点进到卡片里不算离开（卡里还有设置与快捷入口）。
						const next = event.relatedTarget;
						if (next instanceof Node && cardRef.current?.contains(next)) return;
						scheduleClose();
					}}
					onPointerEnter={scheduleOpen}
					onPointerLeave={scheduleClose}
					className={cn(
						// outline-none + 只换颜色：焦点/悬停都不改盒模型，图标不会左右跳一像素。
						"flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-muted-foreground outline-none",
						"transition-colors hover:bg-accent/60 hover:text-foreground",
						"focus-visible:ring-1 focus-visible:ring-ring",
						"disabled:pointer-events-none disabled:opacity-40",
					)}
				>
					<span
						className="flex h-3.5 w-3.5 items-center justify-center [&>svg]:h-full [&>svg]:w-full"
						data-composer-plugin-busy={busyNow ? "true" : undefined}
					>
						{busyNow ? (
							<span aria-hidden className="icon-[solar--refresh-linear] h-3.5 w-3.5 animate-spin" />
						) : (
							icon
						)}
					</span>
				</button>
			</PopoverTrigger>
			{card && !busyNow ? (
				<PopoverContent
					side="top"
					align="start"
					sideOffset={8}
					// 悬停卡不是表单：抢走焦点会让触发器触发 blur → 收起 → 回焦 → 再打开，
					// 一帧内来回切换，看上去就是图标在跳。
					onOpenAutoFocus={(event) => event.preventDefault()}
					onCloseAutoFocus={(event) => event.preventDefault()}
					onPointerEnter={scheduleOpen}
					onPointerLeave={scheduleClose}
					// 卡宽固定：随内容忽宽忽窄会让整条输入栏在悬停时跟着抖。
					// 64：说明要能完整换行显示，56 那一档一句话就被截断了。
					ref={cardRef}
					className="w-64 gap-0 p-2"
				>
					<div className="flex items-center gap-2">
						<span className="flex h-3.5 w-3.5 shrink-0 items-center justify-center text-foreground [&>svg]:h-full [&>svg]:w-full">
							{icon}
						</span>
						<span className="min-w-0 flex-1 text-[12px] leading-[1.4] font-medium text-foreground">{label}</span>
						{card.onOpenSettings ? (
							<button
								type="button"
								aria-label={card.settingsLabel ?? label}
								title={card.settingsLabel ?? label}
								onClick={() => {
									setOpen(false);
									card.onOpenSettings?.();
								}}
								className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
							>
								<span className="icon-[solar--settings-minimalistic-linear] h-3 w-3" />
							</button>
						) : null}
					</div>
					{/* 说明要读得完整：换行而不是省略号。 */}
					<p className="mt-1 text-[11px] leading-[1.45] text-muted-foreground break-words">{card.description}</p>
					{card.link ? (
						<button
							type="button"
							title={card.link.label}
							onClick={() => {
								setOpen(false);
								card.link?.onSelect();
							}}
							className="mt-1.5 flex items-center gap-1 rounded text-left text-[11px] font-medium text-primary outline-none transition-colors hover:underline focus-visible:ring-1 focus-visible:ring-ring"
						>
							<span className="min-w-0 break-words">{card.link.label}</span>
							<span aria-hidden className="icon-[solar--alt-arrow-right-linear] h-3 w-3 shrink-0" />
						</button>
					) : null}
					{card.entries && card.entries.length > 0 ? (
						<div className="mt-1.5 flex flex-col">
							{card.entries.map((entry) => (
								<button
									key={entry.key}
									type="button"
									onClick={() => {
										setOpen(false);
										entry.onSelect();
									}}
									className="flex items-center gap-1.5 rounded px-1 py-1 text-left text-[11px] text-foreground transition-colors hover:bg-accent"
								>
									{entry.icon ? (
										<span className="flex h-3 w-3 shrink-0 items-center justify-center [&>svg]:h-full [&>svg]:w-full">
											{entry.icon}
										</span>
									) : null}
									<span className="min-w-0 break-words">{entry.label}</span>
								</button>
							))}
						</div>
					) : null}
				</PopoverContent>
			) : null}
		</Popover>
	);
}

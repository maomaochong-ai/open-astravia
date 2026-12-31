import { cn } from "@shared/lib/utils";
import { type ChatDockMode, chatDockModeAtom, chatDockOptionsAtom } from "@shared/store/chat-dock-atoms";
import { GlassButton } from "@astravia-org/ui/glass-button";
import type { PluginConversationDockOptions } from "@astravia-org/plugin-sdk";
import { useAtom, useAtomValue } from "jotai";
import { type CSSProperties, type ReactNode, useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { type ChatDockStatus, useChatDockStatus } from "./useChatDockStatus";

const ALIGN_CLASS = { left: "self-start", center: "self-center", right: "self-end" } as const;

const PLATE_ALIGN_CLASS = { left: "left-0", center: "left-1/2 -translate-x-1/2", right: "right-0" } as const;

const STATUS_DOT_CLASS: Record<Exclude<ChatDockStatus["tone"], "idle">, string> = {
	running: "astravia-live-dot bg-primary",
	waiting: "bg-amber-400",
	failed: "bg-destructive",
};

/**
 * 输入框上方的抽屉（消息队列、沙箱授权）和接管输入框的面板（提问、计划审批）平时绝对定位、往上盖住消息流；
 * 浮在标签上时改成占位，把胶囊顶上去而不是盖住。接管的面板自带边距，抵掉输入栏那一份。
 */
const COMPOSER_IN_FLOW_CLASS = cn(
	"[&_[data-drawer-card]]:relative [&_[data-drawer-card]]:bottom-auto",
	"[&_[data-input-takeover]]:relative [&_[data-input-takeover]]:-mx-2 [&_[data-input-takeover]]:-mb-3",
	"sm:[&_[data-input-takeover]]:-mx-4 sm:[&_[data-input-takeover]]:-mb-4 [&_[data-input-takeover]~div]:hidden",
);

/**
 * 展开与收起：底板从输入框的位置往上、往两边长，消息晚一拍淡入；收起时消息先退，底板再落回去。
 * 只有底板（空元素）在改大小，消息列表和输入框全程不重排，流式输出时展开也不掉帧。
 */
const EASE_CLASS = "ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none";
const PLATE_MOTION_CLASS = cn("transition-[height,width,opacity] duration-300", EASE_CLASS);
const CONTENT_MOTION_CLASS = cn("transition-[opacity,translate,visibility]", EASE_CLASS);

function contentStateClass(shown: boolean): string {
	return shown ? "duration-200 delay-100" : "invisible translate-y-2 opacity-0 duration-100";
}

function StatusMark({ tone }: { readonly tone: ChatDockStatus["tone"] }): JSX.Element {
	return tone === "idle" ? (
		<span aria-hidden className="icon-[solar--chat-round-line-linear] size-3.5 shrink-0" />
	) : (
		<span aria-hidden data-chat-dock-tone={tone} className={cn("size-1.5 shrink-0 rounded-full", STATUS_DOT_CLASS[tone])} />
	);
}

function StatusLabel({ status }: { readonly status: ChatDockStatus }): JSX.Element {
	return (
		<span className={cn("min-w-0 truncate", status.tone === "running" && "processing-shimmer")}>{status.label}</span>
	);
}

/** 展开后的顶行：左边是会话状态，右上角收起。 */
function ChatDockHeader({ className, shown, onCollapse }: {
	readonly className: string;
	readonly shown: boolean;
	readonly onCollapse: () => void;
}): JSX.Element {
	const { t } = useTranslation("chat");
	const status = useChatDockStatus();
	return (
		<div
			inert={!shown}
			className={cn("flex h-11 shrink-0 items-center gap-2 pr-2.5 pl-4 text-[13px] text-muted-foreground", className)}
		>
			<StatusMark tone={status.tone} />
			<StatusLabel status={status} />
			<GlassButton
				className="ml-auto"
				icon={<span aria-hidden className="icon-[solar--alt-arrow-down-linear] size-4" />}
				aria-label={t("chatDock.collapse")}
				title={t("chatDock.collapse")}
				blur={false}
				onClick={onCollapse}
			/>
		</div>
	);
}

/** 输入框上方的状态胶囊。自己不占高度，出现和消失都不会推动消息列表。 */
function ChatDockCapsule({ className, style,
	mode, onModeChange }: {
	readonly className: string;
	readonly style: CSSProperties | undefined;
	readonly mode: ChatDockMode;
	readonly onModeChange: (mode: ChatDockMode) => void;
}): JSX.Element {
	const { t } = useTranslation("chat");
	const status = useChatDockStatus();
	const minimized = mode === "minimized";
	const shown = mode !== "expanded";
	return (
		<div
			inert={!shown}
			className={cn("relative z-10 h-0 shrink-0", shown && "pointer-events-auto", className)}
			style={style}
		>
			<div
				className={cn(
					"absolute inset-x-0 flex justify-center gap-1.5 px-4",
					shown && "pointer-events-auto",
					minimized ? "bottom-3" : "bottom-1.5",
				)}
			>
				<GlassButton
					data-message-feed-floating=""
					className={cn("max-w-80 shrink", shown && "pointer-events-auto")}
					blur={false}
					icon={<StatusMark tone={status.tone} />}
					trailing={
						minimized ? null : (
							<span aria-hidden className="icon-[solar--alt-arrow-up-linear] size-3.5 shrink-0 text-muted-foreground" />
						)
					}
					title={minimized ? t("chatDock.restore") : t("chatDock.expand")}
					onClick={() => onModeChange(minimized ? "composer" : "expanded")}
				>
					<StatusLabel status={status} />
				</GlassButton>
				{minimized ? null : (
					<GlassButton
						data-message-feed-floating=""
						className={cn(shown && "pointer-events-auto")}
						blur={false}
						icon={<span aria-hidden className="icon-[lucide--minus] size-3.5" />}
						aria-label={t("chatDock.minimize")}
						title={t("chatDock.minimize")}
						onClick={() => onModeChange("minimized")}
					/>
				)}
			</div>
		</div>
	);
}

/** 收着和展开用同一个外框：输入框不挪位置，消息列表也不用按新宽度重排。顶上 52px 是顶栏和它下面的空隙。 */
function sheetStyle({ width = 800, height = 0.8, background, bubble }: PluginConversationDockOptions): CSSProperties {
	return {
		width: `min(100%, ${width}px)`,
		height: `calc((100% - 52px) * ${height})`,
		...(background ? { "--background": background } : {}),
		...(bubble ? { "--user-bubble-bg": bubble.background, "--user-bubble-fg": bubble.foreground } : {}),
	} as CSSProperties;
}

/**
 * 会话列里的消息流与输入框。会话在前台时照常铺满；独立模式切到要了对话的标签时，同一份输入框浮在标签内容底部，
 * 展开后与消息流合成一整块面板。两者始终挂在原处、只换样式，草稿、附件、滚动位置和流式输出都不中断。
 */
export function ChatDock({ feed, composer }: { readonly feed?: ReactNode; readonly composer: ReactNode }): JSX.Element {
	const [mode, setMode] = useAtom(chatDockModeAtom);
	const options = useAtomValue(chatDockOptionsAtom) ?? {};
	const docked = mode !== null;
	const expanded = mode === "expanded";
	const radius = options.radius ?? 20;
	const align = ALIGN_CLASS[options.align ?? "center"];
	// 输入框比面板窄，两种状态下同宽同位置。
	const composerStyle = docked ? { maxWidth: options.composerWidth ?? 512 } : undefined;
	// 只在同一个标签上切换时才有动画：刚从「对话」切过来时，铺满整页的消息要立刻让开，不能淡出。
	const settledRef = useRef(false);
	useEffect(() => {
		settledRef.current = docked;
	}, [docked]);
	const animated = docked && settledRef.current;
	const contentClass = (shown: boolean): string => cn(animated && CONTENT_MOTION_CLASS, contentStateClass(shown));
	return (
		<div
			className="flex min-h-0 flex-1 flex-col"
			style={docked ? { paddingLeft: options.inset?.left, paddingRight: options.inset?.right } : undefined}
		>
			<div
				data-chat-dock={mode ?? undefined}
				data-chat-dock-bubble={docked && options.bubble ? "" : undefined}
				className={cn(
					"flex min-h-0 flex-col",
					docked ? cn("relative isolate mt-auto", align) : "flex-1",
					expanded && "pointer-events-auto",
				)}
				style={docked ? sheetStyle(options) : undefined}
			>
				{docked ? (
					<div
						aria-hidden
						className={cn(
							"pointer-events-none absolute bottom-0 -z-10 border-x border-t border-border/60 bg-background shadow-[0_-8px_32px_rgb(0_0_0/0.18)]",
							PLATE_ALIGN_CLASS[options.align ?? "center"],
							animated && PLATE_MOTION_CLASS,
							expanded ? "h-full" : "h-24 opacity-0",
						)}
						style={{
							width: expanded ? "100%" : `min(100%, ${options.composerWidth ?? 512}px)`,
							borderRadius: `${radius}px ${radius}px 0 0`,
						}}
					/>
				) : null}
				{docked ? (
					<ChatDockHeader className={contentClass(expanded)} shown={expanded} onCollapse={() => setMode("composer")} />
				) : null}
				<div
					data-chat-dock-feed=""
					data-message-feed-embedded={docked || undefined}
					inert={docked && !expanded}
					// 藏起时照样占满剩下的高度：列表不用重新排版，输入框也自然贴在底部。
					className={cn("flex min-h-0 flex-1 flex-col", docked && contentClass(expanded))}
				>
					{feed}
				</div>
				{mode !== null ? (
					<ChatDockCapsule
						className={cn("w-full", align, contentClass(!expanded))}
						style={composerStyle}
						mode={mode}
						onModeChange={setMode}
					/>
				) : null}
				<div
					data-chat-dock-composer=""
					style={composerStyle}
					className={cn(
						"shrink-0",
						docked && cn("pointer-events-auto w-full", align, COMPOSER_IN_FLOW_CLASS),
						// 从小按钮恢复时输入框浮上来，而不是凭空出现。
						animated &&
							cn("transition-[opacity,translate] duration-200 starting:translate-y-3 starting:opacity-0", EASE_CLASS),
						mode === "minimized" && "hidden",
					)}
				>
					{composer}
				</div>
			</div>
		</div>
	);
}

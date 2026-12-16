import { AnimatePresence, motion } from "motion/react";
import { type JSX, type RefObject, useEffect, useState } from "react";
import { cn } from "@astravia-org/ui/utils";
import { ThemeSurface } from "../appearance/ThemeSurface";
import { GithubStarLink } from "../shared/GithubStarLink";
import { ReleaseNoteMarkdown, type ReleaseNoteImageTarget } from "./ReleaseNoteMarkdown";

/**
 * 更新对话框的底部状态条：检查中 / 下载进度 / 出错。
 * 其余阶段（有新版本、已就绪、已是最新、版本介绍）不需要状态条，直接展示正文。
 */
export type UpdateRestartDialogStatus =
	| { readonly kind: "checking"; readonly text: string }
	| {
			readonly kind: "progress";
			readonly text: string;
			readonly progress: number;
			/** 进度数字旁边的短说明；缺省时退回 text。给的是「可关闭窗口」这类不带百分比的句子。 */
			readonly detail?: string;
	  }
	| { readonly kind: "error"; readonly text: string };

/** 头部插画上的徽章：一句话说明这一屏在干什么。 */
export interface UpdateRestartDialogBadge {
	readonly label: string;
	/** primary = 有进展，danger = 出问题了，neutral = 检查中 / 已是最新 / 版本介绍。 */
	readonly tone: "primary" | "danger" | "neutral";
}

export interface UpdateRestartDialogAction {
	readonly disabled?: boolean;
	/**
	 * 让这一个按钮呼吸（外面散开一圈 --primary 光环）。
	 * 只给「已经可以动手了」的那个阶段——下载完成后的重启，而不是每个底部按钮都晃。
	 */
	readonly emphasis?: boolean;
	readonly label: string;
	readonly onClick: () => void;
}

/** 跨多个版本更新时更早的一版：标题 + 正文，在对话框里逐版折叠。 */
export interface UpdateRestartDialogEarlierNote {
	readonly id: string;
	readonly title: string;
	readonly note: string;
}

export interface UpdateRestartDialogViewProps {
	/** 顶部横幅图；省略时不渲染插画，头部只留一条徽章条。 */
	readonly bannerSrc?: string;
	/** 头部蒙版上的徽章；省略时不渲染。 */
	readonly badge?: UpdateRestartDialogBadge;
	/**
	 * 头部右下角的版本号大字。它只做版面锚点（不做可读信息），读屏忽略；
	 * 省略时不渲染，用在没有插画的头部。
	 */
	readonly bannerVersion?: string;
	/** 无正文时的占位文案（如「暂无版本介绍」）；有 releaseNote 时不显示。 */
	readonly emptyText?: string;
	readonly closeLabel: string;
	readonly onClose: () => void;
	/**
	 * 「查看更多」：正文是完整发布说明时，这条按钮把它交给文件预览读全文。
	 *
	 * 对话框里的说明按卡片高度裁切，长版本（几十条改动）到此为止；没有这条入口，
	 * 用户就只能看到前面几条，和设置页卡片的行为也对不上。
	 */
	readonly onViewMore?: () => void;
	/** 点发布说明里的配图，交给宿主打开灯箱。 */
	readonly onOpenImage?: (image: ReleaseNoteImageTarget) => void;
	readonly overlayRef: RefObject<HTMLDivElement | null>;
	/** 底部唯一的悬浮按钮；省略时不显示底栏，只能用右上角的关闭按钮离开。 */
	readonly primary?: UpdateRestartDialogAction;
	readonly releaseNote?: string;
	/** 跨多个版本更新时更早的各版说明（从新到旧），逐版折叠，点开才显示正文。 */
	readonly earlierReleaseNotes?: ReadonlyArray<UpdateRestartDialogEarlierNote>;
	/** 「更早的版本」分组标题，有 earlierReleaseNotes 时显示。 */
	readonly earlierTitle?: string;
	/** 正文末尾的「查看全部更新记录」链接。 */
	readonly viewAll?: UpdateRestartDialogAction;
	readonly status?: UpdateRestartDialogStatus;
	/** 描述行末尾的「去 GitHub 点 Star」入口。 */
	readonly githubStar?: UpdateRestartDialogAction;
	readonly subtitle?: string;
	readonly title: string;
	readonly visible: boolean;
	/** 「查看更多」的文案；缺省时按「查看更多」渲染。 */
	readonly viewMoreLabel?: string;
	/** 正文正在加载（版本介绍从磁盘读取时）。 */
	readonly loading?: boolean;
}

// 底部主按钮：通栏胶囊，悬浮在正文之上。
const pillClass =
	"pointer-events-auto relative inline-flex h-11 w-full items-center justify-center rounded-full bg-primary px-5 text-[14px] font-medium whitespace-nowrap text-primary-foreground shadow-lg transition-all outline-none select-none hover:bg-primary/90 focus-visible:ring-2 focus-visible:ring-ring/50 active:translate-y-px disabled:pointer-events-none disabled:opacity-50";

const BADGE_TONE: Record<UpdateRestartDialogBadge["tone"], string> = {
	primary: "bg-primary text-primary-foreground",
	danger: "bg-destructive text-destructive-foreground",
	neutral: "bg-background/85 text-foreground",
};

export function UpdateRestartDialogView({
	bannerSrc,
	bannerVersion,
	badge,
	closeLabel,
	earlierReleaseNotes,
	earlierTitle,
	emptyText,
	githubStar,
	loading = false,
	onClose,
	onOpenImage,
	onViewMore,
	overlayRef,
	primary,
	releaseNote,
	status,
	subtitle,
	title,
	viewAll,
	viewMoreLabel,
	visible,
}: UpdateRestartDialogViewProps): JSX.Element {
	// 滚动后才显示顶部渐隐，初始位置横幅完整露出。
	const [scrolled, setScrolled] = useState(false);
	// 关闭后再打开，滚动位置回到顶部，渐隐也要复位。
	useEffect(() => {
		if (!visible) setScrolled(false);
	}, [visible]);
	const showEmpty = !loading && !releaseNote && !!emptyText;
	const progress =
		status?.kind === "progress" ? Math.max(0, Math.min(100, Math.round(status.progress * 100))) : null;

	return (
		<AnimatePresence>
			{visible && (
				<motion.div
					ref={overlayRef}
					initial={{ opacity: 0 }}
					animate={{ opacity: 1 }}
					exit={{ opacity: 0 }}
					transition={{ duration: 0.15 }}
					className="fixed inset-0 z-[100] flex items-center justify-center bg-background/70"
					onClick={(e) => {
						if (e.target === overlayRef.current) onClose();
					}}
				>
					<motion.div
						role="dialog"
						aria-modal="true"
						aria-label={title}
						initial={{ opacity: 0, scale: 0.95 }}
						animate={{ opacity: 1, scale: 1 }}
						exit={{ opacity: 0, scale: 0.95 }}
						transition={{ duration: 0.15, ease: [0.25, 0.1, 0.25, 1] }}
						className="relative flex max-h-[min(720px,calc(100vh-48px))] w-[min(600px,calc(100vw-32px))] flex-col overflow-hidden rounded-3xl bg-popover shadow-2xl"
					>
						<ThemeSurface slot="root.updateRestartDialog.panel" />
						<div className="relative z-10 flex min-h-0 flex-1 flex-col">
							<button
								type="button"
								onClick={onClose}
								aria-label={closeLabel}
								// 纯白圆形：深浅色下都不随主题变色，靠双层投影从横幅和正文上浮起来。
								className="absolute top-4 right-4 z-20 inline-flex size-8 items-center justify-center rounded-full bg-white text-neutral-900 shadow-[0_6px_18px_rgba(0,0,0,0.28),0_1px_3px_rgba(0,0,0,0.22)] transition-transform outline-none hover:scale-105 focus-visible:ring-2 focus-visible:ring-white/70 active:scale-95"
							>
								<span className="icon-[mdi--close] h-4 w-4" />
							</button>
							<div className="relative flex min-h-0 flex-1 flex-col">
								<div
									// no-scrollbar：全局 overlay 滚动条规则无 layer，Tailwind 的隐藏写法压不过它。
									className="no-scrollbar min-h-0 flex-1 overflow-y-auto"
									onScroll={(e) => setScrolled(e.currentTarget.scrollTop > 4)}
								>
									<DialogHeader
										badge={badge}
										bannerSrc={bannerSrc}
										bannerVersion={bannerVersion}
										isError={status?.kind === "error"}
										progress={progress}
									/>
									<div className={cn("px-7", bannerSrc ? "pt-5" : "pt-6", primary ? "pb-32" : "pb-12")}>
										<h3 className="text-[19px] leading-snug font-semibold tracking-tight text-foreground">
											{title}
										</h3>
										{(subtitle || githubStar) && (
											<p className="mt-1.5 text-[13px] leading-relaxed text-muted-foreground">
												{subtitle}
												{subtitle && githubStar && " "}
												{githubStar && <GithubStarLink label={githubStar.label} onClick={githubStar.onClick} />}
											</p>
										)}
										{status && <StatusLine status={status} />}
										{releaseNote && (
											// 下载中把更新说明压暗：进度是这一屏的主角，说明退成背景信息。
											<div className={cn("mt-5", status?.kind === "progress" && "opacity-60")}>
												<div className="markdown-body text-[13px] leading-[1.6] break-words text-muted-foreground">
													<ReleaseNoteMarkdown onOpenImage={onOpenImage}>{releaseNote}</ReleaseNoteMarkdown>
												</div>
												{onViewMore && (
													<div className="mt-2 flex justify-start">
														<button
															type="button"
															onClick={onViewMore}
															className="inline-flex cursor-pointer items-center gap-1 rounded px-2 py-1 text-[12px] font-medium text-primary transition-colors hover:bg-muted/50 hover:underline"
														>
															<span>{viewMoreLabel ?? "View more"}</span>
															<span className="icon-[mdi--chevron-right] h-3.5 w-3.5" />
														</button>
													</div>
												)}
											</div>
										)}
										{earlierReleaseNotes && earlierReleaseNotes.length > 0 && (
											<div className="mt-7">
												{earlierTitle && (
													<p className="text-[12px] font-medium text-muted-foreground/80">
														{earlierTitle}
													</p>
												)}
												<div className="mt-2 divide-y divide-border/60 overflow-hidden rounded-xl bg-secondary/40">
													{earlierReleaseNotes.map((item) => (
														<EarlierReleaseNote key={item.id} item={item} onOpenImage={onOpenImage} />
													))}
												</div>
											</div>
										)}
										{viewAll && (
											<button
												type="button"
												onClick={viewAll.onClick}
												disabled={viewAll.disabled}
												className="mt-4 inline-flex items-center gap-1 rounded-sm text-[13px] text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring/50"
											>
												{viewAll.label}
												<span className="icon-[mdi--open-in-new] h-3.5 w-3.5" />
											</button>
										)}
										{loading && (
											<div className="mt-5 flex items-center gap-2 text-[13px] text-muted-foreground">
												<span className="icon-[mdi--loading] h-4 w-4 animate-spin" />
											</div>
										)}
										{showEmpty && <p className="mt-5 text-[13px] text-muted-foreground">{emptyText}</p>}
									</div>
								</div>
								<div
									aria-hidden
									className={cn(
										"pointer-events-none absolute inset-x-0 top-0 h-12 bg-gradient-to-b from-popover to-transparent transition-opacity duration-150",
										scrolled ? "opacity-100" : "opacity-0",
									)}
								/>
								{/* 底部渐隐常驻：有按钮时更厚（按钮下方一段是实色），没按钮时只是一道薄薄的收边。 */}
								<div
									className={cn(
										"pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-popover",
										primary
											? "via-popover/90 from-[55%] to-transparent px-7 pt-20 pb-7"
											: "h-10 to-transparent",
									)}
								>
									{primary && (
										<button
											type="button"
											onClick={primary.onClick}
											disabled={primary.disabled}
											className={cn(pillClass, primary.emphasis && "update-cta-breathe")}
										>
											{primary.label}
										</button>
									)}
								</div>
							</div>
						</div>
					</motion.div>
				</motion.div>
			)}
		</AnimatePresence>
	);
}

/**
 * 头部：插画原样保留，只压一层蒙版，把徽章、版本号大字托到画面上。
 * 顶部那道 3px 细线是下载进度（出错时整条转红）——它跟着插画滚走，不抢正文。
 */
function DialogHeader({
	badge,
	bannerSrc,
	bannerVersion,
	isError = false,
	progress,
}: {
	readonly badge?: UpdateRestartDialogBadge;
	readonly bannerSrc?: string;
	readonly bannerVersion?: string;
	readonly isError?: boolean;
	readonly progress: number | null;
}): JSX.Element | null {
	if (!bannerSrc) {
		// 没有插画的主题只留一条徽章带：头部不该空出一块 176px 的方框。
		return badge ? (
			<div className="flex h-14 items-center bg-secondary px-7">
				<Badge badge={badge} />
			</div>
		) : null;
	}

	return (
		<div className="relative isolate overflow-hidden">
			<img src={bannerSrc} alt="" draggable={false} className="h-[176px] w-full object-cover select-none" />
			{/* 蒙版只压暗四周，不动画面本身：颜色跟背景 Token 走，深浅主题各自成立，不写死黑色。 */}
			<div
				aria-hidden
				className="pointer-events-none absolute inset-0 bg-gradient-to-t from-background/80 via-background/15 to-background/45"
			/>
			{isError ? (
				<span aria-hidden className="absolute top-0 left-0 h-[3px] w-full bg-destructive" />
			) : progress !== null ? (
				<span aria-hidden className="absolute top-0 left-0 h-[3px] bg-primary" style={{ width: `${progress}%` }} />
			) : null}
			<div className="absolute top-5 left-7">
				{badge && <Badge badge={badge} />}
			</div>
			{bannerVersion && (
				<span
					aria-hidden
					className="pointer-events-none absolute right-4 -bottom-2 max-w-[62%] truncate text-[64px] leading-none font-bold tracking-tighter text-foreground/15 tabular-nums select-none"
				>
					{bannerVersion}
				</span>
			)}
		</div>
	);
}

function Badge({ badge }: { readonly badge: UpdateRestartDialogBadge }): JSX.Element {
	return (
		<span
			className={cn(
				"inline-flex h-6 items-center gap-1.5 rounded-full px-2.5 text-[11px] font-semibold",
				BADGE_TONE[badge.tone],
			)}
		>
			<span aria-hidden className="size-1 rounded-full bg-current opacity-70" />
			{badge.label}
		</span>
	);
}

function EarlierReleaseNote({
	item,
	onOpenImage,
}: {
	readonly item: UpdateRestartDialogEarlierNote;
	readonly onOpenImage?: (image: ReleaseNoteImageTarget) => void;
}): JSX.Element {
	const [open, setOpen] = useState(false);
	return (
		<div>
			<button
				type="button"
				aria-expanded={open}
				onClick={() => setOpen((value) => !value)}
				className="flex w-full items-center justify-between gap-3 px-4 py-2.5 text-left text-[13px] font-medium text-foreground outline-none transition-colors hover:bg-muted/50 focus-visible:bg-muted/50"
			>
				{item.title}
				<span
					className={cn(
						"icon-[mdi--chevron-down] h-4 w-4 shrink-0 text-muted-foreground transition-transform duration-150",
						open && "rotate-180",
					)}
				/>
			</button>
			{open && (
				<div className="markdown-body px-4 pt-1 pb-4 text-[13px] leading-[1.6] break-words text-muted-foreground">
					<ReleaseNoteMarkdown onOpenImage={onOpenImage}>{item.note}</ReleaseNoteMarkdown>
				</div>
			)}
		</div>
	);
}

function StatusLine({ status }: { readonly status: UpdateRestartDialogStatus }): JSX.Element {
	if (status.kind === "progress") {
		const percent = Math.max(0, Math.min(100, Math.round(status.progress * 100)));
		return (
			<div className="mt-5 flex items-end gap-3">
				{/* 完整句子给读屏；视觉上拆成「大字百分比 + 短说明」，避免同一个数字念两遍。 */}
				<p className="sr-only">{status.text}</p>
				<span
					aria-hidden
					className="text-[44px] leading-none font-semibold tracking-tight text-foreground tabular-nums"
				>
					{percent}
					<span className="ml-0.5 text-[19px] font-medium text-muted-foreground">%</span>
				</span>
				<span aria-hidden className="pb-1 text-[12px] leading-snug text-muted-foreground">
					{status.detail ?? status.text}
				</span>
			</div>
		);
	}
	if (status.kind === "checking") {
		return (
			<p className="mt-4 flex items-center gap-2 text-[13px] text-muted-foreground">
				<span className="icon-[mdi--loading] h-4 w-4 animate-spin" />
				{status.text}
			</p>
		);
	}
	return (
		<div className="mt-4 rounded-r-lg border-l-2 border-destructive bg-destructive/10 py-2.5 pr-3 pl-3">
			<p className="text-[12.5px] leading-relaxed break-words text-destructive">{status.text}</p>
		</div>
	);
}

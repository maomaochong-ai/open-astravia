import { cn } from "@astravia-org/ui/utils";
import type { ReactNode } from "react";
import { ScrollFade } from "../shared/ScrollFade";

/** 舞台上的扁平色块：浅色下舞台背景与 card 几乎同亮，要深一档的 muted 才看得出轮廓。 */
const STAGE_SURFACE = "bg-muted dark:bg-card";

/** 选中的那段原文，是批注舞台的主体：不加框，只用大一号的字和一个淡色引号撑起来。 */
export function AnnotationQuoteView({ quote }: { quote: string }) {
	return (
		<figure className="flex flex-col gap-2 px-1">
			<span className="icon-[mdi--format-quote-open] h-7 w-7 -translate-x-1 text-primary/50" aria-hidden />
			<blockquote className="line-clamp-6 select-text whitespace-pre-wrap break-words text-[17px] font-medium leading-[1.65] text-foreground">
				{quote}
			</blockquote>
		</figure>
	);
}

/**
 * 顺手一问的单行输入：一枚胶囊，随内容长高到几行为止；回车发送，Shift+回车换行。
 * 回答进行中，发送按钮换成停止按钮。
 */
export function AnnotationComposer({
	value,
	pending,
	status,
	labels,
	onChange,
	onSend,
	onCancel,
}: {
	value: string;
	pending: boolean;
	/** 胶囊下方的一行状态说明，例如「正在回答」。 */
	status?: string;
	labels: { question: string; send: string; cancel: string };
	onChange(value: string): void;
	onSend(): void;
	onCancel(): void;
}) {
	const canSend = !pending && value.trim().length > 0;
	return (
		<div className="flex flex-col gap-2">
			<form
				className={cn(STAGE_SURFACE, "flex items-end gap-2 rounded-[22px] py-1.5 pr-1.5 pl-4")}
				onSubmit={(event) => {
					event.preventDefault();
					if (canSend) onSend();
				}}
			>
				<textarea
					value={value}
					maxLength={20000}
					rows={1}
					aria-label={labels.question}
					placeholder={labels.question}
					onChange={(event) => onChange(event.target.value)}
					onKeyDown={(event) => {
						if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
						event.preventDefault();
						event.currentTarget.form?.requestSubmit();
					}}
					className="field-sizing-content max-h-32 min-h-8 flex-1 resize-none bg-transparent py-1.5 text-[13px] leading-5 text-foreground outline-none placeholder:text-muted-foreground/60"
				/>
				{pending ? (
					<button
						type="button"
						aria-label={labels.cancel}
						title={labels.cancel}
						onClick={onCancel}
						className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-foreground/10 text-foreground transition-colors hover:bg-foreground/15"
					>
						<span className="h-2.5 w-2.5 rounded-[2px] bg-current" aria-hidden />
					</button>
				) : (
					<button
						type="submit"
						aria-label={labels.send}
						title={labels.send}
						disabled={!canSend}
						className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-foreground text-background transition-opacity hover:opacity-85 disabled:opacity-25"
					>
						<span className="icon-[solar--arrow-up-linear] h-4 w-4" aria-hidden />
					</button>
				)}
			</form>
			{status ? (
				<p className="flex items-center gap-2 px-4 text-[12px] text-muted-foreground">
					<span className="astravia-live-dot h-1.5 w-1.5 shrink-0 rounded-full bg-primary" aria-hidden />
					<span role="status">{status}</span>
				</p>
			) : null}
		</div>
	);
}

/** 一问一答：问题是靠右的小气泡，回答在左侧铺开、不加底色。 */
export function AnnotationTurnView({ question, children }: { question: string; children: ReactNode }) {
	return (
		<article className="flex flex-col gap-3 text-[13px]">
			<p
				className={cn(
					STAGE_SURFACE,
					"max-w-[85%] select-text self-end rounded-[18px] px-3.5 py-2 leading-relaxed whitespace-pre-wrap break-words text-foreground",
				)}
			>
				{question}
			</p>
			<div className="flex flex-col gap-2 px-1">{children}</div>
		</article>
	);
}

/** 回答还没收到第一个字时的占位：两条淡色横条，只动透明度。 */
export function AnnotationAnswerPlaceholder() {
	return (
		<span className="flex flex-col gap-2 py-1" aria-hidden>
			<span className={cn(STAGE_SURFACE, "h-2.5 w-11/12 animate-pulse rounded-full")} />
			<span className={cn(STAGE_SURFACE, "h-2.5 w-2/3 animate-pulse rounded-full")} />
		</span>
	);
}

export function AnnotationHistoryView({
	items,
	query,
	labels,
	onQueryChange,
	onOpen,
}: {
	items: readonly { id: string; quote: string; title: string }[];
	query: string;
	labels: { search: string; empty: string };
	onQueryChange(value: string): void;
	onOpen(id: string): void;
}) {
	return (
		<div className="flex min-h-0 flex-1 flex-col">
			<label
				className={cn(
					STAGE_SURFACE,
					"mx-1.5 mb-4 flex h-10 shrink-0 items-center gap-2.5 rounded-xl px-3.5 text-muted-foreground",
				)}
			>
				<span className="icon-[solar--magnifer-linear] h-4 w-4 shrink-0" aria-hidden />
				<input
					type="search"
					value={query}
					placeholder={labels.search}
					aria-label={labels.search}
					onChange={(event) => onQueryChange(event.target.value)}
					className="min-w-0 flex-1 bg-transparent text-[13px] text-foreground outline-none placeholder:text-muted-foreground/60"
				/>
			</label>
			<ScrollFade edges="both" fadeSize={32} className="min-h-0 flex-1 overflow-y-auto p-1.5">
				{items.length === 0 ? (
					<p className="px-1 py-3 text-[13px] leading-relaxed text-muted-foreground/70">{labels.empty}</p>
				) : (
					<ul className="flex flex-col gap-1.5">
						{items.map((item) => (
							<li key={item.id}>
								<button
									type="button"
									onClick={() => onOpen(item.id)}
									className={cn(
										STAGE_SURFACE,
										"flex w-full flex-col gap-1.5 rounded-xl px-4 py-3 text-left outline-none transition-colors hover:bg-accent focus-visible:bg-accent dark:hover:bg-accent dark:focus-visible:bg-accent",
									)}
								>
									<span className="line-clamp-2 text-[13px] font-medium text-foreground">{item.title}</span>
									<span className="flex min-w-0 items-center gap-1.5 text-[12px] text-muted-foreground/80">
										<span className="icon-[mdi--format-quote-open] h-3 w-3 shrink-0" aria-hidden />
										<span className="truncate">{item.quote}</span>
									</span>
								</button>
							</li>
						))}
					</ul>
				)}
			</ScrollFade>
		</div>
	);
}

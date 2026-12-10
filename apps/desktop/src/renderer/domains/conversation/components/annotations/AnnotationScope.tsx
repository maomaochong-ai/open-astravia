import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { useSetAtom } from "jotai";
import { useTranslation } from "react-i18next";
import { Dialog } from "radix-ui";
import { Button } from "@shared/components/ui/button";
import { RendererMarkdownContent } from "@shared/components/RendererMarkdownContent";
import { pendingScrollToEntryAtom } from "@shared/store/atoms";
import type { ActiveSession } from "@shared/store/atoms";
import { useShortcutScope } from "@shared/shortcuts";
import {
	AnnotationAnswerPlaceholder,
	AnnotationComposer,
	AnnotationHistoryView,
	AnnotationQuoteView,
	AnnotationTurnView,
} from "@astravia-org/theme-ui/chat";
import { ScrollFade, StageDialogContent } from "@astravia-org/theme-ui/shared";
import { useAnnotationModel } from "./useAnnotationModel";
import type { MessageAnnotation } from "../../../../../shared/message-annotations";

interface AnnotationActions {
	notes: readonly MessageAnnotation[];
	ask(entryId: string, quote: string, origin: HTMLElement | null): void;
	show(id: string, origin: HTMLElement | null): void;
	history(origin: HTMLElement | null): void;
}
const AnnotationContext = createContext<AnnotationActions | null>(null);
export const useAnnotations = () => useContext(AnnotationContext);

/**
 * Annotations of `session` for the messages in `children`. The panel and its
 * state belong to one session and live beside the children, keyed by the
 * session: switching sessions resets them without remounting the message list.
 * Without a session the children see no annotation actions.
 */
export function AnnotationScope({
	session,
	sourceEntryIds,
	children,
}: {
	session: ActiveSession | null;
	sourceEntryIds: readonly string[];
	children: ReactNode;
}) {
	const [actions, setActions] = useState<AnnotationActions | null>(null);
	return (
		<AnnotationContext.Provider value={actions}>
			{children}
			{session ? (
				<AnnotationPanel
					key={session.sessionPath}
					session={session}
					sourceEntryIds={sourceEntryIds}
					onActions={setActions}
				/>
			) : null}
		</AnnotationContext.Provider>
	);
}

/** One session's annotation panel; it publishes stable actions for the message list. */
function AnnotationPanel({
	session,
	sourceEntryIds,
	onActions,
}: {
	session: ActiveSession;
	sourceEntryIds: readonly string[];
	onActions: (actions: AnnotationActions | null) => void;
}) {
	const model = useAnnotationModel(session);
	const { t } = useTranslation("chat");
	const setScroll = useSetAtom(pendingScrollToEntryAtom);
	const [query, setQuery] = useState("");
	const [thread, setThread] = useState<HTMLDivElement | null>(null);
	// 关掉舞台时焦点要回到打开它的那条消息上。
	const originRef = useRef<HTMLElement | null>(null);
	const artworkRef = useRef<HTMLDivElement>(null);
	const openAt = (origin: HTMLElement | null) => {
		originRef.current = origin;
		model.setOpen(true);
	};
	const history = (origin: HTMLElement | null) => {
		model.setTarget(null);
		setQuery("");
		openAt(origin);
	};
	useShortcutScope({
		id: `annotations:${session.sessionPath}`,
		kind: "overlay",
		active: model.open,
		bindings: [{ key: "escape", run: () => model.setOpen(false) }],
	});
	const commands = useRef<Omit<AnnotationActions, "notes">>({ ask: () => {}, show: () => {}, history });
	commands.current = {
		ask: (entryId, quote, origin) => {
			if (model.note || model.target?.entryId !== entryId || model.target?.quote !== quote)
				model.setTarget({ id: crypto.randomUUID(), entryId, quote });
			openAt(origin);
		},
		show: (id, origin) => {
			const note = model.notes.find((item) => item.id === id);
			if (note) {
				model.setTarget(note);
				openAt(origin);
			}
		},
		history,
	};
	// Stable entry points: message rows re-render when the notes change, not on every panel render.
	const ask = useCallback<AnnotationActions["ask"]>((...args) => commands.current.ask(...args), []);
	const show = useCallback<AnnotationActions["show"]>((...args) => commands.current.show(...args), []);
	const openHistory = useCallback<AnnotationActions["history"]>((...args) => commands.current.history(...args), []);
	const actions = useMemo<AnnotationActions>(
		() => ({ notes: model.notes, ask, show, history: openHistory }),
		[model.notes, ask, show, openHistory],
	);
	useLayoutEffect(() => onActions(actions), [actions, onActions]);
	useLayoutEffect(() => () => onActions(null), [onActions]);
	const turns = model.note?.turns ?? [];
	const last = turns.at(-1);
	const sourceAvailable = model.target && sourceEntryIds.includes(model.target.entryId);
	// 打开、切到另一条批注、追问出新一轮时，问答停在最底下，看得到最新的回答和提问框。
	useEffect(() => {
		if (thread) thread.scrollTop = thread.scrollHeight;
	}, [thread, model.target?.id, turns.length]);
	const filtered = model.notes.filter((note) =>
		`${note.quote} ${note.turns.map((turn) => `${turn.question} ${turn.answer}`).join(" ")}`
			.toLocaleLowerCase()
			.includes(query.toLocaleLowerCase()),
	);
	const errorNotice = model.error ? (
		<div
			role="alert"
			className="flex shrink-0 items-center justify-between gap-3 rounded-xl bg-destructive/10 px-3.5 py-2.5 text-[12px] leading-relaxed text-destructive"
		>
			<span>{t("annotations.error")}</span>
			<Button variant="ghost" size="sm" className="shrink-0" onClick={() => void model.reload()}>
				{t("annotations.reload")}
			</Button>
		</div>
	) : null;
	return (
		<Dialog.Root open={model.open} onOpenChange={model.setOpen}>
			<StageDialogContent
				closeLabel={t("annotations.close")}
				headerActions={
					model.target ? (
						// 与舞台右上角的关闭键同一形状、更安静一档：这是离开本条批注、回到列表的入口。
						<button
							type="button"
							title={t("annotations.history")}
							aria-label={t("annotations.history")}
							onClick={() => {
								model.setTarget(null);
								setQuery("");
							}}
							className="flex h-9 w-9 items-center justify-center rounded-full bg-muted text-foreground outline-none transition-[transform,background-color] hover:scale-105 hover:bg-accent active:scale-95 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background dark:bg-white/10 dark:hover:bg-white/20"
						>
							<span aria-hidden className="icon-[solar--history-linear] h-[18px] w-[18px]" />
						</button>
					) : undefined
				}
				onOpenAutoFocus={(event) => {
					// 舞台一打开就能打字：有提问框落在提问框，翻历史时落在搜索框。
					event.preventDefault();
					artworkRef.current?.querySelector<HTMLElement>("textarea, input")?.focus();
				}}
				onCloseAutoFocus={(event) => {
					event.preventDefault();
					if (originRef.current?.isConnected) originRef.current.focus();
				}}
				artwork={
					<div
						ref={artworkRef}
						className="flex max-h-[calc(100vh-112px)] w-[min(520px,calc(100vw-64px))] flex-col gap-6"
					>
						{model.target ? (
							<>
								<div className="shrink-0 px-1.5">
									<AnnotationQuoteView quote={model.target.quote} />
								</div>
								{turns.length > 0 ? (
									<ScrollFade
										edges="both"
										fadeSize={32}
										onScrollRef={setThread}
										className="flex min-h-0 flex-1 flex-col gap-7 overflow-y-auto px-1.5 py-1"
									>
										{turns.map((turn, index) => (
											<AnnotationTurnView key={`${model.target?.id}:${index}`} question={turn.question}>
												{turn.answer ? (
													<RendererMarkdownContent
														text={turn.answer}
														isStreamingTail={turn.status === "pending"}
														className="text-[13px]"
													/>
												) : turn.status === "pending" ? (
													<AnnotationAnswerPlaceholder />
												) : null}
												{turn.status !== "completed" && turn.status !== "pending" ? (
													<p role="status" className="text-[12px] text-muted-foreground">
														{t(`annotations.status.${turn.status}`)}
													</p>
												) : null}
												{turn.stopReason === "length" ? (
													<p className="text-[12px] text-muted-foreground">{t("annotations.length")}</p>
												) : null}
											</AnnotationTurnView>
										))}
										{last && last.status !== "completed" && !model.pending ? (
											<Button variant="field" size="sm" className="self-start" onClick={() => void model.send(true)}>
												<span className="icon-[solar--refresh-linear] h-3.5 w-3.5" aria-hidden />
												{t("annotations.retry")}
											</Button>
										) : null}
									</ScrollFade>
								) : null}
								{errorNotice}
								<div className="shrink-0">
									<AnnotationComposer
										value={model.draft}
										pending={model.pending}
										status={model.pending ? t("annotations.answering") : undefined}
										onChange={model.setDraft}
										onSend={() => void model.send()}
										onCancel={() => void model.cancel()}
										labels={{
											question: t("annotations.question"),
											send: t("annotations.send"),
											cancel: t("annotations.cancel"),
										}}
									/>
								</div>
							</>
						) : (
							<>
								{errorNotice}
								{model.loading ? (
									<p role="status" className="px-1.5 py-3 text-[13px] text-muted-foreground/70">
										{t("annotations.loading")}
									</p>
								) : (
									<AnnotationHistoryView
										query={query}
										onQueryChange={setQuery}
										items={filtered.map((note) => ({
											id: note.id,
											title: note.turns[0]?.question ?? note.quote,
											quote: note.quote,
										}))}
										labels={{ search: t("annotations.search"), empty: t("annotations.empty") }}
										onOpen={(id) => {
											const note = model.notes.find((item) => item.id === id);
											if (note) model.setTarget(note);
										}}
									/>
								)}
							</>
						)}
					</div>
				}
			>
				<Dialog.Title className="text-[20px] font-semibold text-foreground">{t("annotations.title")}</Dialog.Title>
				<Dialog.Description className="mt-2 text-[13px] leading-relaxed text-muted-foreground">
					{model.target ? t("annotations.contextHint") : t("annotations.historyHint")}
				</Dialog.Description>
				{model.target ? (
					<Button
						variant="field"
						className="mt-7 w-full"
						disabled={!sourceAvailable}
						title={!sourceAvailable ? t("annotations.sourceUnavailable") : undefined}
						onClick={() => {
							if (model.target) setScroll({ entryId: model.target.entryId });
							model.setOpen(false);
						}}
					>
						<span className="icon-[solar--arrow-left-up-linear] h-3.5 w-3.5" aria-hidden />
						{t("annotations.source")}
					</Button>
				) : null}
			</StageDialogContent>
		</Dialog.Root>
	);
}

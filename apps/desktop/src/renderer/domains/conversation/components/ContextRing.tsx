import { ContextRingView } from "@astravia-org/theme-ui/chat/ContextRingView";
import { AgentAvatarView } from "@astravia-org/theme-ui/chat/AgentAvatarView";
import { ScrollFade, StageDialogContent } from "@astravia-org/theme-ui/shared";
import { Button } from "@shared/components/ui/button";
import { formatUsdCost } from "@shared/lib/format-cost";
import { chatMessagesAtom } from "@shared/store/atoms";
import { cn } from "@astravia-org/ui/utils";
import { useAtomValue } from "jotai";
import { Dialog } from "radix-ui";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { ContextRingModel, ContextRingScopeModel } from "../hooks/useContextRingModel";
import {
	buildContextRingBarSegments,
	type ContextRingDetailGroup,
	type ContextRingDetailGroupKind,
	type ContextRingDetailsModel,
} from "../services/context-ring-details";

/** 分段配色由主题的等亮度色板提供，见 styles.css 的 --context-segment-*。 */
const GROUP_COLORS: Record<ContextRingDetailGroupKind, string> = {
	instructions: "var(--context-segment-1)",
	capabilities: "var(--context-segment-2)",
	tools: "var(--context-segment-3)",
	conversation: "var(--context-segment-4)",
	runtime: "var(--context-segment-5)",
};

interface ContextRingState {
	readonly model: ContextRingModel;
	readonly scopes: readonly ContextRingScopeModel[];
	readonly registerScope: (scope: ContextRingScopeModel) => void;
	readonly unregisterScope: (id: string) => void;
	readonly activeScope: ContextRingScopeModel | null;
	readonly setActiveScope: (id: string) => void;
	readonly open: boolean;
	readonly setOpen: (open: boolean) => void;
	readonly activeGroup: ContextRingDetailGroupKind | null;
	readonly setActiveGroup: (group: ContextRingDetailGroupKind | null) => void;
}

const ContextRingContext = createContext<ContextRingState | null>(null);

export interface ContextRingRootProps {
	readonly model: ContextRingModel | null;
	readonly children: ReactNode;
}

export function ContextRingRoot({ model, children }: ContextRingRootProps): JSX.Element | null {
	const [open, setOpen] = useState(false);
	const [activeGroup, setActiveGroup] = useState<ContextRingDetailGroupKind | null>(null);
	const [activeScopeId, setActiveScopeId] = useState<string>();
	const [scopeMap, setScopeMap] = useState<Readonly<Record<string, ContextRingScopeModel>>>({});
	const registerScope = useCallback((scope: ContextRingScopeModel) => {
		setScopeMap((current) => (current[scope.id] === scope ? current : { ...current, [scope.id]: scope }));
	}, []);
	const unregisterScope = useCallback((id: string) => {
		setScopeMap((current) => {
			if (!current[id]) return current;
			const next = { ...current };
			delete next[id];
			return next;
		});
	}, []);
	const scopes = useMemo(() => Object.values(scopeMap), [scopeMap]);
	const activeScope = scopes.find((scope) => scope.id === activeScopeId) ?? scopes[0] ?? null;
	const activeModel = activeScope?.model ?? model;
	useEffect(() => {
		if (!model && open) setOpen(false);
	}, [model, open]);
	useEffect(() => {
		if (!open) setActiveGroup(null);
	}, [open]);
	if (!activeModel) return null;
	return (
		<Dialog.Root open={open} onOpenChange={setOpen}>
			<ContextRingContext.Provider
				value={{
					model: activeModel,
					scopes,
					registerScope,
					unregisterScope,
					activeScope,
					setActiveScope: setActiveScopeId,
					open,
					setOpen,
					activeGroup,
					setActiveGroup,
				}}
			>
				{children}
			</ContextRingContext.Provider>
		</Dialog.Root>
	);
}

export function ContextRingTrigger({ className }: { readonly className?: string }): JSX.Element {
	const context = useContextRingContext("Trigger");
	return (
		<Dialog.Trigger asChild>
			<Button
				type="button"
				variant="ghost"
				size="icon"
				className={`h-7 w-7 shrink-0 rounded-full p-0${className ? ` ${className}` : ""}`}
				aria-label={context.model.tooltip}
			>
				<ContextRingView
					percent={context.model.percent}
					offset={context.model.offset}
					color={context.model.color}
					isCompacting={context.model.isCompacting}
					tooltip={context.model.tooltip}
					hint={context.model.hint}
					onHintAction={() => context.setOpen(true)}
					// 构成舞台开着时不再弹悬停提示，免得关掉舞台后气泡还挂在圈上。
					tooltipDisabled={context.open}
				/>
			</Button>
		</Dialog.Trigger>
	);
}

export interface ContextRingContentProps {
	/** 舞台左侧的主体，通常是 `ContextRing.Details`，团队会话在它上面再放一排成员切换。 */
	readonly children?: ReactNode;
	/** 说明栏里追加的行（`dt` / `dd` 成对），排在模型与实际输入之后。 */
	readonly facts?: ReactNode;
}

/**
 * 构成舞台：左侧是读数、分段色块与分组（或某一组的明细），右侧是标题、说明与模型信息。
 * 主体由调用方组合；标题与说明栏由这里按当前模型画出。
 */
export function ContextRingContent({ children, facts }: ContextRingContentProps = {}): JSX.Element | null {
	const context = useContext(ContextRingContext);
	const { t } = useTranslation("chat");
	if (!context?.open) return null;
	const details = context.model.details;
	return (
		<StageDialogContent
			closeLabel={t("contextRing.details.close")}
			// 焦点留在舞台上，不落到第一条分组：免得一打开就像选中了什么。
			onOpenAutoFocus={(event) => event.preventDefault()}
			artwork={
				<div className="flex max-h-[calc(100vh-112px)] w-[min(480px,calc(100vw-64px))] flex-col gap-6">
					{children}
				</div>
			}
		>
			<Dialog.Title className="text-[20px] font-semibold text-foreground">
				{t("contextRing.details.stageTitle")}
			</Dialog.Title>
			<Dialog.Description className="mt-2 text-[13px] leading-relaxed text-muted-foreground">
				{details ? t("contextRing.details.description") : t("contextRing.details.unavailableAfterRestart")}
			</Dialog.Description>
			<dl className="mt-6 flex flex-col gap-2.5 text-[12px] empty:hidden">
				{details ? (
					<>
						<div className="flex items-baseline justify-between gap-3">
							<dt className="shrink-0 text-muted-foreground">{t("contextRing.details.model")}</dt>
							<dd className="truncate font-medium text-foreground" title={details.model}>
								{details.model}
							</dd>
						</div>
						<div className="flex items-baseline justify-between gap-3">
							<dt className="shrink-0 text-muted-foreground">{t("contextRing.details.actual")}</dt>
							<dd className="truncate font-medium tabular-nums text-foreground">
								{details.actualTokens ?? t("contextRing.details.unknown")} / {details.windowLabel}
							</dd>
						</div>
					</>
				) : null}
				{facts}
			</dl>
		</StageDialogContent>
	);
}

/** Default context composition body shared by ordinary and Team conversations. */
export function ContextRingDetails(): JSX.Element {
	const context = useContextRingContext("Details");
	const details = context.model.details;
	const selected = details?.groups.find((group) => group.id === context.activeGroup) ?? null;
	if (selected) return <GroupDetailPane group={selected} onBack={() => context.setActiveGroup(null)} />;
	return (
		<>
			<UsageReadout model={context.model} />
			{details ? <OverviewPane details={details} onSelect={context.setActiveGroup} /> : null}
		</>
	);
}

export interface ContextRingScopeListProps {
	readonly children: ReactNode;
	readonly className?: string;
}

/** 团队会话的成员切换：舞台主体最上面的一排胶囊。 */
export function ContextRingScopeList({ children, className }: ContextRingScopeListProps): JSX.Element {
	return <div className={cn("-mx-1 flex shrink-0 gap-1.5 overflow-x-auto px-1 pb-1", className)}>{children}</div>;
}

export type ContextRingScopeProps = ContextRingScopeModel;

export function ContextRingScope({ id, label, avatar, blueprintId, model }: ContextRingScopeProps): JSX.Element {
	const context = useContextRingContext("Scope");
	const { registerScope, unregisterScope } = context;
	const scope = useMemo(
		() => ({ id, label, avatar, blueprintId, model }),
		[id, label, avatar, blueprintId, model],
	);
	useEffect(() => {
		registerScope(scope);
		return () => unregisterScope(id);
	}, [id, registerScope, scope, unregisterScope]);
	const selected = context.activeScope?.id === id;
	return (
		<button
			type="button"
			aria-pressed={selected}
			onClick={() => {
				context.setActiveScope(id);
				context.setActiveGroup(null);
			}}
			className={cn(
				"flex shrink-0 items-center gap-1.5 rounded-full py-1 pr-3 pl-1 text-[12px] transition-colors",
				selected
					? "bg-muted text-foreground dark:bg-card"
					: "text-muted-foreground hover:bg-muted/60 hover:text-foreground dark:hover:bg-card/60",
			)}
		>
			<AgentAvatarView name={label} avatar={avatar} size="sm" />
			<span className="max-w-28 truncate">{label}</span>
		</button>
	);
}

function ContextRingDefault({ className, model }: { className?: string; model: ContextRingModel | null }): JSX.Element | null {
	return (
		<ContextRingRoot model={model}>
			<ContextRingTrigger className={className} />
			<ContextRingContent facts={<SessionCostFact />}>
				<ContextRingDetails />
			</ContextRingContent>
		</ContextRingRoot>
	);
}

/**
 * 本会话到目前为止的估算花费，与 Token 用量弹窗的「会话总计」同源。
 * 只在舞台打开时挂载，输入栏平时不订阅消息流。没有任何计价时不显示。
 */
function SessionCostFact(): JSX.Element | null {
	const { t, i18n } = useTranslation("chat");
	const messages = useAtomValue(chatMessagesAtom);
	const cost = useMemo(() => {
		let total = 0;
		for (const message of messages) {
			if (message.kind !== "agent") continue;
			for (const usage of message.usages ?? []) total += usage.cost?.total ?? 0;
		}
		return total;
	}, [messages]);
	if (cost <= 0) return null;
	return (
		<div className="flex items-baseline justify-between gap-3">
			<dt className="shrink-0 text-muted-foreground">{t("contextRing.details.sessionCost")}</dt>
			<dd
				className="truncate font-medium tabular-nums text-foreground"
				title={t("contextRing.details.sessionCostHint")}
			>
				{formatUsdCost(cost, i18n.resolvedLanguage ?? i18n.language)}
			</dd>
		</div>
	);
}

function useContextRingContext(part: string): ContextRingState {
	const context = useContext(ContextRingContext);
	if (!context) throw new Error(`ContextRing.${part} must be used within ContextRing.Root`);
	return context;
}

export const ContextRing = Object.assign(ContextRingDefault, {
	Root: ContextRingRoot,
	Trigger: ContextRingTrigger,
	Content: ContextRingContent,
	Details: ContextRingDetails,
	ScopeList: ContextRingScopeList,
	Scope: ContextRingScope,
});

/** 舞台主体的大号读数：窗口占用百分比，下面一行用量。读数用等宽数字，变化时不左右跳。 */
function UsageReadout({ model }: { model: ContextRingModel }): JSX.Element {
	const { value, detail, critical } = model.hint;
	return (
		<div className="flex shrink-0 flex-col gap-2 px-1">
			<span
				className={cn(
					"text-[56px] leading-none font-semibold tracking-tight tabular-nums",
					critical ? "text-destructive" : "text-foreground",
				)}
			>
				{value ?? "—"}
			</span>
			<span className="text-[13px] tabular-nums text-muted-foreground">{detail}</span>
		</div>
	);
}

/** 分段色块（每组一块矩形，可点）和下面的分组列表。 */
function OverviewPane({
	details,
	onSelect,
}: {
	details: ContextRingDetailsModel;
	onSelect: (group: ContextRingDetailGroupKind) => void;
}): JSX.Element {
	const segments = useMemo(() => buildContextRingBarSegments(details.groups), [details.groups]);
	return (
		<>
			<div className="flex h-12 shrink-0 gap-[3px] px-1">
				{segments.map((segment) => {
					const group = details.groups.find((item) => item.id === segment.id);
					return (
						<button
							key={segment.id}
							type="button"
							title={group ? `${group.title} · ${group.tokens} · ${group.share}` : undefined}
							aria-label={group?.title}
							onClick={() => onSelect(segment.id)}
							style={{ width: `${segment.percent}%`, backgroundColor: GROUP_COLORS[segment.id] }}
							className="h-full min-w-1 rounded-[6px] transition-opacity hover:opacity-80"
						/>
					);
				})}
			</div>
			<ScrollFade edges="both" fadeSize={24} className="-mt-2 min-h-0 flex-1 overflow-y-auto">
				<div className="flex flex-col">
					{details.groups.map((group) => (
						<button
							key={group.id}
							type="button"
							onClick={() => onSelect(group.id)}
							className="group grid w-full grid-cols-[auto_minmax(0,1fr)_auto_auto_auto] items-center gap-x-3 rounded-xl px-3 py-2.5 text-left transition-colors hover:bg-muted dark:hover:bg-card"
						>
							<span
								className="h-2.5 w-2.5 shrink-0 rounded-[3px]"
								style={{ backgroundColor: GROUP_COLORS[group.id] }}
								aria-hidden="true"
							/>
							<span className="truncate text-[13px] text-foreground">{group.title}</span>
							<span className="text-[13px] font-medium tabular-nums text-foreground">{group.tokens}</span>
							<span className="w-12 text-right text-[12px] tabular-nums text-muted-foreground">{group.share}</span>
							<span
								className="icon-[solar--alt-arrow-right-linear] h-3.5 w-3.5 text-muted-foreground/50 transition-colors group-hover:text-muted-foreground"
								aria-hidden="true"
							/>
						</button>
					))}
				</div>
			</ScrollFade>
		</>
	);
}

/** 某一组的明细：组名与合计在上，每一项下面垫一根同色比例条，按组内最大的一项满格。 */
function GroupDetailPane({
	group,
	onBack,
}: {
	group: ContextRingDetailGroup;
	onBack: () => void;
}): JSX.Element {
	const { t } = useTranslation("chat");
	const largest = Math.max(1, ...group.sections.map((section) => section.tokenCount));
	return (
		<>
			<div className="flex shrink-0 items-center gap-3 px-1">
				<button
					type="button"
					onClick={onBack}
					aria-label={t("contextRing.details.back")}
					className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-muted text-foreground transition-colors hover:bg-accent dark:bg-card dark:hover:bg-accent"
				>
					<span className="icon-[solar--alt-arrow-left-linear] h-4 w-4" aria-hidden="true" />
				</button>
				<div className="flex min-w-0 flex-1 flex-col gap-0.5">
					<div className="flex items-center gap-2">
						<span
							className="h-2.5 w-2.5 shrink-0 rounded-[3px]"
							style={{ backgroundColor: GROUP_COLORS[group.id] }}
							aria-hidden="true"
						/>
						<span className="truncate text-[15px] font-semibold text-foreground">{group.title}</span>
					</div>
					<span className="text-[12px] text-muted-foreground">
						{t("contextRing.details.items", { count: group.itemCount })}
						{group.unknownCount > 0
							? ` · ${t("contextRing.details.unknownItems", { count: group.unknownCount })}`
							: null}
					</span>
				</div>
				<div className="flex shrink-0 flex-col items-end gap-0.5">
					<span className="text-[15px] font-semibold tabular-nums text-foreground">{group.tokens}</span>
					<span className="text-[12px] tabular-nums text-muted-foreground">{group.share}</span>
				</div>
			</div>
			<ScrollFade edges="both" fadeSize={24} className="min-h-0 flex-1 overflow-y-auto">
				<div className="flex flex-col gap-1">
					{group.sections.map((section) => {
						const meta = [
							section.metadata,
							section.itemCount > 1 ? t("contextRing.details.items", { count: section.itemCount }) : "",
							section.unknownCount > 0
								? t("contextRing.details.unknownItems", { count: section.unknownCount })
								: "",
						]
							.filter(Boolean)
							.join(" · ");
						return (
							<div key={section.id} className="flex flex-col gap-2 rounded-xl px-3 py-2.5">
								<div className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-baseline gap-x-3">
									<div className="min-w-0">
										<div className="truncate text-[13px] text-foreground" title={section.title}>
											{section.title}
										</div>
										{meta ? (
											<div className="truncate text-[12px] text-muted-foreground" title={meta}>
												{meta}
											</div>
										) : null}
									</div>
									<span className="text-[13px] font-medium tabular-nums text-foreground">{section.tokens}</span>
									<span className="w-12 text-right text-[12px] tabular-nums text-muted-foreground">
										{section.share}
									</span>
								</div>
								<div className="h-1 overflow-hidden rounded-full bg-foreground/[0.06]">
									<div
										className="h-full rounded-full"
										style={{
											width: `${(section.tokenCount / largest) * 100}%`,
											backgroundColor: GROUP_COLORS[group.id],
										}}
									/>
								</div>
							</div>
						);
					})}
				</div>
			</ScrollFade>
		</>
	);
}

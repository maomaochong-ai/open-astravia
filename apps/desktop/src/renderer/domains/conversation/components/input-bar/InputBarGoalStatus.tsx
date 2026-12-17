import { Button } from "@shared/components/ui/button";
import { cn } from "@shared/lib/utils";
import type { CodingAgentGoalStatus } from "@astravia/coding-agent/session-extensions";
import { ScrollFade, StageDialogContent } from "@astravia-org/theme-ui/shared";
import { Dialog } from "radix-ui";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { goalStatusDetailKey } from "../../services/goal-status-detail";
import type { InputBarGoalModel } from "./types";

const STATUS_KEYS = {
	active: "goalMode.status.active",
	paused: "goalMode.status.paused",
	blocked: "goalMode.status.blocked",
	usage_limited: "goalMode.status.usage_limited",
	complete: "goalMode.status.complete",
} as const;

const COPY_FEEDBACK_MS = 1800;

function statusClassName(status: CodingAgentGoalStatus): string {
	switch (status) {
		case "active":
			return "text-primary";
		case "blocked":
			return "text-destructive";
		case "usage_limited":
			return "text-amber-400";
		case "complete":
			return "text-emerald-400";
		case "paused":
			return "text-muted-foreground";
	}
}

function StageFact({ label, children }: { readonly label: string; readonly children: ReactNode }): JSX.Element {
	return (
		<div className="flex items-baseline justify-between gap-3">
			<dt className="shrink-0 text-muted-foreground">{label}</dt>
			<dd className="truncate font-medium tabular-nums text-foreground">{children}</dd>
		</div>
	);
}

/** 当前目标的紧凑摘要；点击后在舞台浮层中展示完整提示词、运行统计与管理操作。 */
export function InputBarGoalStatus({
	goal,
	className,
}: {
	readonly goal: InputBarGoalModel;
	readonly className?: string;
}): JSX.Element {
	const { t } = useTranslation("chat");
	const [open, setOpen] = useState(false);
	const [copied, setCopied] = useState(false);
	const copyResetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
	const { state } = goal;
	const canResume =
		state.status === "paused" || state.status === "blocked" || state.status === "usage_limited";
	const statusLabel = t(STATUS_KEYS[state.status]);
	const detailKey = goalStatusDetailKey(state.statusDetail);

	useEffect(() => {
		return () => {
			if (copyResetTimerRef.current) clearTimeout(copyResetTimerRef.current);
		};
	}, []);

	const handleOpenChange = (nextOpen: boolean): void => {
		setOpen(nextOpen);
		if (!nextOpen) {
			if (copyResetTimerRef.current) {
				clearTimeout(copyResetTimerRef.current);
				copyResetTimerRef.current = null;
			}
			setCopied(false);
		}
	};

	const handleCopyPrompt = async (): Promise<void> => {
		try {
			await navigator.clipboard.writeText(state.objective);
			setCopied(true);
			if (copyResetTimerRef.current) clearTimeout(copyResetTimerRef.current);
			copyResetTimerRef.current = setTimeout(() => {
				copyResetTimerRef.current = null;
				setCopied(false);
			}, COPY_FEEDBACK_MS);
		} catch (error) {
			console.error("[GoalMode] failed to copy goal prompt:", error);
		}
	};

	return (
		<div className={cn("flex min-w-0 justify-start px-1 pt-1.5", className)}>
			<Dialog.Root open={open} onOpenChange={handleOpenChange}>
				<Dialog.Trigger asChild>
					<button
						type="button"
						aria-label={t("goalMode.summary.groupLabel")}
						title={state.objective}
						className={cn(
							"group flex min-w-0 max-w-full items-center gap-2 rounded-full px-2 py-1 text-[11px] transition-colors",
							open ? "bg-accent/60" : "hover:bg-accent/50",
						)}
					>
						<span
							aria-hidden
							className={cn(
								"icon-[solar--target-linear] h-3.5 w-3.5 shrink-0",
								statusClassName(state.status),
							)}
						/>
						<span className={cn("shrink-0 font-medium", statusClassName(state.status))}>
							{statusLabel}
						</span>
						<span className="min-w-0 flex-1 truncate text-left font-medium text-foreground">
							{state.objective}
						</span>
					</button>
				</Dialog.Trigger>
				{open ? (
					<StageDialogContent
						closeLabel={t("goalMode.actions.close")}
						onOpenAutoFocus={(event) => event.preventDefault()}
						artwork={
							<ScrollFade
								edges="both"
								fadeSize={24}
								className="max-h-[calc(100vh-112px)] w-[min(560px,calc(100vw-64px))] overflow-y-auto"
							>
								<div className="rounded-xl border border-border/50 bg-card/50 backdrop-blur-sm">
									<div className="flex items-center justify-between gap-3 border-b border-border/40 px-4 py-2.5">
										<div className="flex min-w-0 items-center gap-2">
											<span
												aria-hidden
												className={cn(
													"icon-[solar--target-linear] h-4 w-4 shrink-0",
													statusClassName(state.status),
												)}
											/>
											<span className="truncate text-[12px] font-medium text-muted-foreground">
												{t("goalMode.stage.promptLabel")}
											</span>
										</div>
										<Button
											type="button"
											variant="ghost"
											size="xs"
											onClick={() => void handleCopyPrompt()}
										>
											<span
												aria-hidden
												className={cn(
													"h-3.5 w-3.5",
													copied
														? "icon-[solar--check-circle-linear] text-emerald-400"
														: "icon-[solar--copy-linear]",
												)}
											/>
											{copied ? t("goalMode.actions.copiedPrompt") : t("goalMode.actions.copyPrompt")}
										</Button>
									</div>
									<div className="px-4 py-3.5">
										<p className="select-text whitespace-pre-wrap break-words text-[13px] leading-relaxed text-foreground">
											{state.objective}
										</p>
									</div>
								</div>
							</ScrollFade>
						}
					>
						<Dialog.Title className="text-[20px] font-semibold text-foreground">
							{t("goalMode.summary.groupLabel")}
						</Dialog.Title>
						<Dialog.Description className="mt-2 select-text whitespace-pre-wrap text-[13px] leading-relaxed text-muted-foreground">
							{state.statusDetail
								? detailKey
									? t(detailKey)
									: state.statusDetail
								: t("goalMode.stage.description")}
						</Dialog.Description>
						<dl className="mt-6 flex flex-col gap-2.5 text-[12px]">
							<StageFact label={t("goalMode.stage.status")}>
								<span className={statusClassName(state.status)}>{statusLabel}</span>
							</StageFact>
							<StageFact label={t("goalMode.stage.tokens")}>{state.tokensUsed.toLocaleString()}</StageFact>
							<StageFact label={t("goalMode.stage.duration")}>
								{t("goalMode.stage.durationValue", { seconds: state.timeUsedSeconds })}
							</StageFact>
							<StageFact label={t("goalMode.stage.continuations")}>
								{t("goalMode.stage.continuationsValue", { count: state.continuationCount })}
							</StageFact>
						</dl>
						<div className="mt-6 flex flex-col gap-2">
							{state.status === "active" ? (
								<Button
									type="button"
									variant="outline"
									size="sm"
									disabled={goal.busy}
									onClick={() => void goal.onPause()}
								>
									<span aria-hidden className="icon-[solar--pause-circle-linear] h-3.5 w-3.5" />
									{t("goalMode.actions.pause")}
								</Button>
							) : null}
							{canResume ? (
								<Button
									type="button"
									variant="default"
									size="sm"
									disabled={goal.busy}
									onClick={() => void goal.onResume()}
								>
									<span aria-hidden className="icon-[solar--play-circle-linear] h-3.5 w-3.5" />
									{t("goalMode.actions.resume")}
								</Button>
							) : null}
							<Button
								type="button"
								variant="ghost"
								size="sm"
								disabled={goal.busy}
								onClick={async () => {
									if (await goal.onClear()) setOpen(false);
								}}
							>
								<span aria-hidden className="icon-[solar--close-circle-linear] h-3.5 w-3.5" />
								{t("goalMode.actions.clear")}
							</Button>
						</div>
					</StageDialogContent>
				) : null}
			</Dialog.Root>
		</div>
	);
}

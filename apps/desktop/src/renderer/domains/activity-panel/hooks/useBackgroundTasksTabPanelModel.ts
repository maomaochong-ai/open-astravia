import type { BackgroundTaskStageViewLabels, BackgroundWorkViewItem } from "@astravia-org/theme-ui/activity";
import { isBackgroundWorkActive } from "@astravia-org/theme-ui/activity/BackgroundTasksTabPanelView";
import type { DesktopMcpTask } from "@preload/api";
import { subagentErrorPresentation, subagentObjective, subagentUsageLabel } from "@shared/lib/subagent-presentation";
import {
	backgroundTasksBySessionAtom,
	getBackgroundTasksForSession,
	getMcpTasksForSession,
	getSubagentsForSession,
	isSubagentActive,
	isWorkflowTask,
	mcpTasksBySessionAtom,
	type SubagentTask,
	useSubagentsBySession,
} from "@shared/store/atoms";
import type { TFunction } from "i18next";
import { useAtomValue } from "jotai";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useActivityRuntimeIds } from "../registry/context";
import { formatDuration, toBashItem } from "../services/background-task-items";
import { collectRuntimeScoped } from "../services/runtime-scope";

const LIVE_OUTPUT_REFRESH_THROTTLE_MS = 400;

interface SelectedWorkTarget {
	readonly id: string;
	readonly kind: "bash" | "subagent" | "mcp";
}

/**
 * Where the selected task's details appear: in a dialog the user opens, or beside the list, which
 * then always has a selection. `beside-hidden` keeps that selection but stops reading output.
 */
export type BackgroundTaskDetailPlacement = "stage" | "beside" | "beside-hidden";

function toTarget(item: BackgroundWorkViewItem): SelectedWorkTarget {
	return { id: item.id, kind: item.kind ?? "bash" };
}

function findTarget(
	items: readonly BackgroundWorkViewItem[],
	target: SelectedWorkTarget | null,
): BackgroundWorkViewItem | null {
	if (!target) return null;
	return items.find((item) => (item.kind ?? "bash") === target.kind && item.id === target.id) ?? null;
}

interface BashOutputCache {
	readonly key: string;
	readonly text: string;
	readonly loaded: boolean;
}

function subagentStatusMeta(
	status: SubagentTask["status"],
	t: TFunction<"chat">,
): { icon: string; label: string; className: string } {
	switch (status) {
		case "queued":
		case "pending":
			return {
				icon: "icon-[solar--clock-circle-linear]",
				label: t("activityPanel.backgroundTasks.subagentStatusPending"),
				className: "text-muted-foreground",
			};
		case "running":
			return {
				icon: "astravia-live-spin",
				label: t("activityPanel.backgroundTasks.statusRunning"),
				className: "text-emerald-400",
			};
		case "completed":
			return {
				icon: "icon-[solar--check-circle-linear]",
				label: t("activityPanel.backgroundTasks.statusCompleted"),
				className: "text-emerald-400",
			};
		case "failed":
			return {
				icon: "icon-[solar--danger-circle-linear]",
				label: t("activityPanel.backgroundTasks.statusFailed"),
				className: "text-destructive",
			};
		case "interrupted":
			return {
				icon: "icon-[solar--stop-circle-linear]",
				label: t("activityPanel.backgroundTasks.subagentStatusInterrupted"),
				className: "text-muted-foreground",
			};
	}
}

function mcpTaskStatusMeta(
	status: DesktopMcpTask["status"],
	t: TFunction<"chat">,
): { icon: string; label: string; className: string } {
	switch (status) {
		case "working":
			return {
				icon: "astravia-live-spin",
				label: t("activityPanel.mcpTasks.statusWorking"),
				className: "text-emerald-400",
			};
		case "input_required":
			return {
				icon: "icon-[solar--question-circle-linear]",
				label: t("activityPanel.mcpTasks.statusInputRequired"),
				className: "text-amber-400",
			};
		case "completed":
			return {
				icon: "icon-[solar--check-circle-linear]",
				label: t("activityPanel.backgroundTasks.statusCompleted"),
				className: "text-emerald-400",
			};
		case "failed":
			return {
				icon: "icon-[solar--danger-circle-linear]",
				label: t("activityPanel.backgroundTasks.statusFailed"),
				className: "text-destructive",
			};
		case "cancelled":
			return {
				icon: "icon-[solar--stop-circle-linear]",
				label: t("activityPanel.mcpTasks.statusCancelled"),
				className: "text-muted-foreground",
			};
	}
}

function toSubagentItem(agent: SubagentTask, now: number, t: TFunction<"chat">): BackgroundWorkViewItem {
	const meta = subagentStatusMeta(agent.status, t);
	const error = subagentErrorPresentation(agent.errorMessage, t);
	return {
		kind: "subagent",
		id: agent.id,
		agentType: agent.agentType,
		taskName: agent.taskName,
		path: agent.path,
		status: agent.status,
		taskPreview: subagentObjective(agent.task),
		finalText: agent.finalText,
		errorLabel: error?.label,
		errorDetail: error?.detail,
		progressLabel:
			agent.todoProgress && agent.todoProgress.total > 0
				? `${agent.todoProgress.done}/${agent.todoProgress.total}`
				: undefined,
		usageLabel: subagentUsageLabel(agent.usage, t),
		statusIcon: meta.icon,
		statusLabel: meta.label,
		statusClassName: meta.className,
		durationLabel: formatDuration(agent.startedAt, agent.endedAt, now, t),
	};
}

function toMcpTaskItem(task: DesktopMcpTask, now: number, t: TFunction<"chat">): BackgroundWorkViewItem {
	const meta = mcpTaskStatusMeta(task.status, t);
	return {
		kind: "mcp",
		id: task.id,
		serverName: task.serverName,
		toolName: task.toolName,
		status: task.status,
		statusMessage: task.statusMessage,
		statusIcon: meta.icon,
		statusLabel: meta.label,
		statusClassName: meta.className,
		durationLabel: formatDuration(Date.parse(task.createdAt), terminalTimestamp(task), now, t),
	};
}

function terminalTimestamp(task: DesktopMcpTask): number | undefined {
	return task.status === "completed" || task.status === "failed" || task.status === "cancelled"
		? Date.parse(task.lastUpdatedAt)
		: undefined;
}

export interface BackgroundTasksTabPanelModel {
	items: BackgroundWorkViewItem[];
	emptyLabel: string;
	taskCountLabel: string;
	clearFinishedLabel: string | null;
	onClearFinished: () => void;
	stopLabel: string;
	onStop: (id: string, kind: "bash" | "subagent" | "mcp") => void;
	selectedItem: BackgroundWorkViewItem | null;
	selectedOutput: string;
	selectedOutputLoading: boolean;
	stageLabels: BackgroundTaskStageViewLabels;
	onSelectItem: (item: BackgroundWorkViewItem) => void;
	onCloseStage: () => void;
}

export function useBackgroundTasksTabPanelModel({
	detail = "stage",
}: {
	readonly detail?: BackgroundTaskDetailPlacement;
} = {}): BackgroundTasksTabPanelModel {
	const { t } = useTranslation("chat");
	const tasksMap = useAtomValue(backgroundTasksBySessionAtom);
	const mcpTasksMap = useAtomValue(mcpTasksBySessionAtom);
	const runtimeIds = useActivityRuntimeIds();
	const subagentsMap = useSubagentsBySession(runtimeIds);

	// A workspace can aggregate several runtimes (Team), so each row keeps its owning
	// runtime — stop / clear / output read must reach the member runtime that actually runs the task.
	const scopedBashTasks = useMemo(
		() => collectRuntimeScoped(runtimeIds, (runtimeId) => getBackgroundTasksForSession(tasksMap, runtimeId)),
		[tasksMap, runtimeIds],
	);
	// Workflows have their own tab; this panel keeps bash + non-workflow subagents.
	const scopedSubagents = useMemo(
		() =>
			collectRuntimeScoped(runtimeIds, (runtimeId) =>
				getSubagentsForSession(subagentsMap, runtimeId).filter((a) => !isWorkflowTask(a)),
			),
		[subagentsMap, runtimeIds],
	);
	const scopedMcpTasks = useMemo(
		() => collectRuntimeScoped(runtimeIds, (runtimeId) => getMcpTasksForSession(mcpTasksMap, runtimeId)),
		[mcpTasksMap, runtimeIds],
	);
	const bashTasks = useMemo(() => scopedBashTasks.map((row) => row.item), [scopedBashTasks]);
	const subagents = useMemo(() => scopedSubagents.map((row) => row.item), [scopedSubagents]);
	const mcpTasks = useMemo(() => scopedMcpTasks.map((row) => row.item), [scopedMcpTasks]);
	const runtimeIdByItemId = useMemo(() => {
		const map = new Map<string, string>();
		for (const row of scopedBashTasks) map.set(`bash:${row.item.id}`, row.runtimeId);
		for (const row of scopedSubagents) map.set(`subagent:${row.item.id}`, row.runtimeId);
		return map;
	}, [scopedBashTasks, scopedSubagents]);

	const hasRunning =
		bashTasks.some((task) => task.status === "running") ||
		subagents.some((a) => isSubagentActive(a.status)) ||
		mcpTasks.some((task) => task.status === "working" || task.status === "input_required");
	const [now, setNow] = useState(() => Date.now());
	useEffect(() => {
		if (!hasRunning) return;
		const id = window.setInterval(() => setNow(Date.now()), 1000);
		return () => window.clearInterval(id);
	}, [hasRunning]);

	const finishedBashCount = bashTasks.filter((task) => task.status !== "running").length;
	const finishedSubagentCount = subagents.filter((a) => !isSubagentActive(a.status)).length;
	const finishedCount = finishedBashCount + finishedSubagentCount;
	const finishedMcpCount = mcpTasks.filter(
		(task) => task.status === "completed" || task.status === "failed" || task.status === "cancelled",
	).length;
	const allFinishedCount = finishedCount + finishedMcpCount;

	const handleClearFinished = useCallback(() => {
		// Host clears both bash finished tasks and terminal subagents, then emits
		// Background-task + Subagent extension observations (or empty snapshots).
		for (const runtimeId of runtimeIds) {
			void window.astravia.session.clearFinishedBackgroundTasks(runtimeId);
			void window.astravia.session.clearFinishedMcpTasks(runtimeId);
		}
	}, [runtimeIds]);

	const handleStop = useCallback(
		(id: string, kind: "bash" | "subagent" | "mcp") => {
			if (kind === "mcp") {
				void window.astravia.session.cancelMcpTask(id);
				return;
			}
			const runtimeId = runtimeIdByItemId.get(`${kind}:${id}`);
			if (!runtimeId) return;
			if (kind === "bash") {
				void window.astravia.session.killBackgroundTask(runtimeId, id);
			} else {
				void window.astravia.session.interruptSubagent?.(runtimeId, id);
			}
		},
		[runtimeIdByItemId],
	);

	const items = useMemo(() => {
		const bashItems = bashTasks.map((task) => ({
			sortAt: task.startedAt,
			item: toBashItem(task, now, t),
		}));
		const subItems = subagents.map((agent) => ({
			sortAt: agent.startedAt,
			item: toSubagentItem(agent, now, t),
		}));
		const mcpItems = mcpTasks.map((task) => ({
			sortAt: Date.parse(task.createdAt),
			item: toMcpTaskItem(task, now, t),
		}));
		return [...bashItems, ...subItems, ...mcpItems].sort((a, b) => b.sortAt - a.sortAt).map((row) => row.item);
	}, [bashTasks, subagents, mcpTasks, now, t]);

	const beside = detail !== "stage";
	// Kept apart so that leaving standalone mode does not pop the dialog open for the row shown there.
	const [stageTarget, setStageTarget] = useState<SelectedWorkTarget | null>(null);
	const [besideTarget, setBesideTarget] = useState<SelectedWorkTarget | null>(null);
	const [bashOutputCache, setBashOutputCache] = useState<BashOutputCache | null>(null);

	// Pinned once chosen: a task that starts or finishes later must not replace the output being read.
	const selectedItem = beside
		? (findTarget(items, besideTarget) ?? items.find(isBackgroundWorkActive) ?? items[0] ?? null)
		: findTarget(items, stageTarget);

	useEffect(() => {
		if (!beside || findTarget(items, besideTarget)) return;
		const fallback = items.find(isBackgroundWorkActive) ?? items[0] ?? null;
		if (fallback) setBesideTarget(toTarget(fallback));
	}, [beside, besideTarget, items]);

	const selectedBashItem =
		selectedItem && selectedItem.kind !== "subagent" && selectedItem.kind !== "mcp" ? selectedItem : null;
	const selectedBashId = selectedBashItem?.id ?? null;
	const selectedBashRuntimeId = selectedBashId ? (runtimeIdByItemId.get(`bash:${selectedBashId}`) ?? null) : null;
	const selectedBashKey =
		selectedBashId && selectedBashRuntimeId ? `${selectedBashRuntimeId}:${selectedBashId}` : null;
	const selectedBashStatus = selectedBashItem?.status ?? null;
	const selectedBashTail = selectedBashItem?.tail ?? null;

	const requestSeqRef = useRef(0);
	const inFlightSeqRef = useRef<number | null>(null);
	const lastFetchKeyRef = useRef<string | null>(null);
	const lastFetchStatusRef = useRef<string | null>(null);

	const readsOutput = detail !== "beside-hidden";
	useEffect(() => {
		if (!readsOutput || !selectedBashKey || !selectedBashRuntimeId || !selectedBashId) {
			lastFetchKeyRef.current = null;
			lastFetchStatusRef.current = null;
			return;
		}
		const readOutput = window.astravia?.session?.readBackgroundTaskOutput;
		if (!readOutput) {
			setBashOutputCache({ key: selectedBashKey, text: "", loaded: true });
			return;
		}

		let cancelled = false;
		const runRead = (force: boolean): void => {
			if (!force && inFlightSeqRef.current !== null) return;
			const seq = ++requestSeqRef.current;
			inFlightSeqRef.current = seq;
			void readOutput(selectedBashRuntimeId, selectedBashId)
				.then((fullText) => {
					if (!cancelled && requestSeqRef.current === seq) {
						setBashOutputCache({ key: selectedBashKey, text: fullText, loaded: true });
					}
				})
				.catch(() => {
					if (!cancelled && requestSeqRef.current === seq) {
						setBashOutputCache((prev) =>
							prev?.key === selectedBashKey && prev.loaded
								? prev
								: { key: selectedBashKey, text: "", loaded: true },
						);
					}
				})
				.finally(() => {
					if (inFlightSeqRef.current === seq) {
						inFlightSeqRef.current = null;
					}
				});
		};

		const isInitialOrStatusChange =
			lastFetchKeyRef.current !== selectedBashKey || lastFetchStatusRef.current !== selectedBashStatus;
		lastFetchKeyRef.current = selectedBashKey;
		lastFetchStatusRef.current = selectedBashStatus;

		if (isInitialOrStatusChange) {
			runRead(true);
			return () => {
				cancelled = true;
			};
		}

		if (selectedBashStatus === "running" && selectedBashTail !== null) {
			const timer = window.setTimeout(() => runRead(false), LIVE_OUTPUT_REFRESH_THROTTLE_MS);
			return () => {
				cancelled = true;
				window.clearTimeout(timer);
			};
		}

		return () => {
			cancelled = true;
		};
	}, [readsOutput, selectedBashId, selectedBashKey, selectedBashRuntimeId, selectedBashStatus, selectedBashTail]);

	const handleSelectItem = useCallback(
		(item: BackgroundWorkViewItem) => {
			(beside ? setBesideTarget : setStageTarget)(toTarget(item));
		},
		[beside],
	);

	const handleCloseStage = useCallback(() => {
		setStageTarget(null);
	}, []);

	const selectedOutput = useMemo(() => {
		if (!selectedItem) return "";
		if (selectedItem.kind === "subagent") return selectedItem.finalText ?? "";
		if (selectedItem.kind === "mcp") return selectedItem.statusMessage ?? "";
		if (selectedBashKey && bashOutputCache?.key === selectedBashKey && bashOutputCache.loaded) {
			return bashOutputCache.text || selectedItem.tail;
		}
		return selectedItem.tail;
	}, [bashOutputCache, selectedBashKey, selectedItem]);

	const selectedOutputLoading =
		selectedBashItem !== null &&
		selectedBashKey !== null &&
		!(bashOutputCache?.key === selectedBashKey && bashOutputCache.loaded) &&
		selectedBashItem.tail.length === 0;

	const stageLabels = useMemo<BackgroundTaskStageViewLabels>(
		() => ({
			close: t("activityPanel.backgroundTasks.stage.close"),
			command: t("activityPanel.backgroundTasks.stage.command"),
			task: t("activityPanel.backgroundTasks.stage.task"),
			output: t("activityPanel.backgroundTasks.stage.output"),
			loadingOutput: t("activityPanel.backgroundTasks.stage.loadingOutput"),
			noOutput: t("activityPanel.backgroundTasks.stage.noOutput"),
			error: t("activityPanel.backgroundTasks.stage.error"),
			status: t("activityPanel.backgroundTasks.stage.status"),
			duration: t("activityPanel.backgroundTasks.stage.duration"),
			exitCode: t("activityPanel.backgroundTasks.stage.exitCode"),
			cwd: t("activityPanel.backgroundTasks.stage.cwd"),
			processGroup: t("activityPanel.backgroundTasks.stage.processGroup"),
			progress: t("activityPanel.backgroundTasks.stage.progress"),
			usage: t("activityPanel.backgroundTasks.stage.usage"),
			server: t("activityPanel.backgroundTasks.stage.server"),
			tool: t("activityPanel.backgroundTasks.stage.tool"),
			stop: t("activityPanel.backgroundTasks.stop"),
			copyOutput: t("activityPanel.backgroundTasks.stage.copyOutput"),
			copied: t("activityPanel.backgroundTasks.stage.copied"),
			jumpToBottom: t("activityPanel.backgroundTasks.stage.jumpToBottom"),
			lineUnit: t("textPreview.lineUnit"),
			characterUnit: t("textPreview.characterUnit"),
			bashDescription: t("activityPanel.backgroundTasks.stage.bashDescription"),
			detachedDescription: t("activityPanel.backgroundTasks.stage.detachedDescription"),
			mcpDescription: t("activityPanel.backgroundTasks.stage.mcpDescription"),
		}),
		[t],
	);

	return {
		items,
		emptyLabel: t("activityPanel.backgroundTasks.empty"),
		taskCountLabel: t("activityPanel.backgroundTasks.taskCount", { count: items.length }),
		clearFinishedLabel:
			allFinishedCount > 0 ? t("activityPanel.backgroundTasks.clearFinished", { count: allFinishedCount }) : null,
		onClearFinished: handleClearFinished,
		stopLabel: t("activityPanel.backgroundTasks.stop"),
		onStop: handleStop,
		selectedItem,
		selectedOutput,
		selectedOutputLoading,
		stageLabels,
		onSelectItem: handleSelectItem,
		onCloseStage: handleCloseStage,
	};
}

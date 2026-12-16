import type { WorkflowSwitcherItem } from "@astravia-org/theme-ui/activity";
import { subagentErrorPresentation, subagentObjective, subagentUsageLabel } from "@shared/lib/subagent-presentation";
import { workflowProgressLabel, workflowStatusMeta } from "@shared/lib/workflow-status";
import {
	type ChatConversationItem,
	getSubagentsForSession,
	isSubagentActive,
	isWorkflowTask,
	type SubagentTask,
	selectedWorkflowIdAtom,
	subagentsBySessionAtom,
	workflowDisplayName,
} from "@shared/store/atoms";
import { useAtom, useAtomValue } from "jotai";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { fullHistoryToChat } from "../../conversation/services/chat-service";
import { applyViewerHistoryDelta } from "../../conversation/services/viewer-history-delta";
import { useActivityRuntimeIds } from "../registry/context";
import { collectRuntimeScoped } from "../services/runtime-scope";

export interface WorkflowTabPanelModel {
	items: WorkflowSwitcherItem[];
	selected: SubagentTask | null;
	messages: ChatConversationItem[];
	emptyLabel: string;
	stopLabel: string;
	noTranscriptLabel: string;
	onSelect: (id: string) => void;
	onStop: (id: string) => void;
}

export function useWorkflowTabPanelModel(): WorkflowTabPanelModel {
	const { t } = useTranslation("chat");
	const runtimeIds = useActivityRuntimeIds();
	const subagentsMap = useAtomValue(subagentsBySessionAtom);
	const [selectedId, setSelectedId] = useAtom(selectedWorkflowIdAtom);
	const [messages, setMessages] = useState<ChatConversationItem[]>([]);

	// Workspaces that aggregate several runtimes (Team) need each workflow's owning
	// runtime to route the interrupt back to the member that spawned it.
	const scoped = useMemo(
		() =>
			collectRuntimeScoped(runtimeIds, (runtimeId) =>
				getSubagentsForSession(subagentsMap, runtimeId).filter(isWorkflowTask),
			),
		[subagentsMap, runtimeIds],
	);
	const workflows = useMemo(() => scoped.map((row) => row.item), [scoped]);
	const runtimeIdByWorkflowId = useMemo(() => new Map(scoped.map((row) => [row.item.id, row.runtimeId])), [scoped]);

	const selected = useMemo(() => {
		if (selectedId) {
			const match = workflows.find((w) => w.id === selectedId);
			if (match) return match;
		}
		return workflows.find((w) => isSubagentActive(w.status)) ?? workflows[0] ?? null;
	}, [workflows, selectedId]);

	const items = useMemo(
		() =>
			workflows.map((task) => {
				const meta = workflowStatusMeta(task.status, t);
				const error = subagentErrorPresentation(task.errorMessage, t);
				return {
					id: task.id,
					name: workflowDisplayName(task),
					progressLabel: workflowProgressLabel(task),
					statusLabel: meta.label,
					statusIcon: meta.icon,
					statusClassName: meta.className,
					objective: subagentObjective(task.task),
					usageLabel: subagentUsageLabel(task.usage, t),
					errorLabel: error?.label,
					errorDetail: error?.detail,
					selected: task.id === selected?.id,
					active: isSubagentActive(task.status),
				};
			}),
		[workflows, selected?.id, t],
	);

	// Read-only live transcript: reuse the no-lock session viewer channel on the
	// child's own jsonl (fs-watch pushes fresh snapshots while the child runs).
	const sessionFile = selected?.sessionFile;
	useEffect(() => {
		setMessages([]);
		if (!sessionFile) return;
		let cancelled = false;
		let unsubscribe: (() => void) | undefined;

		(async () => {
			try {
				const initial = await window.astravia.session.openViewer(sessionFile);
				if (cancelled) return;
				setMessages(fullHistoryToChat(initial.history));
				unsubscribe = await window.astravia.session.subscribeViewer(sessionFile, (delta) => {
					setMessages((prev) => applyViewerHistoryDelta(prev, delta));
				});
				if (cancelled) unsubscribe?.();
			} catch {
				// Child file may not exist yet (queued / just spawning); keep empty state.
			}
		})();

		return () => {
			cancelled = true;
			unsubscribe?.();
		};
	}, [sessionFile]);

	const onSelect = useCallback((id: string) => setSelectedId(id), [setSelectedId]);
	const onStop = useCallback(
		(id: string) => {
			const runtimeId = runtimeIdByWorkflowId.get(id);
			if (!runtimeId) return;
			void window.astravia.session.interruptSubagent?.(runtimeId, id);
		},
		[runtimeIdByWorkflowId],
	);

	return {
		items,
		selected,
		messages,
		emptyLabel: t("activityPanel.workflow.empty"),
		stopLabel: t("activityPanel.workflow.stop"),
		noTranscriptLabel: t("activityPanel.workflow.noTranscript"),
		onSelect,
		onStop,
	};
}

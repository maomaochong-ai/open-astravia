import type { ExecutionRecordDetailView } from "@astravia-org/theme-ui/scheduler";
import type { TaskExecutionRecord } from "@shared/store/atoms";
import { openSessionFnRef, scheduledRecordsVersionAtom } from "@shared/store/atoms";
import type { TFunction } from "i18next";
import { useAtomValue } from "jotai";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

export interface ExecutionHistoryRecordModel {
	readonly durationLabel: string | null;
	readonly error: string | undefined;
	readonly id: string;
	readonly hasDetails: boolean;
	readonly hasSession: boolean;
	readonly preview: string;
	readonly startedAtLabel: string;
	readonly status: TaskExecutionRecord["status"];
	readonly statusLabel: string;
	readonly record: TaskExecutionRecord;
}

export interface ExecutionHistoryModel {
	readonly isLoading: boolean;
	readonly records: readonly ExecutionHistoryRecordModel[];
	readonly selectedRecord: ExecutionRecordDetailView | null;
	readonly onOpenRecord: (record: TaskExecutionRecord) => void;
	readonly onCloseRecordDetail: () => void;
	readonly onRefresh: () => void;
}

export function useExecutionHistoryModel(taskId: string): ExecutionHistoryModel {
	const { t, i18n } = useTranslation("automation");
	const locale = i18n.language === "en" ? "en-US" : "zh-CN";
	const [records, setRecords] = useState<TaskExecutionRecord[]>([]);
	const [isLoading, setIsLoading] = useState(true);
	const [selectedRecordKey, setSelectedRecordKey] = useState<{ taskId: string; id: string } | null>(null);
	const recordsVersion = useAtomValue(scheduledRecordsVersionAtom);

	const loadRecords = useCallback(async (): Promise<void> => {
		setIsLoading(true);
		try {
			const loaded = await window.astravia.scheduler.getRecords(taskId);
			setRecords(loaded);
		} finally {
			setIsLoading(false);
		}
	}, [taskId]);

	useEffect(() => {
		void recordsVersion;
		void loadRecords();
	}, [loadRecords, recordsVersion]);

	useEffect(() => {
		return window.astravia.scheduler.onTaskEvent((event) => {
			if ((event.type === "task.started" || event.type === "record.updated") && event.taskId === taskId) {
				void loadRecords();
			}
		});
	}, [loadRecords, taskId]);

	const selectedRecord = useMemo<ExecutionRecordDetailView | null>(() => {
		if (!selectedRecordKey || selectedRecordKey.taskId !== taskId) return null;
		const record = records.find((item) => item.id === selectedRecordKey.id);
		if (!record) return null;
		const reasonLabel = record.reason ? t(`history.reason.${record.reason}`) : null;
		const missedSummary =
			(record.missedCount ?? 1) > 1 && record.missedUntil
				? t("history.missedMany", {
						times: record.missedCount,
						until: formatTime(record.missedUntil, locale),
						reason: reasonLabel ?? "",
					})
				: null;
		return {
			id: record.id,
			status: record.status,
			statusLabel: t(`history.status.${record.status}`),
			reasonLabel,
			startedAtLabel: formatTime(record.startedAt, locale),
			durationLabel: record.durationMs != null && record.durationMs > 0 ? formatDuration(record.durationMs) : null,
			missedSummary,
			error: record.error,
			notifyError: record.notifyError,
			precheckOutput: record.precheckOutput,
		};
	}, [locale, records, selectedRecordKey, t, taskId]);

	const mappedRecords = useMemo(
		() =>
			records.map((record) => {
				const hasSession = Boolean(record.sessionPath && record.cwd);
				return {
					durationLabel:
						record.durationMs != null && record.durationMs > 0 ? formatDuration(record.durationMs) : null,
					error: record.error,
					hasDetails: !hasSession,
					hasSession,
					id: record.id,
					preview: recordPreview(record, t, locale),
					record,
					startedAtLabel: formatTime(record.startedAt, locale),
					status: record.status,
					statusLabel: t(`history.status.${record.status}`),
				};
			}),
		[locale, records, t],
	);
	const onOpenRecord = useCallback(
		(record: TaskExecutionRecord): void => {
			if (record.sessionPath && record.cwd) {
				if (openSessionFnRef.current) {
					void openSessionFnRef.current(record.cwd, record.sessionPath);
				}
				return;
			}
			setSelectedRecordKey({ taskId, id: record.id });
		},
		[taskId],
	);
	const onCloseRecordDetail = useCallback((): void => setSelectedRecordKey(null), []);
	const onRefresh = useCallback((): void => {
		void loadRecords();
	}, [loadRecords]);

	return useMemo(
		() => ({
			isLoading,
			records: mappedRecords,
			selectedRecord,
			onOpenRecord,
			onCloseRecordDetail,
			onRefresh,
		}),
		[isLoading, mappedRecords, selectedRecord, onOpenRecord, onCloseRecordDetail, onRefresh],
	);
}

function formatTime(timestamp: number, locale: string): string {
	return new Date(timestamp).toLocaleString(locale, {
		month: "2-digit",
		day: "2-digit",
		hour: "2-digit",
		minute: "2-digit",
	});
}

function formatDuration(ms: number): string {
	if (ms < 1000) return `${ms}ms`;
	if (ms < 60000) return `${(ms / 1000).toFixed(1)}s`;
	return `${Math.floor(ms / 60000)}m${Math.round((ms % 60000) / 1000)}s`;
}

const PRECHECK_PREVIEW_CHARS = 400;

function precheckOutputSummary(output: string | undefined): string {
	const collapsed = output?.replace(/\s+/g, " ").trim() ?? "";
	if (collapsed.length <= PRECHECK_PREVIEW_CHARS) return collapsed;
	return `${collapsed.slice(0, PRECHECK_PREVIEW_CHARS)}…`;
}

/** 未执行的记录说明原因；执行过的优先展示错误，其次回复摘要，并附上前置检查输出与通知失败。 */
function recordPreview(record: TaskExecutionRecord, t: TFunction<"automation">, locale: string): string {
	if (record.status === "skipped" || record.status === "missed") {
		const reason = record.reason ? t(`history.reason.${record.reason}`) : "";
		if (record.reason === "precheck-failed") {
			const output = precheckOutputSummary(record.precheckOutput);
			return output ? `${reason} · ${output}` : reason;
		}
		if ((record.missedCount ?? 1) > 1 && record.missedUntil) {
			return t("history.missedMany", {
				times: record.missedCount,
				until: formatTime(record.missedUntil, locale),
				reason,
			});
		}
		return reason;
	}
	const output = precheckOutputSummary(record.precheckOutput);
	const body = [record.error || record.responsePreview, output].filter(Boolean).join(" · ");
	return record.notifyError
		? `${body}${body ? " · " : ""}${t("history.notifyFailed", { error: record.notifyError })}`
		: body;
}

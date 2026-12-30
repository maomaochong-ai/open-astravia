import {
	type ExecutionHistoryViewLabels,
	type ExecutionRecordDetailView,
	ExecutionRecordStageView,
	type ExecutionRecordStageViewLabels,
	ExecutionHistoryView as ThemeExecutionHistoryView,
} from "@astravia-org/theme-ui/scheduler";
import { useTranslation } from "react-i18next";
import type { ExecutionHistoryRecordModel } from "../hooks/useExecutionHistoryModel";

export type { ExecutionHistoryStatus } from "@astravia-org/theme-ui/scheduler";

export interface ExecutionHistoryViewProps {
	readonly embedded?: boolean;
	readonly isLoading: boolean;
	readonly records: readonly ExecutionHistoryRecordModel[];
	readonly selectedRecord?: ExecutionRecordDetailView | null;
	readonly onOpenRecord: (record: ExecutionHistoryRecordModel["record"]) => void;
	readonly onCloseRecordDetail?: () => void;
	readonly onRefresh: () => void;
}

export function ExecutionHistoryView({
	embedded = false,
	isLoading,
	records,
	selectedRecord = null,
	onOpenRecord,
	onCloseRecordDetail,
	onRefresh,
}: ExecutionHistoryViewProps): JSX.Element {
	const { t } = useTranslation("automation");
	const labels: ExecutionHistoryViewLabels = {
		empty: t("history.empty"),
		refresh: t("history.refresh"),
		title: t("history.title"),
	};
	const detailLabels: ExecutionRecordStageViewLabels = {
		close: t("history.detail.close"),
		title: t("history.detail.title"),
		status: t("history.detail.status"),
		reason: t("history.detail.reason"),
		startedAt: t("history.detail.startedAt"),
		duration: t("history.detail.duration"),
		noDuration: t("history.detail.noDuration"),
		missed: t("history.detail.missed"),
		error: t("history.detail.error"),
		notifyError: t("history.detail.notifyError"),
		precheckOutput: t("history.detail.precheckOutput"),
		noPrecheckOutput: t("history.detail.noPrecheckOutput"),
		copyOutput: t("history.detail.copyOutput"),
		copied: t("history.detail.copied"),
	};

	const byId = new Map(records.map((r) => [r.id, r] as const));

	return (
		<>
			<ThemeExecutionHistoryView
				embedded={embedded}
				isLoading={isLoading}
				labels={labels}
				records={records.map((r) => ({
					durationLabel: r.durationLabel,
					error: r.error,
					hasDetails: r.hasDetails,
					hasSession: r.hasSession,
					id: r.id,
					preview: r.preview,
					startedAtLabel: r.startedAtLabel,
					status: r.status,
					statusLabel: r.statusLabel,
				}))}
				onOpenRecord={(id) => {
					const rec = byId.get(id);
					if (rec) onOpenRecord(rec.record);
				}}
				onRefresh={onRefresh}
			/>
			<ExecutionRecordStageView
				record={selectedRecord}
				labels={detailLabels}
				onClose={onCloseRecordDetail ?? (() => {})}
			/>
		</>
	);
}

import { pathBasename } from "@shared/lib/utils";
import {
	archivedSessionPathsAtom,
	confirmDialogAtom,
	removeArchivedSessionsAtom,
	setSessionArchivedAtom,
} from "@shared/store/atoms";
import { useAtomValue, useSetAtom } from "jotai";
import { useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { recordSettingsUsage } from "./recordSettingsUsage";

export interface ArchivedSessionItem {
	name: string;
	path: string;
}

export interface ArchivedSessionsSettingsModel {
	actions: {
		/** 从归档中移除（保留磁盘上的会话文件）。 */
		delete: (path: string) => void;
		/** 取消归档，会话回到侧边栏。 */
		unarchive: (path: string) => void;
	};
	labels: {
		deleteSession: string;
		empty: string;
		sectionTitle: string;
		unarchive: string;
	};
	sessions: readonly ArchivedSessionItem[];
}

export function useArchivedSessionsSettingsModel(): ArchivedSessionsSettingsModel {
	const { t } = useTranslation("settings");
	const archives = useAtomValue(archivedSessionPathsAtom);
	const setArchived = useSetAtom(setSessionArchivedAtom);
	const removeArchives = useSetAtom(removeArchivedSessionsAtom);
	const setConfirm = useSetAtom(confirmDialogAtom);

	// 归档时捕捉的标题可能缺省（旧数据），此时退回会话文件名。
	const sessions = useMemo<readonly ArchivedSessionItem[]>(
		() =>
			[...archives.entries()]
				.map(([path, entry]) => ({ path, name: entry.title?.trim() || pathBasename(path) }))
				.sort((left, right) => left.name.localeCompare(right.name)),
		[archives],
	);

	const unarchive = useCallback(
		(path: string) => {
			setArchived({ path, archived: false });
			recordSettingsUsage({ tab: "archived", action: "restored", target: "session" });
		},
		[setArchived],
	);

	const deleteSession = useCallback(
		(path: string) => {
			const entry = sessions.find((item) => item.path === path);
			if (!entry) return;
			setConfirm({
				title: t("deleteArchivedSessionConfirm"),
				message: t("deleteArchivedSessionMessage", { name: entry.name }),
				confirmLabel: t("archiveDelete"),
				variant: "danger",
				onConfirm: () => {
					removeArchives([path]);
					recordSettingsUsage({ tab: "archived", action: "deleted", target: "session" });
				},
			});
		},
		[removeArchives, sessions, setConfirm, t],
	);

	const labels = useMemo(
		() => ({
			deleteSession: t("archiveDelete"),
			empty: t("noArchivedSessions"),
			sectionTitle: t("section_archived-sessions"),
			unarchive: t("unarchive"),
		}),
		[t],
	);

	return {
		actions: { delete: deleteSession, unarchive },
		labels,
		sessions,
	};
}

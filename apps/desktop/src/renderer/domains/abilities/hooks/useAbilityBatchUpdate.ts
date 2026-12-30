import { i18n } from "@shared/i18n";
import { ipcErrorMessage } from "@shared/lib/ipc-error";
import { showToast } from "@shared/store/toast-atoms";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { type AbilityUpdateNotice, describeAbilityUpdate, listAbilityUpdates } from "../lib/ability-updates";
import type { AbilityItem, PluginAbility } from "../types";
import type { AbilityActions } from "./useAbilityActions";

export type AbilityUpdateStatus = "pending" | "updating" | "updated" | "manual" | "failed";

export interface AbilityUpdateRow {
	readonly item: AbilityItem;
	readonly notice: AbilityUpdateNotice;
	readonly status: AbilityUpdateStatus;
	readonly error?: string;
	/** 新版本已生效，新增的权限或指令还没授予，等用户确认。 */
	readonly pluginSetup?: PluginAbility;
}

export interface AbilityBatchUpdateModel {
	/** 现在能更新的扩展数。 */
	readonly availableCount: number;
	/** 浮层是否打开；更新中也可以关掉，更新照常进行。 */
	readonly open: boolean;
	readonly phase: "confirm" | "running" | "done";
	readonly rows: readonly AbilityUpdateRow[];
	readonly finishedCount: number;
	readonly show: () => void;
	readonly close: () => void;
	readonly start: () => void;
	/** 打开需要用户自己完成的那一步：确认新增权限，或重新填写配置。 */
	readonly resolveManually: (row: AbilityUpdateRow) => void;
}

type Actions = Pick<AbilityActions, "install" | "updateInBatch" | "openPluginSetup">;

function createRows(items: readonly AbilityItem[]): AbilityUpdateRow[] {
	return listAbilityUpdates(items).map((item) => ({ item, notice: describeAbilityUpdate(item), status: "pending" }));
}

export function useAbilityBatchUpdate(
	allItems: readonly AbilityItem[],
	actions: Actions,
): AbilityBatchUpdateModel & { readonly markSetupApplied: (id: string) => void } {
	const [open, setOpen] = useState(false);
	const [phase, setPhase] = useState<AbilityBatchUpdateModel["phase"]>("confirm");
	const [startedRows, setStartedRows] = useState<readonly AbilityUpdateRow[]>([]);
	const availableCount = useMemo(() => listAbilityUpdates(allItems).length, [allItems]);
	const openRef = useRef(open);
	openRef.current = open;
	const mountedRef = useRef(true);
	useEffect(() => {
		mountedRef.current = true;
		return () => {
			mountedRef.current = false;
		};
	}, []);

	const rows = useMemo<readonly AbilityUpdateRow[]>(() => {
		if (phase === "confirm") return open ? createRows(allItems) : [];
		const outdated = new Set(listAbilityUpdates(allItems).map((item) => item.id));
		// 重新填写配置的那几项走各自的弹窗，装好后目录里就不再是「可更新」。
		return startedRows.map((row) =>
			phase === "done" && row.status === "manual" && !row.pluginSetup && !outdated.has(row.item.id)
				? { ...row, status: "updated" }
				: row,
		);
	}, [allItems, open, phase, startedRows]);

	const patch = useCallback((id: string, next: Partial<AbilityUpdateRow>) => {
		setStartedRows((current) => current.map((row) => (row.item.id === id ? { ...row, ...next } : row)));
	}, []);

	const show = useCallback(() => {
		setPhase((current) => (current === "done" ? "confirm" : current));
		setOpen(true);
	}, []);

	const start = useCallback(() => {
		const queue = createRows(allItems);
		if (phase === "running" || queue.length === 0) return;
		setStartedRows(queue);
		setPhase("running");
		void (async () => {
			const totals = { updated: 0, manual: 0, failed: 0 };
			// 逐个更新：几项同时写同一份配置文件会互相覆盖。
			for (const { item, notice } of queue) {
				if (notice.needsSetup) {
					totals.manual += 1;
					patch(item.id, { status: "manual" });
					continue;
				}
				patch(item.id, { status: "updating" });
				try {
					const outcome = await actions.updateInBatch(item);
					totals[outcome.status] += 1;
					patch(item.id, outcome);
				} catch (error) {
					totals.failed += 1;
					patch(item.id, { status: "failed", error: ipcErrorMessage(error) });
				}
			}
			setPhase("done");
			if (openRef.current && mountedRef.current) return;
			showToast({
				variant: totals.failed > 0 ? "error" : totals.manual > 0 ? "warning" : "success",
				message: i18n.t("abilities:updateAll.summary", totals),
				...(mountedRef.current
					? { action: { label: i18n.t("abilities:updateAll.viewResult"), onClick: () => setOpen(true) } }
					: {}),
			});
		})();
	}, [actions.updateInBatch, allItems, patch, phase]);

	const resolveManually = useCallback(
		(row: AbilityUpdateRow) => {
			if (row.pluginSetup) actions.openPluginSetup(row.pluginSetup);
			else actions.install(row.item);
		},
		[actions.install, actions.openPluginSetup],
	);

	return {
		availableCount,
		open,
		phase,
		rows,
		finishedCount: rows.filter((row) => row.status !== "pending" && row.status !== "updating").length,
		show,
		close: useCallback(() => setOpen(false), []),
		start,
		resolveManually,
		markSetupApplied: useCallback((id: string) => patch(id, { status: "updated", pluginSetup: undefined }), [patch]),
	};
}

import type { StorageCleanListItemView } from "@astravia-org/theme-ui/action-approval";
import { formatFileSize } from "@astravia-org/theme-ui/knowledge";
import type { StorageScan } from "@preload/api";
import type { TFunction } from "i18next";
import { useEffect, useState } from "react";
import type { ActiveActionApproval } from "../../useActionApproval";

interface CleanItem {
	id: string;
	reason: string;
}

function parseItems(input: unknown): CleanItem[] | null {
	if (typeof input !== "object" || input === null) return null;
	const { operation, items } = input as { operation?: unknown; items?: unknown };
	if (operation !== "clean" || !Array.isArray(items)) return null;
	const valid = items.every((item) => typeof item?.id === "string" && typeof item?.reason === "string");
	return valid ? (items as CleanItem[]) : null;
}

/** 大小、路径和恢复方式只取自宿主扫描；Agent 只能提供条目 id 和理由。 */
export function useStorageCleanApprovalModel(approval: ActiveActionApproval, t: TFunction<"common">) {
	const [scan, setScan] = useState<StorageScan | null | undefined>(undefined);
	const [choices, setChoices] = useState<Record<string, boolean>>({});

	useEffect(() => {
		let cancelled = false;
		void window.astravia.storage
			.getLastScan()
			.catch(() => null)
			.then((value) => {
				if (!cancelled) setScan(value);
			});
		return () => {
			cancelled = true;
		};
	}, []);

	const requested = parseItems(approval.request.input);
	const rows = [...new Map(requested?.map((item) => [item.id, item])).values()].flatMap((item) => {
		const candidate = scan?.candidates.find((entry) => entry.id === item.id);
		if (!candidate) return [];
		const disabled = candidate.blocked !== undefined;
		// 不保证能还原的条目由用户主动勾选。
		const checked = !disabled && (choices[item.id] ?? candidate.disposal === "delete");
		return [{ item, candidate, disabled, checked }];
	});
	const selected = rows.filter((row) => row.checked);
	const sizeOf = (disposal: "delete" | "trash") =>
		formatFileSize(
			selected.reduce((sum, row) => sum + (row.candidate.disposal === disposal ? row.candidate.bytes : 0), 0),
		);

	return {
		loading: scan === undefined,
		readable: requested !== null && rows.length > 0,
		canApprove: selected.length > 0,
		summary: t("manageApproval.storage.ops.clean.selected", {
			count: selected.length,
			deleted: sizeOf("delete"),
			trashed: sizeOf("trash"),
		}),
		items: rows.map(
			({ item, candidate, disabled, checked }): StorageCleanListItemView => ({
				id: item.id,
				title: t(`manageApproval.storage.kinds.${candidate.kind}`),
				path: candidate.path,
				size: formatFileSize(candidate.bytes),
				reason: item.reason,
				restore: disabled
					? t("manageApproval.storage.restore.blocked")
					: candidate.disposal === "trash"
						? t("manageApproval.storage.restore.trash")
						: candidate.restoreCommand
							? t("manageApproval.storage.restore.command", { command: candidate.restoreCommand })
							: t("manageApproval.storage.restore.auto"),
				checked,
				disabled,
			}),
		),
		onToggle: (id: string, checked: boolean) => setChoices((current) => ({ ...current, [id]: checked })),
		onApprove: () =>
			approval.approve({
				operation: "clean",
				items: selected.map(({ item }) => ({ id: item.id, reason: item.reason })),
			}),
	};
}

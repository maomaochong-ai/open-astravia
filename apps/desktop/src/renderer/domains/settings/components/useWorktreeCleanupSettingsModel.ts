import type { StorageAutoCleanupView } from "@astravia-org/theme-ui/settings";
import { showToast } from "@shared/store/toast-atoms";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import {
	normalizeWorktreeCleanup,
	WORKTREE_CLEANUP_IDLE_DAYS_CHOICES,
	WORKTREE_CLEANUP_MAX_KEPT_CHOICES,
	WORKTREE_CLEANUP_OFF,
	type WorktreeCleanupSettings,
} from "@/shared/worktrees-ipc";
import { SETTINGS_SECTION } from "../registry";

/** 下拉里「不限 / 不清理」的取值。 */
const OFF = "off";

const choiceValue = (value: number | null): string => (value === null ? OFF : String(value));
const parseChoice = (value: string): number | null => (value === OFF ? null : Number.parseInt(value, 10) || null);

/** 下拉选项；配置里是列表之外的数（手改过配置）时也列出来，免得显示成空白。 */
function choices(
	values: readonly number[],
	current: number | null,
	offLabel: string,
	label: (count: number) => string,
): { value: string; label: string }[] {
	const all = current !== null && !values.includes(current) ? [...values, current].sort((a, b) => a - b) : values;
	return [{ value: OFF, label: offLabel }, ...all.map((count) => ({ value: String(count), label: label(count) }))];
}

/**
 * 设置 → 存储里的「自动清理 worktree」（#165）：每个仓库最多保留几个、闲置多久后清理。缺省都不清理；
 * 改动立即写进桌面配置，主进程下一次定时检查时按新规则执行。
 */
export function useWorktreeCleanupSettingsModel(): StorageAutoCleanupView {
	const { t } = useTranslation("settings");
	const [settings, setSettings] = useState<WorktreeCleanupSettings>(WORKTREE_CLEANUP_OFF);

	useEffect(() => {
		let cancelled = false;
		void window.astravia.config
			.get()
			.then((config) => {
				if (!cancelled) setSettings(normalizeWorktreeCleanup(config.worktreeCleanup));
			})
			.catch(() => undefined);
		return () => {
			cancelled = true;
		};
	}, []);

	const update = (patch: Partial<WorktreeCleanupSettings>): void => {
		const previous = settings;
		const next = { ...settings, ...patch };
		setSettings(next);
		void window.astravia.config.set({ worktreeCleanup: next }).catch((error: unknown) => {
			setSettings(previous);
			showToast({
				variant: "error",
				title: t("storage.worktreeCleanup.saveFailed"),
				message: error instanceof Error ? error.message : String(error),
			});
		});
	};

	return {
		section: SETTINGS_SECTION["storage-worktree-cleanup"],
		title: t("section_storage-worktree-cleanup"),
		description: t("storage.worktreeCleanup.description"),
		settings: [
			{
				id: "maxKept",
				title: t("storage.worktreeCleanup.maxKept"),
				description: t("storage.worktreeCleanup.maxKeptDescription"),
				value: choiceValue(settings.maxKept),
				options: choices(
					WORKTREE_CLEANUP_MAX_KEPT_CHOICES,
					settings.maxKept,
					t("storage.worktreeCleanup.unlimited"),
					(count) => t("storage.worktreeCleanup.count", { count }),
				),
				onChange: (value) => update({ maxKept: parseChoice(value) }),
			},
			{
				id: "idleDays",
				title: t("storage.worktreeCleanup.idleDays"),
				description: t("storage.worktreeCleanup.idleDaysDescription"),
				value: choiceValue(settings.idleDays),
				options: choices(
					WORKTREE_CLEANUP_IDLE_DAYS_CHOICES,
					settings.idleDays,
					t("storage.worktreeCleanup.never"),
					(count) => t("storage.worktreeCleanup.days", { count }),
				),
				onChange: (value) => update({ idleDays: parseChoice(value) }),
			},
		],
	};
}

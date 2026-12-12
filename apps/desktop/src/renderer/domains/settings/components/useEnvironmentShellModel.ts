import type { EnvironmentShellCandidateView, EnvironmentShellLabels } from "@astravia-org/theme-ui/settings";
import type { ShellCandidate } from "@preload/api-types/system";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

export interface EnvironmentShellModel {
	readonly labels: EnvironmentShellLabels;
	readonly candidates: readonly EnvironmentShellCandidateView[];
	readonly current: EnvironmentShellCandidateView | null;
	readonly loading: boolean;
	readonly saving: boolean;
	readonly error: string | null;
	readonly pickerOpen: boolean;
	readonly actions: {
		readonly openPicker: () => void;
		readonly closePicker: () => void;
		readonly refresh: () => void;
		readonly choose: (path: string | null) => Promise<void>;
	};
}

/**
 * 命令 Shell 的设置模型。
 *
 * 「当前值」不是从候选列表里挑的：用户可能填了一个不在 PATH 上的绝对路径，那时它仍要
 * 显示为当前值。所以当前值单独读，候选只负责「让你换成别的」。
 */
export function useEnvironmentShellModel(): EnvironmentShellModel {
	const { t } = useTranslation("settings");
	const [candidates, setCandidates] = useState<ShellCandidate[]>([]);
	const [shellPath, setShellPath] = useState<string | null>(null);
	const [loading, setLoading] = useState(true);
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [pickerOpen, setPickerOpen] = useState(false);

	const load = useCallback(async () => {
		setLoading(true);
		setError(null);
		try {
			const [nextCandidates, nextPath] = await Promise.all([
				window.astravia.runtimes.listShellCandidates(),
				window.astravia.runtimes.getShellPath(),
			]);
			setCandidates(nextCandidates);
			setShellPath(nextPath);
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : String(cause));
		} finally {
			setLoading(false);
		}
	}, []);

	useEffect(() => {
		void load();
	}, [load]);

	const choose = useCallback(async (path: string | null) => {
		setSaving(true);
		setError(null);
		try {
			await window.astravia.runtimes.setShellPath(path);
			setShellPath(path);
			setPickerOpen(false);
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : String(cause));
		} finally {
			setSaving(false);
		}
	}, []);

	const current = useMemo<EnvironmentShellCandidateView | null>(() => {
		if (!shellPath) return null;
		const known = candidates.find((candidate) => candidate.path.toLowerCase() === shellPath.toLowerCase());
		// 自定义路径没被探测到（例如没进 PATH）：仍然如实显示它，只是没有版本。
		return known ?? { path: shellPath, name: shellPath, kind: "unknown" };
	}, [candidates, shellPath]);

	const labels = useMemo<EnvironmentShellLabels>(
		() => ({
			title: t("shellTitle"),
			description: t("shellDescription"),
			auto: t("shellAuto"),
			autoHint: t("shellAutoHint"),
			change: t("shellChange"),
			chooseTitle: t("shellChooseTitle"),
			chooseDescription: t("shellChooseDescription"),
			cancel: t("cancel"),
			empty: t("shellEmpty"),
			customPath: t("shellCustomPath"),
			customPathPlaceholder: t("shellCustomPathPlaceholder"),
			customPathHint: t("shellCustomPathHint"),
			save: t("shellSave"),
			posixHint: t("shellPosixHint"),
			refresh: t("shellRefresh"),
		}),
		[t],
	);

	return {
		labels,
		candidates,
		current,
		loading,
		saving,
		error,
		pickerOpen,
		actions: {
			openPicker: () => setPickerOpen(true),
			closePicker: () => setPickerOpen(false),
			refresh: () => void load(),
			choose,
		},
	};
}

import type { EnvironmentShellCandidateView, EnvironmentShellLabels } from "@astravia-org/theme-ui/settings";
import type { ShellCandidate } from "@preload/api-types/system";
import { isMac, isWindows } from "@shared/lib/platform";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

export interface EnvironmentShellModel {
	readonly labels: EnvironmentShellLabels;
	readonly candidates: readonly EnvironmentShellCandidateView[];
	readonly current: EnvironmentShellCandidateView | null;
	readonly loading: boolean;
	readonly saving: boolean;
	readonly error: string | null;
	readonly actions: {
		readonly refresh: () => void;
		readonly choose: (path: string | null) => Promise<void>;
	};
}

const PLATFORM = isMac ? "mac" : isWindows ? "windows" : "linux";

/**
 * 选了这个壳之后要知道的一句话，没有就不显示。
 *
 * Windows 上值得说的是「换成了 bash 语法」；macOS 与 Linux 上本来就是 POSIX，
 * 值得说的是语法归哪家、会读哪份配置。
 */
function shellHintKey(shell: EnvironmentShellCandidateView) {
	if (PLATFORM === "windows") return shell.kind === "posix" ? "shellHint.windowsPosix" : null;
	const name = shell.path.split("/").at(-1);
	return name === "zsh" ? "shellHint.zsh" : name === "bash" ? "shellHint.bash" : null;
}

/**
 * 把补探测回来的版本并进已渲染的候选表。
 *
 * 只按路径对应、保持原有顺序：候选顺序是「推荐顺序」，补版本不能让它重排。
 * 探测失败的候选在 `probed` 里可能仍是同一个对象（没有版本），合并结果与原来一致。
 */
function mergeProbed(previous: readonly ShellCandidate[], probed: readonly ShellCandidate[]): ShellCandidate[] {
	const byPath = new Map(probed.map((candidate) => [candidate.path.toLowerCase(), candidate]));
	return previous.map((candidate) => byPath.get(candidate.path.toLowerCase()) ?? candidate);
}

/**
 * 命令 Shell 的设置模型。
 *
 * 「当前值」不是从候选列表里挑的：用户可能填了一个不在 PATH 上的绝对路径，那时它仍要
 * 显示为当前值。所以当前值单独读，候选只负责「让你换成别的」。
 */
export function useEnvironmentShellModel(): EnvironmentShellModel {
	const { t } = useTranslation("settings");
	const [detected, setDetected] = useState<ShellCandidate[]>([]);
	const [shellPath, setShellPath] = useState<string | null>(null);
	const [loading, setLoading] = useState(true);
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState<string | null>(null);

	const load = useCallback(async () => {
		setLoading(true);
		setError(null);
		try {
			const [nextCandidates, nextPath] = await Promise.all([
				window.astravia.runtimes.listShellCandidates(),
				window.astravia.runtimes.getShellPath(),
			]);
			setDetected(nextCandidates);
			setShellPath(nextPath);
			// 候选此刻已经能选了（名字与路径都齐），先把这一屏交出去，别让版本号压住它。
			setLoading(false);
			if (nextCandidates.length === 0) return;
			try {
				const probed = await window.astravia.runtimes.probeShellVersions(nextCandidates.map((entry) => entry.path));
				setDetected((prev) => mergeProbed(prev, probed));
			} catch {
				// 补版本失败不影响选择：下拉里的名字与路径已经够用。
			}
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : String(cause));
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
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : String(cause));
		} finally {
			setSaving(false);
		}
	}, []);

	const withHint = useCallback(
		(shell: EnvironmentShellCandidateView): EnvironmentShellCandidateView => {
			const key = shellHintKey(shell);
			return key ? { ...shell, hint: t(key) } : shell;
		},
		[t],
	);
	const candidates = useMemo(() => detected.map(withHint), [detected, withHint]);

	const current = useMemo<EnvironmentShellCandidateView | null>(() => {
		if (!shellPath) return null;
		const known = candidates.find((candidate) => candidate.path.toLowerCase() === shellPath.toLowerCase());
		// 自定义路径没被探测到（例如没进 PATH）：仍然如实显示它，只是没有版本。
		return known ?? withHint({ path: shellPath, name: shellPath, kind: "unknown" });
	}, [candidates, shellPath, withHint]);

	const labels = useMemo<EnvironmentShellLabels>(
		() => ({
			title: t("shellTitle"),
			description: t("shellDescription"),
			auto: t("shellAuto"),
			autoHint: t(`shellPlatform.${PLATFORM}.autoHint`),
			change: t("shellChange"),
			chooseTitle: t("shellChooseTitle"),
			chooseDescription: t(`shellPlatform.${PLATFORM}.chooseDescription`),
			close: t("close"),
			empty: t("shellEmpty"),
			customPath: t("shellCustomPath"),
			customPathPlaceholder: t(`shellPlatform.${PLATFORM}.customPathPlaceholder`),
			customPathHint: t("shellCustomPathHint"),
			save: t("shellSave"),
			refresh: t("shellRefresh"),
			// 下拉里的哨兵值：真实路径不可能长成这样，所以不会与候选冲突。
			autoValue: "__auto__",
			customValue: "__custom__",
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
		actions: {
			refresh: () => void load(),
			choose,
		},
	};
}

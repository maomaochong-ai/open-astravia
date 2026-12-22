import { useAtom } from "jotai";
import { useCallback, useEffect, useState } from "react";
import { useWorktreeLaunchUi } from "./useWorktreeLaunchUi";
import { newSessionWorktreePresetAtom } from "./worktree-choice-atom";
import {
	PROJECT_DIRECTORY,
	prepareWorktreeForSend,
	type WorktreeChoice,
	type WorktreeLaunchProgress,
} from "./worktree-launch";
import { readProjectWorktreePreference } from "./worktree-preference";

export interface NewSessionWorktreeModel {
	/** 可以选 worktree 的项目目录；null 时不显示分支控件。 */
	readonly projectCwd: string | null;
	readonly choice: WorktreeChoice;
	readonly onChange: (choice: WorktreeChoice) => void;
	/** 正在建 worktree 或跑初始化时，发送按钮上的说明。 */
	readonly progressLabel: string | null;
	/** 准备 worktree：undefined 照旧在项目目录，string 是 worktree，null 表示放弃发送。 */
	readonly prepare: (cwd: string, onProgress?: (label: string | null) => void) => Promise<string | null | undefined>;
}

/** 首次进入项目默认关闭工作树开关；之后沿用该项目上次的开关选择。 */
function defaultChoiceFor(projectCwd: string | null): WorktreeChoice {
	return projectCwd && readProjectWorktreePreference(projectCwd)
		? { kind: "new", branch: null, startPoint: "HEAD" }
		: PROJECT_DIRECTORY;
}

/** 新会话页的 worktree 选择与发送前准备（ADR-0172）。 */
export function useNewSessionWorktree(projectCwd: string | null): NewSessionWorktreeModel {
	// 项目详情页「在这里开新会话」或应用冲突「交给 Agent 合并」先写入的一次性预设，优先于持久化开关。
	const [preset, setPreset] = useAtom(newSessionWorktreePresetAtom);
	const [picked, setPicked] = useState<{ projectCwd: string | null; choice: WorktreeChoice }>(() => ({
		projectCwd,
		choice: preset !== null && preset.projectCwd === projectCwd ? preset.choice : defaultChoiceFor(projectCwd),
	}));
	const choice = picked.projectCwd === projectCwd ? picked.choice : defaultChoiceFor(projectCwd);
	const setChoice = useCallback((next: WorktreeChoice) => setPicked({ projectCwd, choice: next }), [projectCwd]);

	useEffect(() => {
		if (preset !== null && preset.projectCwd === projectCwd) {
			setPicked(preset);
			setPreset(null);
			return;
		}
		setPicked((current) =>
			current.projectCwd === projectCwd ? current : { projectCwd, choice: defaultChoiceFor(projectCwd) },
		);
	}, [preset, projectCwd, setPreset]);
	const { ui, progressLabel, formatProgress } = useWorktreeLaunchUi();

	const prepare = useCallback(
		async (cwd: string, onProgress?: (label: string | null) => void): Promise<string | null | undefined> => {
			if (projectCwd === null || cwd !== projectCwd) return undefined;
			const launchUi = onProgress
				? { ...ui, progress: (step: WorktreeLaunchProgress | null) => onProgress(formatProgress(step)) }
				: ui;
			const result = await prepareWorktreeForSend(window.astravia.worktrees, cwd, choice, launchUi);
			if (!result) return result;
			// worktree 已经建好：再次发送时直接用它，而不是再建一个。
			if (choice.kind === "new" || choice.kind === "pr")
				setChoice({ kind: "existing", path: result.path, branch: result.branch });
			return result.path;
		},
		[choice, formatProgress, projectCwd, setChoice, ui],
	);

	return { projectCwd, choice, onChange: setChoice, progressLabel, prepare };
}

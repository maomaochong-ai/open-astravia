import { atom } from "jotai";
import type { WorktreeChoice } from "./worktree-launch";

/**
 * 交给新会话页的一次性 worktree 选择：项目详情页的「在这里开新会话」先放进来再跳转，
 * 新会话页打开这个项目时取走。
 */
export const newSessionWorktreePresetAtom = atom<{
	readonly projectCwd: string;
	readonly choice: WorktreeChoice;
} | null>(null);

import type { DesktopWorktreesApi } from "@preload/api-types/worktrees";

/** 新会话在哪个目录里运行（ADR-0172）。 */
export type WorktreeChoice =
	| { readonly kind: "project" }
	| { readonly kind: "existing"; readonly path: string; readonly branch: string | null }
	/** `branch` 为 null：先建在占位分支上，第一条消息到了由 AI 起名。 */
	| { readonly kind: "new"; readonly branch: string | null; readonly startPoint: string }
	/** `branch` 是检出后的本地分支名，只用来显示；只填了编号时为 null。 */
	| { readonly kind: "pr"; readonly number: number; readonly title: string | null; readonly branch: string | null };

export const PROJECT_DIRECTORY: WorktreeChoice = { kind: "project" };

/** 发送流程里要用户拍板或要显示进度的几个时刻；由新会话页接到确认框与发送按钮上。 */
export interface WorktreeLaunchUi {
	/** 按钮旁显示的进度；null 表示准备结束。 */
	readonly progress: (label: WorktreeLaunchProgress | null) => void;
	/** 仓库要求在新 worktree 里运行这些命令，而这一版还没被允许过。true 表示运行。 */
	readonly approveSetup: (commands: readonly string[]) => Promise<boolean>;
	/** 一条初始化命令失败。true 表示仍然开始会话，false 表示放弃并删掉刚建的 worktree。 */
	readonly continueAfterFailure: (failure: { command: string; exitCode: number; output: string }) => Promise<boolean>;
	readonly reportError: (error: unknown) => void;
}

export type WorktreeLaunchProgress =
	| { readonly step: "create" }
	| { readonly step: "setup"; readonly index: number; readonly total: number; readonly command: string };

/**
 * 发送前把选择落成一个可运行的目录：
 * - 项目目录：undefined，照旧在项目里运行；
 * - 已有 worktree：直接用；
 * - 新建或从 PR 检出：建 worktree、拷文件、按允许跑初始化命令；PR 之前检出过的直接沿用。
 * 返回 null 表示放弃这次发送（创建失败或用户取消），输入内容留在原地。
 */
export async function prepareWorktreeForSend(
	api: DesktopWorktreesApi,
	projectCwd: string,
	choice: WorktreeChoice,
	ui: WorktreeLaunchUi,
): Promise<PreparedWorktree | null | undefined> {
	if (choice.kind === "project") return undefined;
	if (choice.kind === "existing") return { path: choice.path, branch: choice.branch };
	ui.progress({ step: "create" });
	let worktreePath: string | undefined;
	try {
		const created =
			choice.kind === "pr"
				? await api.createFromPullRequest(projectCwd, choice.number)
				: await api.create({
						projectCwd,
						...(choice.branch ? { branch: choice.branch } : {}),
						startPoint: choice.startPoint,
					});
		if ("reused" in created && created.reused) return { path: created.worktreePath, branch: created.branch };
		worktreePath = created.worktreePath;
		const ready = await setUp(api, worktreePath, ui);
		if (ready) return { path: worktreePath, branch: created.branch };
		await api.remove(worktreePath, { force: true }).catch(() => undefined);
		return null;
	} catch (error) {
		if (worktreePath) await api.remove(worktreePath, { force: true }).catch(() => undefined);
		ui.reportError(error);
		return null;
	} finally {
		ui.progress(null);
	}
}

/** 准备好的 worktree：会话在这里运行。 */
export interface PreparedWorktree {
	readonly path: string;
	readonly branch: string | null;
}

async function setUp(api: DesktopWorktreesApi, worktreePath: string, ui: WorktreeLaunchUi): Promise<boolean> {
	const plan = await api.readSetup(worktreePath);
	if (!plan) return true;
	if (plan.copy.length > 0) await api.copySetupFiles(worktreePath);
	if (plan.setup.length === 0) return true;
	if (!plan.approved) {
		if (!(await ui.approveSetup(plan.setup))) return true;
		await api.approveSetup(worktreePath, plan.hash);
	}
	for (const [index, command] of plan.setup.entries()) {
		ui.progress({ step: "setup", index, total: plan.setup.length, command });
		const result = await api.runSetupCommand(worktreePath, index);
		if (result.exitCode !== 0)
			return await ui.continueAfterFailure({ command, exitCode: result.exitCode, output: result.output });
	}
	return true;
}

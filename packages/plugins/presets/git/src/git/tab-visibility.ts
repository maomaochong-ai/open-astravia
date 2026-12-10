import type { PluginCommandApi, PluginFsApi } from "@astravia-org/plugin-sdk";
import { getFsApi, getGitCommand, peekGitTabProbe, probeKey, publishGitTabProbe } from "./runtime";

/** 活动面板标签卡 id（与 registerActivityTab 的 contribution id 一致）。 */
export const CHANGES_TAB_ID = "changes";

/**
 * cwd 是否落在一个 git 工作区里。`git rev-parse --is-inside-work-tree` 在非仓库
 * 目录退出码非 0（stderr 是 "not a git repository"），仓库内输出 "true"；bare 仓库
 * 输出 "false"，此时没有可看的工作区变更，同样当作不在仓库。
 */
export async function isInsideGitWorkTree(command: PluginCommandApi, cwd: string): Promise<boolean> {
	try {
		const { stdout, exitCode } = await command.run("git", ["rev-parse", "--is-inside-work-tree"], {
			cwd,
			timeoutMs: 5_000,
		});
		return exitCode === 0 && stdout.trim() === "true";
	} catch {
		// 命令被禁用 / 超时 / 没装 git：一律当作不在仓库，标签卡不上栏。
		return false;
	}
}

/**
 * cwd 所在机器能不能跑 git（远程项目在远端执行）。没装时宿主的命令执行会直接失败；
 * macOS 缺命令行工具时宿主也按没装处理，不去碰会弹系统安装框的 /usr/bin/git。
 */
export async function isGitAvailable(command: PluginCommandApi, cwd?: string): Promise<boolean> {
	try {
		const { stdout, exitCode } = await command.run("git", ["--version"], { cwd, timeoutMs: 5_000 });
		return exitCode === 0 && stdout.startsWith("git version");
	} catch {
		return false;
	}
}

/** 标签卡的探测结论：no-git 表示目录看起来是仓库，但本机没有 git 可用。 */
export type GitTabProbe = "repo" | "not-repo" | "no-git";

/**
 * 目录里的 `.git` 状态。不存在（ENOENT）与读不到（通道不可用、权限、远端断链）必须分开：
 * 前者是「这里不是仓库」的证据，后者什么也证明不了，不能拿来下结论。
 */
async function gitDirState(fs: PluginFsApi, cwd: string): Promise<"present" | "absent" | "unknown"> {
	try {
		// 宿主的 fs 对不存在的路径返回 null（不是抛错）；抛错才是「读不到」。
		return (await fs.stat(`${cwd.replace(/[\\/]+$/, "")}/.git`)) ? "present" : "absent";
	} catch (error) {
		const code = (error as { code?: string } | null)?.code;
		return code === "ENOENT" ? "absent" : "unknown";
	}
}

/** 命令起不来（git 没装 / 不在 PATH）与「当时用不了」可区分：前者报 ENOENT 类错误。 */
function isMissingBinary(error: unknown): boolean {
	const text = error instanceof Error ? error.message : String(error);
	return /ENOENT|not found|failed to start|cannot find/i.test(text);
}

/**
 * 决定标签卡要不要上栏。没装 git 时 rev-parse 必然失败，只凭它会把标签卡藏起来，
 * 用户就看不到安装引导；此时按目录里有没有 `.git` 判断它是不是仓库。
 *
 * 「探测不了」与「不是仓库」要分开：命令通道或 fs 临时不可用时抛错，交给调用方重试，
 * 不要把结论写成 `not-repo` 就永久缓存下去。
 */
export async function probeGitTab(command: PluginCommandApi, fs: PluginFsApi, cwd: string): Promise<GitTabProbe> {
	if (await isInsideGitWorkTree(command, cwd)) return "repo";

	// 抛错分两种：进程起不来（不存在 / ENOENT）= 没装 git；其余（通道被拒、超时、远端断链）
	// 当时无法判断，交给调用方重试。
	let gitRunnable: boolean;
	try {
		const { stdout, exitCode } = await command.run("git", ["--version"], { cwd, timeoutMs: 5_000 });
		gitRunnable = exitCode === 0 && stdout.startsWith("git version");
	} catch (error) {
		const state = await gitDirState(fs, cwd);
		if (isMissingBinary(error)) return state === "present" ? "no-git" : "not-repo";
		if (state === "unknown") throw new Error("git probe unavailable");
		if (state === "present") return "no-git";
		throw new Error("git probe unavailable");
	}
	if (gitRunnable) return "not-repo";

	const state = await gitDirState(fs, cwd);
	if (state === "present") return "no-git";
	if (state === "unknown") throw new Error("git probe unavailable");
	return "not-repo";
}

/** 正在探测的 cwd，避免同一 cwd 被多个面板重复探测。 */
const inFlight = new Set<string>();
/** 失败后等多久重试，最多几次。瞬时失败（宿主命令通道刚启用、远端链路未就绪）不该把结论钉死。 */
const RETRY_DELAY_MS = 3_000;
const MAX_RETRIES = 3;
const retries = new Map<string, number>();

/**
 * 确保 `cwd` 有一个已缓存（或正在获取）的探测结论。
 *
 * 标签卡显隐只看缓存：探测完成后写回运行时并广播，标签栏随之重算。
 *
 * 探测**抛错**不等于「不是仓库」：命令通道未就绪、远端链路断一下都会抛。把抛错写成
 * `not-repo` 会让这个目录在进程生命周期内一直拿不到 Git 标签与顶栏分支（两者都读同一份缓存），
 * 只能重启应用才能恢复。所以抛错时什么都不写，隔几秒重试，用完后保留最后一次结论。
 */
export function ensureGitTabProbe(cwd: string): void {
	const key = probeKey(cwd);
	if (peekGitTabProbe(cwd) !== undefined || inFlight.has(key)) return;
	inFlight.add(key);
	void probeGitTab(getGitCommand(), getFsApi(), cwd)
		.then((probe) => {
			retries.delete(key);
			publishGitTabProbe(cwd, probe);
		})
		.catch(() => {
			const attempt = (retries.get(key) ?? 0) + 1;
			if (attempt > MAX_RETRIES) {
				retries.delete(key);
				return;
			}
			retries.set(key, attempt);
			setTimeout(() => ensureGitTabProbe(cwd), RETRY_DELAY_MS * attempt);
		})
		.finally(() => inFlight.delete(key));
}

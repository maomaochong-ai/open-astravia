import { spawn, spawnSync } from "node:child_process";
import { delimiter } from "node:path";
import { getAppLogger } from "./logger.js";

const log = getAppLogger("fix-path");

// 唯一标记,把 $PATH 从登录 shell 的输出里精确截出来,规避 profile 里的 banner/echo 污染。
const MARKER = "__ASTRAVIA_PATH_MARKER__";
const FIX_PATH_TIMEOUT_MS = 5000;

function extractAndApplyPath(stdout: string, shell: string): void {
	const start = stdout.indexOf(MARKER);
	const end = stdout.indexOf(MARKER, start + MARKER.length);
	if (start === -1 || end === -1 || end <= start) return;
	const resolved = stdout.slice(start + MARKER.length, end).trim();
	if (!resolved) return;

	const pathKey = Object.keys(process.env).find((k) => k.toLowerCase() === "path") ?? "PATH";
	const existing = (process.env[pathKey] ?? "").split(delimiter).filter(Boolean);
	const seen = new Set(existing);
	const appended = resolved.split(delimiter).filter((p) => p && !seen.has(p));
	if (appended.length === 0) return;

	process.env[pathKey] = [...existing, ...appended].join(delimiter);
	log.info("PATH fixed from login shell", { shell, added: appended });
}

/**
 * 异步修复 macOS/Linux GUI 进程的 PATH，避免在 `app.whenReady()` 前用 `spawnSync` 阻塞主进程冷启动。
 *
 * 从 Finder/Dock 启动的 GUI 应用不会继承终端 shell 的 PATH,只拿到系统精简 PATH
 * (/usr/bin:/bin:/usr/sbin:/sbin),不含 homebrew(/opt/homebrew/bin)等用户安装路径。
 * 而 coding-agent 的 bash 工具用的是 `bash -c`(非登录非交互),不会 source 任何
 * profile,也补不回这些路径,导致 brew 及一切 brew 安装的命令找不到。
 *
 * 幂等:重复调用安全(已存在的路径不会重复追加)。失败静默,不影响启动。
 */
export async function fixPathAsync(): Promise<void> {
	// Windows GUI 进程能正常继承系统 PATH,无需修复。
	if (process.platform === "win32") return;

	const shell = process.env.SHELL || "/bin/zsh";
	await new Promise<void>((resolve) => {
		let settled = false;
		const done = (): void => {
			if (settled) return;
			settled = true;
			resolve();
		};
		try {
			const child = spawn(shell, ["-ilc", `printf '%s%s%s' '${MARKER}' "$PATH" '${MARKER}'`], {
				// 关掉 stdin,避免交互式 shell 阻塞等待输入。
				stdio: ["ignore", "pipe", "ignore"],
			});
			let stdout = "";
			child.stdout?.setEncoding("utf8");
			child.stdout?.on("data", (chunk: string) => {
				stdout += chunk;
			});
			const timer = setTimeout(() => {
				child.kill("SIGKILL");
				log.warn("login shell PATH probe timed out", { shell });
				done();
			}, FIX_PATH_TIMEOUT_MS);
			timer.unref?.();
			child.on("error", (err) => {
				clearTimeout(timer);
				log.warn("fixPathAsync failed", err);
				done();
			});
			child.on("close", (status) => {
				clearTimeout(timer);
				if (status !== 0 || !stdout) {
					log.warn("login shell PATH probe failed", { shell, status });
					done();
					return;
				}
				extractAndApplyPath(stdout, shell);
				done();
			});
		} catch (err) {
			log.warn("fixPathAsync failed", err);
			done();
		}
	});
}

/**
 * 同步版本保留供需要阻塞语义的调用方/测试使用；桌面冷启动入口使用 {@link fixPathAsync}。
 */
export function fixPath(): void {
	// Windows GUI 进程能正常继承系统 PATH,无需修复。
	if (process.platform === "win32") return;

	const shell = process.env.SHELL || "/bin/zsh";
	try {
		const res = spawnSync(shell, ["-ilc", `printf '%s%s%s' '${MARKER}' "$PATH" '${MARKER}'`], {
			encoding: "utf-8",
			timeout: FIX_PATH_TIMEOUT_MS,
			// 关掉 stdin,避免交互式 shell 阻塞等待输入。
			stdio: ["ignore", "pipe", "ignore"],
		});
		if (res.status !== 0 || !res.stdout) {
			log.warn("login shell PATH probe failed", { shell, status: res.status });
			return;
		}
		extractAndApplyPath(res.stdout, shell);
	} catch (err) {
		log.warn("fixPath failed", err);
	}
}

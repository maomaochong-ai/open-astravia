import { spawn } from "node:child_process";
import { AUTOMATION_PRECHECK_DEFAULT_TIMEOUT_SECONDS, type AutomationPrecheck } from "../../shared/automation.js";

/** 执行记录里保留的命令输出摘要上限。 */
export const AUTOMATION_PRECHECK_OUTPUT_LIMIT = 2000;
/** 运行期间最多缓存的原始输出；足够留下最后 2KB 摘要。 */
const RAW_OUTPUT_LIMIT = 16 * 1024;

export type AutomationPrecheckResult =
	| { readonly kind: "passed" }
	| { readonly kind: "skip"; readonly exitCode: number; readonly output: string }
	| { readonly kind: "timeout"; readonly timeoutSeconds: number; readonly output: string }
	| { readonly kind: "launch-failed"; readonly error: string; readonly output: string }
	| { readonly kind: "aborted"; readonly output: string };

function summarizeOutput(raw: string): string {
	const trimmed = raw.trim();
	if (trimmed.length <= AUTOMATION_PRECHECK_OUTPUT_LIMIT) return trimmed;
	return `…${trimmed.slice(-(AUTOMATION_PRECHECK_OUTPUT_LIMIT - 1))}`;
}

function shellCommand(command: string): [string, string[]] {
	return process.platform === "win32"
		? [process.env.ComSpec || "cmd.exe", ["/d", "/s", "/c", command]]
		: [process.env.SHELL || "/bin/sh", ["-lc", command]];
}

/** 清理会触发 nvm 登录 shell 警告的 npm_config_prefix，避免污染前置检查输出。 */
function precheckEnv(): NodeJS.ProcessEnv {
	const env: NodeJS.ProcessEnv = { ...process.env };
	for (const key of Object.keys(env)) {
		if (key.toLowerCase() === "npm_config_prefix") {
			delete env[key];
		}
	}
	return env;
}

function errorMessage(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

/**
 * 运行前置检查：在 `cwd` 下以本机用户身份和环境执行命令。
 * 退出码 0 通过；非 0 跳过；超时、无法启动或中止返回对应结果，由调用方决定记录方式。
 */
export function runAutomationPrecheck(
	precheck: AutomationPrecheck,
	cwd: string,
	signal?: AbortSignal,
): Promise<AutomationPrecheckResult> {
	const timeoutSeconds = precheck.timeoutSeconds ?? AUTOMATION_PRECHECK_DEFAULT_TIMEOUT_SECONDS;
	if (signal?.aborted) return Promise.resolve({ kind: "aborted", output: "" });

	return new Promise((resolve) => {
		let settled = false;
		let rawOutput = "";
		let timer: NodeJS.Timeout | undefined;
		let child: ReturnType<typeof spawn> | undefined;

		const append = (chunk: Buffer | string): void => {
			rawOutput = (rawOutput + chunk.toString()).slice(-RAW_OUTPUT_LIMIT);
		};

		const finish = (result: AutomationPrecheckResult): void => {
			if (settled) return;
			settled = true;
			if (timer) clearTimeout(timer);
			signal?.removeEventListener("abort", onAbort);
			resolve(result);
		};

		const terminate = (): void => {
			try {
				child?.kill("SIGKILL");
			} catch {
				// 进程可能已自行退出。
			}
		};

		const onAbort = (): void => {
			terminate();
			finish({ kind: "aborted", output: summarizeOutput(rawOutput) });
		};

		const [file, args] = shellCommand(precheck.command);
		try {
			child = spawn(file, args, {
				cwd,
				env: precheckEnv(),
				windowsHide: true,
				windowsVerbatimArguments: true,
				stdio: ["ignore", "pipe", "pipe"],
			});
		} catch (error) {
			finish({ kind: "launch-failed", error: errorMessage(error), output: "" });
			return;
		}

		child.stdout?.on("data", append);
		child.stderr?.on("data", append);
		child.on("error", (error) => {
			finish({ kind: "launch-failed", error: errorMessage(error), output: summarizeOutput(rawOutput) });
		});
		child.on("close", (code) => {
			const output = summarizeOutput(rawOutput);
			if (code === 0) {
				finish({ kind: "passed" });
				return;
			}
			finish({ kind: "skip", exitCode: code ?? -1, output });
		});

		signal?.addEventListener("abort", onAbort, { once: true });
		timer = setTimeout(() => {
			terminate();
			finish({ kind: "timeout", timeoutSeconds, output: summarizeOutput(rawOutput) });
		}, timeoutSeconds * 1000);
	});
}

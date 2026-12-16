import { execFile } from "node:child_process";

export interface AsyncCommandResult {
	status: number | null;
	stdout: string;
	stderr: string;
	error?: Error;
}

export interface AsyncCommandOptions {
	timeout?: number;
	env?: NodeJS.ProcessEnv;
}

export type AsyncCommandRunner = (
	command: string,
	args: readonly string[],
	options?: AsyncCommandOptions,
) => Promise<AsyncCommandResult>;

/**
 * 异步执行外部命令，始终设置 `windowsHide: true`，避免在 Windows 上闪现控制台窗口或阻塞主进程事件循环。
 */
export function execCommandAsync(
	command: string,
	args: readonly string[],
	options: AsyncCommandOptions = {},
): Promise<AsyncCommandResult> {
	return new Promise((resolve) => {
		try {
			execFile(
				command,
				[...args],
				{
					encoding: "utf-8",
					timeout: options.timeout,
					env: options.env,
					windowsHide: true,
				},
				(error, stdout, stderr) => {
					const out = typeof stdout === "string" ? stdout : "";
					const errOut = typeof stderr === "string" ? stderr : "";
					if (!error) {
						resolve({ status: 0, stdout: out, stderr: errOut });
						return;
					}
					const code = (error as NodeJS.ErrnoException & { code?: number | string }).code;
					resolve({
						status: typeof code === "number" ? code : null,
						stdout: out,
						stderr: errOut,
						error,
					});
				},
			);
		} catch (error) {
			resolve({
				status: null,
				stdout: "",
				stderr: "",
				error: error instanceof Error ? error : new Error(String(error)),
			});
		}
	});
}

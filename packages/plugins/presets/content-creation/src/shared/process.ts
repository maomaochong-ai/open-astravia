import type { PluginCommandApi } from "@astravia-org/plugin-sdk";

export interface ContentProcessOptions {
	cwd?: string;
	timeoutMs?: number;
	pollIntervalMs?: number;
	onOutput?: (output: string) => void;
	signal?: AbortSignal;
}

export interface ContentProcessResult {
	exitCode: number | null;
	output: string;
}

const DEFAULT_PROCESS_TIMEOUT_MS = 30 * 60 * 1000;

/**
 * Run a long-lived host command through the spawn capability.
 * The host's buffered run() clamps at two minutes, which is too short for video encoding.
 */
export async function runLongContentProcess(
	command: Pick<PluginCommandApi, "spawn">,
	file: string,
	args: readonly string[],
	options: ContentProcessOptions = {},
): Promise<ContentProcessResult> {
	const signal = options.signal;
	if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
	const handle = await command.spawn(file, [...args], options.cwd ? { cwd: options.cwd } : undefined);
	const timeoutMs = Math.max(1_000, options.timeoutMs ?? DEFAULT_PROCESS_TIMEOUT_MS);
	return await new Promise<ContentProcessResult>((resolve, reject) => {
		let settled = false;
		let timer: ReturnType<typeof setTimeout> | undefined;
		let pollTimer: ReturnType<typeof setInterval> | undefined;
		let subscription: { dispose?: () => void } | undefined;
		const onAbort = () => {
			void handle.stop().catch(() => undefined);
			void finish(null, new DOMException("Aborted", "AbortError"));
		};
		const finish = async (exitCode: number | null, error?: Error) => {
			if (settled) return;
			settled = true;
			if (timer) clearTimeout(timer);
			if (pollTimer) clearInterval(pollTimer);
			subscription?.dispose?.();
			signal?.removeEventListener("abort", onAbort);
			const status = await handle.status().catch(() => undefined);
			if (error) {
				reject(error);
				return;
			}
			resolve({ exitCode, output: status?.recentOutput ?? "" });
		};
		if (options.onOutput) {
			const interval = Math.max(100, options.pollIntervalMs ?? 500);
			pollTimer = setInterval(() => {
				void handle
					.status()
					.then((status) => {
						if (!settled) options.onOutput?.(status.recentOutput ?? "");
					})
					.catch(() => undefined);
			}, interval);
		}
		subscription = handle.onExit((exit) => {
			void finish(exit.exitCode);
		});
		timer = setTimeout(() => {
			void handle.stop().catch(() => undefined);
			void finish(null, new Error(`command timed out after ${timeoutMs}ms: ${file}`));
		}, timeoutMs);
		if (signal) signal.addEventListener("abort", onAbort, { once: true });
	});
}

export const APP_READY_TIMEOUT_MS = 4_000;

export interface WaitForAppReadyOptions {
	readonly timeoutMs?: number;
	readonly onTimeout?: () => void;
	readonly onError?: (error: unknown) => void;
}

/**
 * 等待主进程 app lifecycle ready，但无论超时还是等待本身失败都只能继续挂载界面，
 * 不能让渲染层永远停在启动骨架。返回的 Promise 永远不会 reject。
 */
export function waitForAppReady(ready: PromiseLike<void>, options: WaitForAppReadyOptions = {}): Promise<void> {
	const timeoutMs = options.timeoutMs ?? APP_READY_TIMEOUT_MS;
	return new Promise((resolve) => {
		let settled = false;
		let timer: ReturnType<typeof setTimeout> | undefined;
		const finish = (): void => {
			if (settled) return;
			settled = true;
			if (timer !== undefined) clearTimeout(timer);
			resolve();
		};
		timer = setTimeout(() => {
			options.onTimeout?.();
			finish();
		}, timeoutMs);
		Promise.resolve(ready).then(finish, (error: unknown) => {
			options.onError?.(error);
			finish();
		});
	});
}

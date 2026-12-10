/**
 * 设计引擎服务器的使用者登记：画布（一份设计一块画布）与无画布执行的工具（后台会话
 * 截图、导出时不挂画布也要渲染）。任何一方还在用，另一方的释放都不能把服务器停掉。
 *
 * 只管「谁在用、什么时候该停」，启动与停止本身由调用方注入（engine-manager）。
 */
export interface ServerLease<TServer> {
	readonly server: TServer;
	/** 重复调用无副作用。最后一个使用者释放后，服务器闲置 idleMs 再停。 */
	release(): void;
}

export interface ServerHolds<TServer> {
	/** 画布开始用这份设计。 */
	holdForCanvas(dir: string, boot: () => Promise<TServer>): Promise<TServer>;
	/** 画布不再用这份设计；还有租用时服务器留着，由最后一次 release 收尾。 */
	releaseCanvas(dir: string): Promise<void>;
	/** 工具不挂画布地用一次。用完必须 release。 */
	lease(dir: string, boot: () => Promise<TServer>): Promise<ServerLease<TServer>>;
	/** 全部停掉时清空登记（插件卸载）。 */
	clear(): void;
}

/** 画布关闭/切换标签后的宽限期：短时间内切回直接复用热 Vite，避免每次冷启数秒。 */
export const CANVAS_IDLE_GRACE_MS = 30_000;

export interface ServerHoldsDeps {
	shutDown(dir: string): Promise<void>;
	/** 租用结束后多留多久：agent 常连着截几张，每次冷启动 vite 要好几秒。 */
	idleMs: number;
	/** 画布释放后的宽限期（默认 0，立即关闭）。 */
	canvasIdleMs?: number;
	setTimer?(callback: () => void, ms: number): unknown;
	clearTimer?(handle: unknown): void;
}

export function createServerHolds<TServer>(deps: ServerHoldsDeps): ServerHolds<TServer> {
	const setTimer = deps.setTimer ?? ((callback, ms) => setTimeout(callback, ms));
	const clearTimer = deps.clearTimer ?? ((handle) => clearTimeout(handle as ReturnType<typeof setTimeout>));
	const canvasHolds = new Set<string>();
	const leaseCounts = new Map<string, number>();
	const idleStops = new Map<string, unknown>();
	/** 启动中的服务器：同一份设计的并发请求共用一次启动，否则会起两个 vite。 */
	const starting = new Map<string, Promise<TServer>>();

	const held = (dir: string): boolean => canvasHolds.has(dir) || (leaseCounts.get(dir) ?? 0) > 0;

	const cancelIdleStop = (dir: string): void => {
		const timer = idleStops.get(dir);
		if (timer === undefined) return;
		clearTimer(timer);
		idleStops.delete(dir);
	};

	const ensure = (dir: string, boot: () => Promise<TServer>): Promise<TServer> => {
		const inflight = starting.get(dir);
		if (inflight) return inflight;
		const promise = boot().finally(() => {
			if (starting.get(dir) === promise) starting.delete(dir);
		});
		starting.set(dir, promise);
		return promise;
	};

	return {
		holdForCanvas(dir, boot) {
			canvasHolds.add(dir);
			cancelIdleStop(dir);
			return ensure(dir, boot);
		},
		async releaseCanvas(dir) {
			canvasHolds.delete(dir);
			if (held(dir)) return;
			cancelIdleStop(dir);
			const graceMs = deps.canvasIdleMs ?? 0;
			if (graceMs > 0) {
				idleStops.set(
					dir,
					setTimer(() => {
						idleStops.delete(dir);
						if (!held(dir)) void deps.shutDown(dir).catch(() => undefined);
					}, graceMs),
				);
				return;
			}
			await deps.shutDown(dir);
		},
		async lease(dir, boot) {
			leaseCounts.set(dir, (leaseCounts.get(dir) ?? 0) + 1);
			cancelIdleStop(dir);
			let released = false;
			const release = (): void => {
				if (released) return;
				released = true;
				const remaining = (leaseCounts.get(dir) ?? 1) - 1;
				if (remaining > 0) leaseCounts.set(dir, remaining);
				else leaseCounts.delete(dir);
				if (held(dir)) return;
				cancelIdleStop(dir);
				idleStops.set(
					dir,
					setTimer(() => {
						idleStops.delete(dir);
						if (!held(dir)) void deps.shutDown(dir).catch(() => undefined);
					}, deps.idleMs),
				);
			};
			try {
				return { server: await ensure(dir, boot), release };
			} catch (error) {
				release();
				throw error;
			}
		},
		clear() {
			canvasHolds.clear();
			leaseCounts.clear();
			for (const timer of idleStops.values()) clearTimer(timer);
			idleStops.clear();
		},
	};
}

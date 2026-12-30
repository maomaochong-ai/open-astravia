/**
 * 渲染进程 IPC 就绪门。
 *
 * 隐藏窗口的 renderer 被回收后，重新加载期间主进程发往渲染端的事件会丢失。
 * 该门在页面导航时复位、在渲染端报告 React 挂载完成时放行等待者。
 */
export class RendererReadyGate {
	private ready = true;
	private readonly waiters: Array<() => void> = [];

	reset(): void {
		this.ready = false;
	}

	markReady(): void {
		this.ready = true;
		const waiters = this.waiters.splice(0);
		for (const resolve of waiters) resolve();
	}

	wait(timeoutMs = 5_000): Promise<void> {
		if (this.ready) return Promise.resolve();
		return new Promise((resolve) => {
			let settled = false;
			const finish = (): void => {
				if (settled) return;
				settled = true;
				clearTimeout(timer);
				resolve();
			};
			const timer = setTimeout(finish, timeoutMs);
			(timer as unknown as { unref?: () => void }).unref?.();
			this.waiters.push(finish);
		});
	}
}

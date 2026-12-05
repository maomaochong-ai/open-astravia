export const PLUGIN_TOOL_RENDERER_LOADING_MESSAGE = "Plugin host renderer is loading; retry the tool after it is ready";

type PluginToolRendererHostState = "loading" | "ready" | "unavailable" | "disposed";

export type PluginToolRendererInvocationLease =
	| { readonly ok: true; release(): void }
	| { readonly ok: false; readonly error: Error };

export interface PluginToolRendererHostLifecycleOptions {
	/**
	 * 有没有插件工具调用正在宿主渲染进程里跑（0 ↔ 至少 1 时各通知一次）。
	 *
	 * 插件的工具代码跑在主窗口的渲染进程里。窗口退到后台时 Chromium 会节流它的定时器，
	 * 隐藏久了更会压到约一分钟一次，等引擎就绪、轮询任务这类步骤会拖成几分钟。宿主据此
	 * 只在工具干活期间关掉后台节流，没有调用时恢复，平时的后台功耗不变。
	 */
	readonly onBusyChange?: (busy: boolean) => void;
}

/**
 * Owns the document-scoped renderer availability contract for plugin tool IPC.
 * Contribution registrations may survive a renderer reload, but their handlers do not.
 */
export class PluginToolRendererHostLifecycle {
	private state: PluginToolRendererHostState = "loading";
	private readonly pendingInvocationFailures = new Set<(error: Error) => void>();
	private busy = false;

	constructor(private readonly options: PluginToolRendererHostLifecycleOptions = {}) {}

	markReady(): void {
		if (this.state !== "disposed") this.state = "ready";
	}

	markLoading(): void {
		if (this.state === "disposed") return;
		this.transitionTo("loading", PLUGIN_TOOL_RENDERER_LOADING_MESSAGE);
	}

	markUnavailable(): void {
		if (this.state === "disposed") return;
		this.transitionTo("unavailable", "Plugin host renderer is unavailable");
	}

	dispose(): void {
		this.transitionTo("disposed", "Plugin host renderer was disposed");
	}

	acquire(onUnavailable: (error: Error) => void): PluginToolRendererInvocationLease {
		const rejection = this.readInvocationRejection();
		if (rejection) return { ok: false, error: rejection };
		// 同一个回调可能被重复传入（测试、重试）：用独立的登记项计数，避免两次调用只算一次。
		const entry = (error: Error): void => onUnavailable(error);
		this.pendingInvocationFailures.add(entry);
		this.syncBusy();
		return {
			ok: true,
			release: () => {
				this.pendingInvocationFailures.delete(entry);
				this.syncBusy();
			},
		};
	}

	private syncBusy(): void {
		const busy = this.pendingInvocationFailures.size > 0;
		if (busy === this.busy) return;
		this.busy = busy;
		this.options.onBusyChange?.(busy);
	}

	private readInvocationRejection(): Error | undefined {
		switch (this.state) {
			case "ready":
				return undefined;
			case "loading":
				return new Error(PLUGIN_TOOL_RENDERER_LOADING_MESSAGE);
			case "unavailable":
				return new Error("Plugin host renderer is unavailable");
			case "disposed":
				return new Error("Plugin host renderer was disposed");
		}
	}

	private transitionTo(state: PluginToolRendererHostState, message: string): void {
		this.state = state;
		const failures = [...this.pendingInvocationFailures];
		this.pendingInvocationFailures.clear();
		// 页面重载、销毁时进行中的调用全部作废：先恢复节流，不让计数残留。
		this.syncBusy();
		for (const fail of failures) fail(new Error(message));
	}
}

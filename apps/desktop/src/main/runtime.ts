import type { RuntimeHost } from "@astravia/runtime-core";
import { DesktopRuntimeController, type DesktopRuntimeHealth } from "@astravia/runtime-desktop";
import { createDesktopRuntimeComposition } from "./agent-runtime/composition.js";

// 进程级共享 RuntimeHost：session IPC、定时任务与批量任务必须复用同一实例，
// 避免同一进程重复申请 Session 文件锁。
const desktopRuntime = new DesktopRuntimeController(createDesktopRuntimeComposition);
const runtimeCreatedListeners = new Set<(runtime: RuntimeHost) => void>();

export function peekSharedRuntime(): RuntimeHost | null {
	return desktopRuntime.peek();
}

export function getSharedRuntimeHealth(): DesktopRuntimeHealth {
	return desktopRuntime.health();
}

export function getSharedRuntime(): RuntimeHost {
	const existing = desktopRuntime.peek();
	const runtime = desktopRuntime.get();
	if (existing !== runtime) {
		for (const listener of [...runtimeCreatedListeners]) listener(runtime);
	}
	return runtime;
}

/** 订阅共享 RuntimeHost 的首次创建；已存在时立即回调。 */
export function onSharedRuntimeCreated(listener: (runtime: RuntimeHost) => void): () => void {
	const existing = desktopRuntime.peek();
	if (existing) {
		listener(existing);
		return () => {};
	}
	runtimeCreatedListeners.add(listener);
	return () => runtimeCreatedListeners.delete(listener);
}

export function beginSharedRuntimeShutdown(): void {
	desktopRuntime.beginShutdown();
}

export async function disposeSharedRuntime(): Promise<void> {
	return await desktopRuntime.dispose();
}

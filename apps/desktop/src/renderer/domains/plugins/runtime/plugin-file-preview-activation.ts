import type { InstalledPlugin } from "@preload/api";
import { useEffect, useSyncExternalStore } from "react";
import { logPluginRuntimeError } from "./plugin-runtime-log";

/**
 * 文件预览专用插件只声明文件预览（以及可选的预览内快捷键）能力，
 * 在用户真正打开文件预览前不会影响导航、输入区、会话或 Agent 工具。
 * 启动时把这批插件推迟激活，等首个文件预览出现再加载，避免把体积较大的
 * 文档预览库常驻在主渲染进程里。
 */
const DEFERRED_FILE_PREVIEW_PERMISSIONS = new Set<string>(["ui.slot.file-preview", "ui.shortcuts.register"]);

type PermissionAwarePlugin = Pick<InstalledPlugin, "permissions">;

export function isDeferredFilePreviewPlugin(plugin: PermissionAwarePlugin): boolean {
	return (
		plugin.permissions.length > 0 &&
		plugin.permissions.every((permission) => DEFERRED_FILE_PREVIEW_PERMISSIONS.has(permission))
	);
}

export function partitionDeferredFilePreviewPlugins<T extends PermissionAwarePlugin>(
	plugins: readonly T[],
): { readonly eager: T[]; readonly deferred: T[] } {
	const eager: T[] = [];
	const deferred: T[] = [];
	for (const plugin of plugins) {
		if (isDeferredFilePreviewPlugin(plugin)) deferred.push(plugin);
		else eager.push(plugin);
	}
	return { eager, deferred };
}

type DeferredActivator = () => Promise<void>;

let activator: DeferredActivator | null = null;
let pending = false;
let ensurePromise: Promise<void> | null = null;
const listeners = new Set<() => void>();

function notify(): void {
	for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
	};
}

/** Host 注册实际负责加载延迟插件的入口；返回注销函数。 */
export function registerDeferredFilePreviewActivator(next: DeferredActivator): () => void {
	activator = next;
	ensurePromise = null;
	return () => {
		if (activator === next) activator = null;
		ensurePromise = null;
	};
}

/** 尚未加载的延迟文件预览插件是否存在；存在时预览组件需要等待加载。 */
export function setDeferredFilePreviewPluginsPending(nextPending: boolean): void {
	if (pending === nextPending) return;
	pending = nextPending;
	notify();
}

export function isDeferredFilePreviewPluginsPending(): boolean {
	return pending;
}

export function ensureDeferredFilePreviewPlugins(): Promise<void> {
	if (!pending || !activator) return Promise.resolve();
	if (!ensurePromise) {
		const run = activator;
		ensurePromise = (async () => {
			try {
				await run();
			} catch (error: unknown) {
				logPluginRuntimeError("deferred file preview activation failed", { stage: "activate-deferred" }, error);
			} finally {
				ensurePromise = null;
			}
		})();
	}
	return ensurePromise;
}

export function useDeferredFilePreviewPluginsReady(): boolean {
	const deferredPending = useSyncExternalStore(subscribe, isDeferredFilePreviewPluginsPending, () => false);
	useEffect(() => {
		if (deferredPending) void ensureDeferredFilePreviewPlugins();
	}, [deferredPending]);
	return !deferredPending;
}

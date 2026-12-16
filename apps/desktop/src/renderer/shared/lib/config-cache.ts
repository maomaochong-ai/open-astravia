import type { DesktopApi } from "@preload/api";
import type { DesktopConfigData } from "@preload/api-types/config";

export const CONFIG_CACHE_TTL_MS = 2_000;

export interface ConfigCacheOptions {
	ttlMs?: number;
	now?: () => number;
}

const PROJECT_MUTATING_METHODS = new Set(["create", "open", "remove", "archive", "unarchive"]);

/**
 * 为 `hostApi.config.get()` 增加并发去重 + 短 TTL 缓存：
 * - 启动期多个 hook 并发调用 `config.get()` 时共享同一次 IPC Promise；
 * - 短时间窗口内（如懒加载页面挂载）复用已返回的配置快照；
 * - 任何配置写入方法（`config.set` 等非 `get`/非 `on*` 方法）、项目写入方法
 *   （`project.create/open/remove/archive/unarchive`）以及变更广播（`config.on*`）
 *   都会立即失效缓存与在途快照，避免读到陈旧数据；
 * - 缓存状态严格绑定到传入的 `api` 实例，不会跨实例或跨测试泄漏。
 */
export function wrapHostApiConfigCache<T extends Partial<DesktopApi>>(api: T, options: ConfigCacheOptions = {}): T {
	const rawConfig = api.config;
	if (!rawConfig || typeof rawConfig.get !== "function") return api;

	const ttlMs = options.ttlMs ?? CONFIG_CACHE_TTL_MS;
	const now = options.now ?? (() => Date.now());
	const rawGet = rawConfig.get.bind(rawConfig);

	let generation = 0;
	let inFlight: Promise<DesktopConfigData> | null = null;
	let cached: { value: DesktopConfigData; expiresAt: number } | null = null;

	const invalidate = (): void => {
		generation += 1;
		inFlight = null;
		cached = null;
	};

	const cachedGet = (): Promise<DesktopConfigData> => {
		if (cached && now() < cached.expiresAt) {
			return Promise.resolve(cached.value);
		}
		if (inFlight) return inFlight;

		const requestGeneration = generation;
		const request = rawGet().then(
			(value) => {
				if (generation === requestGeneration) {
					inFlight = null;
					cached = { value, expiresAt: now() + ttlMs };
				}
				return value;
			},
			(error: unknown) => {
				if (inFlight === request) inFlight = null;
				throw error;
			},
		);
		inFlight = request;
		return request;
	};

	const wrappedConfig: Record<string, unknown> = {};
	for (const [key, value] of Object.entries(rawConfig)) {
		if (key === "get") {
			wrappedConfig[key] = cachedGet;
			continue;
		}
		if (typeof value !== "function") {
			wrappedConfig[key] = value;
			continue;
		}
		if (key.startsWith("on")) {
			const rawSubscribe = value as (handler: (...args: unknown[]) => unknown) => () => void;
			wrappedConfig[key] = (handler: (...args: unknown[]) => unknown) =>
				rawSubscribe.call(rawConfig, (...eventArgs: unknown[]) => {
					invalidate();
					return handler(...eventArgs);
				});
			continue;
		}
		const rawMutator = value as (...args: unknown[]) => unknown;
		wrappedConfig[key] = (...args: unknown[]) => {
			invalidate();
			const result = rawMutator.apply(rawConfig, args);
			if (result instanceof Promise) {
				return result.finally(invalidate);
			}
			return result;
		};
	}

	let wrappedProject = api.project;
	if (api.project && typeof api.project === "object") {
		const rawProject = api.project;
		const nextProject: Record<string, unknown> = {};
		for (const [key, value] of Object.entries(rawProject)) {
			if (PROJECT_MUTATING_METHODS.has(key) && typeof value === "function") {
				const rawMutator = value as (...args: unknown[]) => unknown;
				nextProject[key] = (...args: unknown[]) => {
					invalidate();
					const result = rawMutator.apply(rawProject, args);
					if (result instanceof Promise) {
						return result.finally(invalidate);
					}
					return result;
				};
			} else {
				nextProject[key] = value;
			}
		}
		wrappedProject = nextProject as unknown as DesktopApi["project"];
	}

	return {
		...api,
		config: wrappedConfig as unknown as DesktopApi["config"],
		...(wrappedProject !== undefined ? { project: wrappedProject } : {}),
	};
}

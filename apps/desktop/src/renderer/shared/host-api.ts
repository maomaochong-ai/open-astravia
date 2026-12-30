import type { DesktopApi } from "@preload/api";
import { wrapHostApiConfigCache } from "./lib/config-cache";

const rawApi = window.astravia;
const hostAccessToken = rawApi.hostAccess?.claim();

function bindHostAccess(value: unknown, owner?: object): unknown {
	if (hostAccessToken === undefined) return value;
	if (typeof value === "function") {
		return (...args: unknown[]) =>
			Reflect.apply(value as (...fnArgs: unknown[]) => unknown, owner, [hostAccessToken, ...args]);
	}
	if (Array.isArray(value)) return value.map((item) => bindHostAccess(item, value));
	if (value === null || typeof value !== "object") return value;

	const facade: Record<string, unknown> = {};
	for (const [key, nestedValue] of Object.entries(value)) {
		facade[key] = bindHostAccess(nestedValue, value);
	}
	return facade;
}

export const hostApi = wrapHostApiConfigCache(bindHostAccess(rawApi) as DesktopApi);

/**
 * `window` 的令牌感知视图，供解构等无法静态改写成 `hostApi` 的读取使用。
 * 由 vite 的 astravia-host-api-access 插件在需要时注入。
 */
export const hostWindow: Window = new Proxy(window, {
	get(target, property) {
		if (property === "astravia") return hostApi;
		const value: unknown = Reflect.get(target, property, target);
		return typeof value === "function" ? value.bind(target) : value;
	},
});

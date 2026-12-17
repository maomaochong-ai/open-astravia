import {
	type ConversationState,
	type Disposable,
	type PluginContext,
	type PluginI18nContextValue,
	type PluginNotifyOptions,
	type PluginPermission,
	type PluginToolCallSlotContribution,
	resolveCatalogKey,
} from "@astravia-org/plugin-sdk";
import type { LocaleStore } from "./locale-store";
import type { NativeBridge } from "./native-bridge";
import type { RemotePluginBundle } from "./protocol";

/**
 * 手机页面里的插件 `ctx`：只渲染，不运行工具。
 *
 * 已知的几个调用各有实现，其余一律走宽松兜底，让插件的 `activate()` 照常跑完而不是半路抛错：
 * `register*` / `on*` / `subscribe*` 返回空的 Disposable，别的方法返回被拒绝的 Promise。
 */

const NOT_AVAILABLE = "is not available on mobile";
const SUBSCRIBE_NAME = /^(?:on|register|subscribe)(?:[A-Z_]|$)/u;

const noopDisposable = (): Disposable => ({ dispose: () => undefined });

function unavailable(path: string): Promise<never> {
	const rejected = Promise.reject(new Error(`${path} ${NOT_AVAILABLE}`));
	// 插件不 await 的调用（比如触发即忘的注册）不该在控制台留下未处理拒绝；await 的一方照样能收到拒绝。
	rejected.catch(() => undefined);
	return rejected;
}

/**
 * 既可读成员、也可调用的兜底节点。`known` 里的成员原样返回；其余成员是更深一层的兜底节点，
 * 被调用时按成员名决定返回空 Disposable 还是被拒绝的 Promise。
 */
function lenient(path: string, known: Readonly<Record<string, unknown>> = {}): unknown {
	const name = path.slice(path.lastIndexOf(".") + 1);
	// 同一个成员每次读到的是同一个对象，插件拿它做缓存键或相等比较才不会出意外。
	const children = new Map<string, unknown>();
	return new Proxy(() => undefined, {
		get(_target, property) {
			// 字符串化（日志、模板字符串）给出路径；其余 Symbol 与 `then` 一律没有，免得它被当成 thenable 或可迭代对象。
			if (property === Symbol.toPrimitive) return () => path;
			if (typeof property === "symbol" || property === "then") return undefined;
			if (Object.hasOwn(known, property)) return known[property];
			let child = children.get(property);
			if (child === undefined) {
				child = lenient(`${path}.${property}`);
				children.set(property, child);
			}
			return child;
		},
		apply: () => (SUBSCRIBE_NAME.test(name) ? noopDisposable() : unavailable(path)),
	});
}

/** 拒绝时的报错与桌面 `plugin-permissions.ts` 一字不差，插件按文本识别权限拒绝时两边一致。 */
function createPermissionApi(granted: readonly string[]): PluginContext["permissions"] {
	const has = (permission: PluginPermission): boolean => granted.includes(permission);
	return {
		has,
		require(permission) {
			if (!has(permission)) throw new Error(`Plugin permission denied: ${permission}`);
		},
	};
}

function createI18nApi(locale: LocaleStore, catalogs: PluginI18nContextValue): PluginContext["i18n"] {
	return {
		get locale() {
			return locale.get();
		},
		t: (key, params) => resolveCatalogKey(key, catalogs.locales, locale.get(), catalogs.defaultLocale, params),
		onChange(listener) {
			return { dispose: locale.subscribe(() => listener(locale.get())) };
		},
	};
}

/** 手机上没有会话运行时：桥接给 SDK 的 `conversation` 只会发消息。 */
export function createConversationApi(bridge: NativeBridge): PluginContext["conversation"] {
	return lenient("ctx.conversation", {
		sendPrompt: (text: string) => bridge.sendPrompt(text),
	}) as PluginContext["conversation"];
}

export const IDLE_CONVERSATION: ConversationState = Object.freeze({
	id: null,
	cwd: null,
	sessionPath: null,
	model: null,
	isStreaming: false,
});

export interface RenderOnlyContextOptions {
	bundle: RemotePluginBundle;
	bridge: NativeBridge;
	locale: LocaleStore;
	catalogs: PluginI18nContextValue;
}

export interface RenderOnlyContext {
	ctx: PluginContext;
	/** 插件用 `ui.registerToolCallSlot` 注册的视图，先注册的优先。 */
	toolCallSlots: readonly PluginToolCallSlotContribution[];
}

/** JSON turns `[undefined]` into `[null]`, which the desktop would reject as a bad argument. */
function withoutTrailingUndefined(args: readonly unknown[]): unknown[] {
	let end = args.length;
	while (end > 0 && args[end - 1] === undefined) end -= 1;
	return args.slice(0, end);
}

export function createRenderOnlyContext({
	bundle,
	bridge,
	locale,
	catalogs,
}: RenderOnlyContextOptions): RenderOnlyContext {
	const toolCallSlots: PluginToolCallSlotContribution[] = [];

	const ui = lenient("ctx.ui", {
		registerToolCallSlot(contribution: PluginToolCallSlotContribution): Disposable {
			if (typeof contribution?.toolName !== "string") {
				throw new TypeError("registerToolCallSlot requires a toolName");
			}
			toolCallSlots.push(contribution);
			return {
				dispose() {
					const index = toolCallSlots.indexOf(contribution);
					if (index >= 0) toolCallSlots.splice(index, 1);
				},
			};
		},
		notify(options: PluginNotifyOptions): void {
			bridge.notify(String(options.message), options.variant ?? (options.error === undefined ? undefined : "error"));
		},
	});

	const storage = lenient("ctx.storage", {
		list: (...args: unknown[]) => bridge.call(bundle.id, "storage.list", withoutTrailingUndefined(args)),
		readFile: (...args: unknown[]) => bridge.call(bundle.id, "storage.readFile", withoutTrailingUndefined(args)),
		writeFile: (...args: unknown[]) => bridge.call(bundle.id, "storage.writeFile", withoutTrailingUndefined(args)),
	});

	const ctx = lenient("ctx", {
		plugin: { id: bundle.id, version: bundle.version },
		permissions: createPermissionApi(bundle.permissions),
		i18n: createI18nApi(locale, catalogs),
		ui,
		storage,
		conversation: createConversationApi(bridge),
	}) as PluginContext;

	return { ctx, toolCallSlots };
}

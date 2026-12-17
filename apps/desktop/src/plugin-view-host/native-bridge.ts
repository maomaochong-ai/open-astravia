import type { NativeToPage, NotifyVariant, PageToNative, RenderMessage, SendPromptResult } from "./protocol";

/**
 * 原生壳在页面里留下的两个入口。iOS 的 `WKScriptMessageHandler` 叫 `astraviaHost`，
 * Android 的 `addJavascriptInterface` 对象叫 `AstraviaHostAndroid`（只收字符串）。
 * 页面反方向的入口是 `window.__astraviaHost.receive`。
 */
export interface NativeHostGlobals {
	webkit?: { messageHandlers?: { astraviaHost?: { postMessage(message: unknown): void } } };
	AstraviaHostAndroid?: { postMessage(json: string): void };
	__astraviaHost?: { receive(message: unknown): void };
}

export type NativeTransport = (message: PageToNative) => void;

/** 每次发送时才取入口：原生可能在页面脚本之后才注入。两个入口都没有（桌面浏览器里调试）就丢弃并留一行日志。 */
export function resolveNativeTransport(host: NativeHostGlobals): NativeTransport {
	return (message) => {
		const ios = host.webkit?.messageHandlers?.astraviaHost;
		if (ios) {
			ios.postMessage(message);
			return;
		}
		const android = host.AstraviaHostAndroid;
		if (android) {
			android.postMessage(JSON.stringify(message));
			return;
		}
		console.warn("[plugin-view-host] no native bridge, dropped message", message.type);
	};
}

export interface NativeBridge {
	post(message: PageToNative): void;
	/** `plugin.call`：插件在桌面端那份真实 `ctx` 上执行，回复的是方法返回值。 */
	call(pluginId: string, method: string, args: readonly unknown[]): Promise<unknown>;
	/** 由原生按用户自己发消息的路径发到当前会话。 */
	sendPrompt(text: string): Promise<SendPromptResult>;
	notify(message: string, variant?: NotifyVariant): void;
	/** `window.__astraviaHost.receive`：原生发来的 render 或 reply。 */
	receive(raw: unknown): void;
}

interface PendingRequest {
	resolve(value: unknown): void;
	reject(error: Error): void;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null;
}

function parseIncoming(raw: unknown): NativeToPage | null {
	let value = raw;
	// Android 的 evaluateJavascript 常把载荷当 JSON 文本传，两种形态都收。
	if (typeof value === "string") {
		try {
			value = JSON.parse(value);
		} catch {
			return null;
		}
	}
	if (!isRecord(value)) return null;
	if (value.type === "render") {
		const { view, toolCall, locale, mode } = value;
		if (!isRecord(view) || !isRecord(toolCall) || typeof locale !== "string") return null;
		if (typeof view.id !== "string" || typeof view.revision !== "string") return null;
		if (typeof toolCall.toolCallId !== "string" || typeof toolCall.toolName !== "string") return null;
		if (mode !== "light" && mode !== "dark") return null;
		return value as unknown as RenderMessage;
	}
	if (value.type === "reply" && typeof value.id === "string" && typeof value.ok === "boolean") {
		return value as unknown as NativeToPage;
	}
	return null;
}

export interface CreateNativeBridgeOptions {
	transport: NativeTransport;
	onRender(message: RenderMessage): void;
}

export function createNativeBridge({ transport, onRender }: CreateNativeBridgeOptions): NativeBridge {
	const pending = new Map<string, PendingRequest>();
	let counter = 0;

	function request(build: (id: string) => PageToNative): Promise<unknown> {
		counter += 1;
		const id = `p${counter}`;
		return new Promise((resolve, reject) => {
			pending.set(id, { resolve, reject });
			try {
				transport(build(id));
			} catch (error) {
				pending.delete(id);
				reject(error instanceof Error ? error : new Error(String(error)));
			}
		});
	}

	return {
		post: transport,
		call: (pluginId, method, args) => request((id) => ({ type: "call", id, pluginId, method, args })),
		sendPrompt: (text) => request((id) => ({ type: "sendPrompt", id, text })) as Promise<SendPromptResult>,
		notify: (message, variant) =>
			transport(variant ? { type: "notify", message, variant } : { type: "notify", message }),
		receive(raw) {
			const message = parseIncoming(raw);
			if (!message) {
				console.warn("[plugin-view-host] ignored malformed message from native");
				return;
			}
			if (message.type === "render") {
				onRender(message);
				return;
			}
			const request = pending.get(message.id);
			if (!request) return;
			pending.delete(message.id);
			if (message.ok) request.resolve(message.value);
			else request.reject(new Error(message.error.message));
		},
	};
}

/** 把 `receive` 装到 `window.__astraviaHost`。 */
export function installNativeReceiver(host: NativeHostGlobals, bridge: NativeBridge): void {
	host.__astraviaHost = { receive: (message) => bridge.receive(message) };
}

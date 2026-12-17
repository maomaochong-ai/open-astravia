import type { PluginToolCallSlotToolCall, SendPromptResult } from "@astravia-org/plugin-sdk";

/**
 * 宿主页面与原生之间的消息，合同见 docs/adr/0173-mobile-plugin-tool-views.md。
 *
 * `RemotePluginBundle` 与远程协议里的同名类型字段一致；这里单独声明一份，是因为宿主页面
 * 跑在手机 WebView 里，不该把 remote-control 包带进这份只有几百 KB 的页面。
 */
export interface RemotePluginBundle {
	readonly id: string;
	readonly version: string;
	/** 不透明的缓存键：安装的插件等于 version，开发链接的插件带上重载令牌。 */
	readonly revision: string;
	readonly remoteName: string;
	readonly expose: string;
	/** 插件目录内的相对路径，如 "dist/mf-manifest.json"。 */
	readonly entry: string;
	readonly styles: readonly string[];
	/** 语言代码 → 插件目录内的相对路径。 */
	readonly locales: Readonly<Record<string, string>>;
	readonly defaultLocale: string;
	readonly permissions: readonly string[];
}

export type ViewMode = "light" | "dark";

export interface RenderMessage {
	readonly type: "render";
	readonly view: RemotePluginBundle;
	readonly toolCall: PluginToolCallSlotToolCall;
	/** "zh" | "en" */
	readonly locale: string;
	readonly mode: ViewMode;
}

export type ReplyMessage =
	| { readonly type: "reply"; readonly id: string; readonly ok: true; readonly value: unknown }
	| { readonly type: "reply"; readonly id: string; readonly ok: false; readonly error: { readonly message: string } };

export type NativeToPage = RenderMessage | ReplyMessage;

export type NotifyVariant = "info" | "success" | "warning" | "error";

export type PageToNative =
	| { readonly type: "ready" }
	/** 内容高度，CSS 像素。 */
	| { readonly type: "size"; readonly height: number }
	| {
			readonly type: "call";
			readonly id: string;
			readonly pluginId: string;
			readonly method: string;
			readonly args: readonly unknown[];
	  }
	/** 回复的 value 是 {@link SendPromptResult}。 */
	| { readonly type: "sendPrompt"; readonly id: string; readonly text: string }
	| { readonly type: "notify"; readonly message: string; readonly variant?: NotifyVariant }
	| { readonly type: "failed"; readonly message: string };

export type { SendPromptResult };

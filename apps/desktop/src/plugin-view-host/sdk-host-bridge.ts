import {
	__setPluginHostBridge,
	type ConversationMessage,
	type PluginHostBridge,
	type PluginSidebarState,
} from "@astravia-org/plugin-sdk";
import { useSyncExternalStore } from "react";
import type { LocaleStore } from "./locale-store";
import type { NativeBridge } from "./native-bridge";
import { createConversationApi, IDLE_CONVERSATION } from "./render-ctx";

// 钩子每次渲染都读它们，返回值必须引用稳定，否则会被当成「每次都变了」。
const NO_MESSAGES: ConversationMessage[] = [];
/** 手机没有侧边栏：不收起、很窄、不占位，三者互相一致。 */
const NO_SIDEBAR: PluginSidebarState = Object.freeze({ collapsed: false, narrow: true, visible: false, width: 0 });

/**
 * 给 SDK 的 React 钩子装宿主桥。插件和宿主共享同一份 SDK 实例，所以这里装的桥就是插件钩子读到的。
 * 手机页面里没有会话：当前会话没有 id、消息列表为空、模型选择器渲染为空。
 */
export function installSdkHostBridge(options: { locale: LocaleStore; bridge: NativeBridge }): void {
	const { locale, bridge } = options;
	const hostBridge: PluginHostBridge = {
		useActiveConversation: () => IDLE_CONVERSATION,
		useConversationMessages: () => NO_MESSAGES,
		usePromptAttachment: () => null,
		useLocale: () => useSyncExternalStore(locale.subscribe, locale.get),
		useSidebarState: () => NO_SIDEBAR,
		ModelPicker: () => null,
		conversation: createConversationApi(bridge),
	};
	__setPluginHostBridge(hostBridge);
}

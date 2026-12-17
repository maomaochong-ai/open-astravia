import type {
	PluginI18nContextValue,
	PluginToolCallSlotProps,
	PluginToolCallSlotToolCall,
} from "@astravia-org/plugin-sdk";
import type { ComponentType } from "react";
import type { LocaleStore } from "./locale-store";
import type { NativeBridge } from "./native-bridge";
import type { ActivatedPlugin } from "./plugin-activation";
import type { RemotePluginBundle, RenderMessage, ViewMode } from "./protocol";

export type ViewState =
	| { readonly status: "waiting" }
	| { readonly status: "failed" }
	| {
			readonly status: "ready";
			readonly pluginId: string;
			readonly Slot: ComponentType<PluginToolCallSlotProps>;
			readonly i18n: PluginI18nContextValue;
			readonly toolCall: PluginToolCallSlotToolCall;
	  };

export interface ViewController {
	/** 原生的 `render`：第一次会激活插件，之后只换 props。 */
	render(message: RenderMessage): void;
	getState(): ViewState;
	subscribe(listener: () => void): () => void;
	/** 渲染期抛错、内容高度之类页面自己发现的问题，经此上报给原生。 */
	reportFailure(message: string): void;
}

export interface CreateViewControllerOptions {
	bridge: NativeBridge;
	locale: LocaleStore;
	applyMode(mode: ViewMode): void;
	activate(bundle: RemotePluginBundle): Promise<ActivatedPlugin>;
}

const bundleKey = (bundle: RemotePluginBundle): string => `${bundle.id}@${bundle.revision}`;

function messageOf(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

export function createViewController({
	bridge,
	locale,
	applyMode,
	activate,
}: CreateViewControllerOptions): ViewController {
	const activations = new Map<string, Promise<ActivatedPlugin>>();
	const listeners = new Set<() => void>();
	let state: ViewState = { status: "waiting" };
	let latest: RenderMessage | null = null;
	let lastFailure: string | null = null;

	function setState(next: ViewState): void {
		state = next;
		for (const listener of [...listeners]) listener();
	}

	function reportFailure(message: string): void {
		if (message === lastFailure) return;
		lastFailure = message;
		bridge.post({ type: "failed", message });
		setState({ status: "failed" });
	}

	function activationFor(bundle: RemotePluginBundle): Promise<ActivatedPlugin> {
		const key = bundleKey(bundle);
		let activation = activations.get(key);
		if (!activation) {
			activation = activate(bundle);
			activations.set(key, activation);
		}
		return activation;
	}

	return {
		render(message) {
			latest = message;
			locale.set(message.locale);
			applyMode(message.mode);
			activationFor(message.view).then(
				(plugin) => {
					// 激活期间又来了新的 render：只让最新的一条落到画面上。
					if (latest !== message) return;
					const slot = plugin.toolCallSlots.find((candidate) => candidate.toolName === message.toolCall.toolName);
					if (!slot) {
						reportFailure(`Plugin ${message.view.id} did not register a view for ${message.toolCall.toolName}`);
						return;
					}
					setState({
						status: "ready",
						pluginId: message.view.id,
						Slot: slot.component,
						i18n: plugin.i18n,
						toolCall: message.toolCall,
					});
				},
				(error: unknown) => {
					if (latest === message) reportFailure(messageOf(error));
				},
			);
		},
		getState: () => state,
		subscribe(listener) {
			listeners.add(listener);
			return () => listeners.delete(listener);
		},
		reportFailure,
	};
}

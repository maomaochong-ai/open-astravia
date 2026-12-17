import { __PluginI18nContext } from "@astravia-org/plugin-sdk";
import { Component, type ErrorInfo, type ReactNode, useEffect, useRef, useSyncExternalStore } from "react";
import type { ViewController, ViewState } from "./view-controller";

class ViewErrorBoundary extends Component<{ onError(error: Error): void; children?: ReactNode }, { failed: boolean }> {
	override state = { failed: false };

	static getDerivedStateFromError(): { failed: boolean } {
		return { failed: true };
	}

	override componentDidCatch(error: Error, info: ErrorInfo): void {
		console.error("Plugin view failed", error, info.componentStack);
		this.props.onError(error);
	}

	override render(): ReactNode {
		return this.state.failed ? null : this.props.children;
	}
}

/** 内容高度变了就上报；ResizeObserver 在插件内容异步长出来（图表、iframe）时同样会触发。 */
function useReportedHeight(onHeight: (height: number) => void) {
	const ref = useRef<HTMLDivElement>(null);
	useEffect(() => {
		const element = ref.current;
		if (!element) return;
		let last = -1;
		const report = () => {
			const height = Math.ceil(element.getBoundingClientRect().height);
			if (height === last) return;
			last = height;
			onHeight(height);
		};
		const observer = new ResizeObserver(report);
		observer.observe(element);
		report();
		return () => observer.disconnect();
	}, [onHeight]);
	return ref;
}

type ReadyState = Extract<ViewState, { status: "ready" }>;

function ReadyView({
	state,
	onHeight,
	onError,
}: {
	state: ReadyState;
	onHeight: (height: number) => void;
	onError: (error: Error) => void;
}) {
	const contentRef = useReportedHeight(onHeight);
	const { Slot, i18n, pluginId, toolCall } = state;
	return (
		// flow-root 让插件内容的外边距算进高度；contents 的那一层只为承载 data-astravia-plugin-root，
		// 插件的样式用 @scope 限定在它之内，与桌面的 PluginI18nBoundary 一致。
		<div ref={contentRef} className="flow-root">
			<__PluginI18nContext.Provider value={i18n}>
				<div className="contents" data-astravia-plugin-root={pluginId}>
					<ViewErrorBoundary onError={onError}>
						<Slot toolCall={toolCall} />
					</ViewErrorBoundary>
				</div>
			</__PluginI18nContext.Provider>
		</div>
	);
}

export function PluginViewRoot({
	controller,
	onHeight,
}: {
	controller: ViewController;
	onHeight: (height: number) => void;
}) {
	const state = useSyncExternalStore(controller.subscribe, controller.getState);
	if (state.status !== "ready") return null;
	return <ReadyView state={state} onHeight={onHeight} onError={(error) => controller.reportFailure(error.message)} />;
}

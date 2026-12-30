import { pluginWorkspaceViewsAtom } from "@shared/store/atoms";
import { useMatches, useNavigate } from "@tanstack/react-router";
import { useAtomValue } from "jotai";
import { Component, useCallback, useEffect, useState } from "react";
import type { ErrorInfo, JSX, ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { waitForPluginHostReady } from "../runtime/plugin-events";
import { PluginI18nBoundary } from "../runtime/plugin-i18n";
import { findWorkspaceView, readWorkspaceViewParams } from "../runtime/workspace-view-registry";

class WorkspaceViewErrorBoundary extends Component<
	{ viewKey: string; fallback: ReactNode; children: ReactNode },
	{ failed: boolean }
> {
	state = { failed: false };

	static getDerivedStateFromError(): { failed: boolean } {
		return { failed: true };
	}

	componentDidCatch(error: Error, errorInfo: ErrorInfo): void {
		console.error(`Plugin workspace view failed: ${this.props.viewKey}`, error, errorInfo.componentStack);
	}

	render(): ReactNode {
		return this.state.failed ? this.props.fallback : this.props.children;
	}
}

function WorkspaceViewMessage({ text }: { text: string }): JSX.Element {
	return (
		<div className="relative flex h-full w-full flex-1 flex-col overflow-hidden">
			<div className="drag-region h-6 shrink-0" />
			<div className="flex flex-1 items-center justify-center px-8 pb-8 text-[13px] text-muted-foreground">{text}</div>
		</div>
	);
}

/**
 * 插件工作区视图的宿主表面：解析注册表、兜底文案与错误边界都在这里，
 * 整页路由与设置页内嵌都用同一份实现，插件不需要知道自己被挂在哪。
 *
 * 插件宿主是异步加载的，所以「找不到视图」有两种含义：宿主还没就绪（等）与
 * 宿主已就绪但确实没这条注册（交给调用方兜底）。二者必须分开，否则冷启动会
 * 把用户直接踢走。
 */
export function PluginWorkspaceViewSurface({
	pluginId,
	viewId,
	params,
	onMissing,
}: {
	pluginId: string | undefined;
	viewId: string | undefined;
	/** 深链参数；变化时只更新 props，不重新挂载视图。 */
	params: Readonly<Record<string, string>>;
	/** 宿主已就绪但视图确实不存在时调用；不传则原地显示缺失文案。 */
	onMissing?: () => void;
}): JSX.Element {
	const { t } = useTranslation("project");
	const views = useAtomValue(pluginWorkspaceViewsAtom);
	const [hostReady, setHostReady] = useState(false);
	const view = findWorkspaceView(views, pluginId, viewId);

	useEffect(() => {
		let cancelled = false;
		void waitForPluginHostReady().then(() => {
			if (!cancelled) setHostReady(true);
		});
		return () => {
			cancelled = true;
		};
	}, []);

	useEffect(() => {
		if (view || !hostReady) return;
		onMissing?.();
	}, [view, hostReady, onMissing]);

	if (!view) {
		return <WorkspaceViewMessage text={hostReady ? t("workspaceView.missing") : t("workspaceView.loading")} />;
	}

	const ViewComponent = view.component;
	const viewKey = `${view.pluginId}:${view.viewId}`;
	return (
		<div
			className="astravia-plugin relative flex h-full w-full flex-1 flex-col overflow-hidden"
			data-astravia-plugin-workspace-view={viewKey}
		>
			<WorkspaceViewErrorBoundary fallback={<WorkspaceViewMessage text={t("workspaceView.failed")} />} viewKey={viewKey}>
				<PluginI18nBoundary pluginId={view.pluginId}>
					<ViewComponent pluginId={view.pluginId} viewId={view.viewId} params={params} />
				</PluginI18nBoundary>
			</WorkspaceViewErrorBoundary>
		</div>
	);
}

/** 插件工作区视图的整页路由：只负责把路由参数交给 surface，找不到就回首页。 */
export function PluginWorkspaceViewRoute(): JSX.Element | null {
	const navigate = useNavigate();
	const matches = useMatches();
	const match = matches[matches.length - 1];
	const params = match?.params as { pluginId?: string; viewId?: string } | undefined;
	const onMissing = useCallback(() => {
		void navigate({ to: "/", replace: true });
	}, [navigate]);

	return (
		<PluginWorkspaceViewSurface
			pluginId={params?.pluginId}
			viewId={params?.viewId}
			params={readWorkspaceViewParams(match?.search)}
			onMissing={onMissing}
		/>
	);
}

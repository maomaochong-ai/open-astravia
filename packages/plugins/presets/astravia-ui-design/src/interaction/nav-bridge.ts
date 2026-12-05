/**
 * 交互视图与它那个 iframe 的通信。
 *
 * 刻意不走画布的 {@link BridgeHub}：那边按 frameId 路由消息、还挂着截图队列与
 * 元素选择，预览这一份注册进去只会跟画布上同 id 的那帧撞车（截图请求发错窗口、
 * rendered 信号被当成画布的交接点）。交互要的东西也少得多——导航，仅此而已。
 *
 * 信封走与画布同一份定义（见 engine/src/bridge-protocol 的 `withBridgeMarker`），
 * 而不是另造一个标记：两套标记迟早有一边写错，而写错的表现是「消息静默丢失」。
 */
import { type RefObject, useCallback, useEffect, useState } from "react";
import { isBridgeMessage, withBridgeMarker } from "../../engine/src/bridge-protocol";

export interface NavState {
	/** 当前地址，如 `/login`。 */
	path: string;
	/** 该地址对应的 frame id；地址不认识时为 null。 */
	frameId: string | null;
	canBack: boolean;
	canForward: boolean;
}

export interface NavBridge {
	/** 首条 navigated 到达前为 null（iframe 还在加载）。 */
	nav: NavState | null;
	navigateTo(path: string): void;
	/** 前进/后退：-1 / 1。 */
	go(delta: number): void;
	/** 整页重载——帧内 state 一起清掉，客户端路由做不到这件事。 */
	reload(): void;
	/** 告诉页面它外层被裁成了多大的圆角。 */
	setRadius(radius: number): void;
	/**
	 * 设计里是不是自己写了状态栏组件（灵动岛画在图里，外壳要让出自己的灵动岛）。
	 * 首条 status-bar-kind 到达前为 false。
	 */
	customStatusBar: boolean;
	/** 告诉页面外壳配置：手机要触摸手势（鼠标当手指用），外壳自带挖孔所以藏掉设计稿的挖孔。 */
	configure(config: { touch: boolean; hideCutout: boolean }): void;
}

export function useNavBridge(iframeRef: RefObject<HTMLIFrameElement | null>): NavBridge {
	const [nav, setNav] = useState<NavState | null>(null);
	const [customStatusBar, setCustomStatusBar] = useState(false);

	useEffect(() => {
		const onMessage = (event: MessageEvent): void => {
			// 画布上的每个 frame 也在往同一个 window 发消息，来源过滤是必须的。
			if (event.source !== iframeRef.current?.contentWindow) return;
			const data: unknown = event.data;
			if (!isBridgeMessage(data)) return;
			if (data.type === "status-bar-kind") {
				setCustomStatusBar(data.custom === true);
				return;
			}
			if (data.type !== "navigated") return;
			setNav({
				path: typeof data.path === "string" ? data.path : "/",
				frameId: typeof data.frameId === "string" ? data.frameId : null,
				canBack: data.canBack === true,
				canForward: data.canForward === true,
			});
		};
		window.addEventListener("message", onMessage);
		return () => window.removeEventListener("message", onMessage);
	}, [iframeRef]);

	const post = useCallback(
		(message: Record<string, unknown>): void => {
			iframeRef.current?.contentWindow?.postMessage(withBridgeMarker(message), "*");
		},
		[iframeRef],
	);

	const navigateTo = useCallback((path: string): void => post({ type: "navigate", to: path }), [post]);
	const go = useCallback((delta: number): void => post({ type: "navigate", delta }), [post]);
	const reload = useCallback((): void => post({ type: "reload" }), [post]);

	const configure = useCallback(
		(config: { touch: boolean; hideCutout: boolean }): void => post({ type: "interaction-config", ...config }),
		[post],
	);

	const setRadius = useCallback((radius: number): void => post({ type: "frame-radius", radius }), [post]);

	return { nav, navigateTo, go, reload, configure, setRadius, customStatusBar };
}

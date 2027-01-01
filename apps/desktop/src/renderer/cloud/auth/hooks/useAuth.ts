import { useSSEEvent } from "@shared/hooks/useSSEEvent";
import { fetchCurrentUser, isTransientNetworkError, onUnauthorized } from "@shared/lib/api";
import {
	authSignedInAtom,
	authUserAtom,
	loginPopoverOpenAtom,
	remoteProvidersAtom,
	sseClientAtom,
	sseConnectionStateAtom,
} from "@shared/store/atoms";
import { cloudLogoutAtom, subscriptionStatusAtom } from "@shared/store/auth-atoms";
import { modelCatalog } from "@shared/store/model-catalog";
import { useAtom, useAtomValue, useSetAtom } from "jotai";
import { useCallback, useEffect, useRef } from "react";
import { setProductAnalyticsUser } from "../../../telemetry/product-analytics";

export function useAuth() {
	const [signedIn, setSignedIn] = useAtom(authSignedInAtom);
	const [user, setUser] = useAtom(authUserAtom);
	const setLoginOpen = useSetAtom(loginPopoverOpenAtom);
	const setRemoteProviders = useSetAtom(remoteProvidersAtom);
	const setSubscriptionStatus = useSetAtom(subscriptionStatusAtom);
	const sseClient = useAtomValue(sseClientAtom);
	const setSseState = useSetAtom(sseConnectionStateAtom);

	useEffect(() => {
		setProductAnalyticsUser(user?.id ?? null);
	}, [user]);

	// 登出逻辑收敛在 cloudLogoutAtom（见 auth-atoms.ts）：设置菜单等宿主 UI 也直接写它。
	const logout = useSetAtom(cloudLogoutAtom);

	// 启动时向主进程询问是否已有会话；渲染层不接触令牌。
	// 只在挂载时跑一次，避免登出后立刻被旧会话查询结果覆盖。
	const bootstrappedRef = useRef(false);
	useEffect(() => {
		if (bootstrappedRef.current) return;
		bootstrappedRef.current = true;
		if (signedIn) return;
		void window.astravia.auth
			.getSessionState()
			.then((state) => {
				if (state.signedIn) setSignedIn(true);
			})
			.catch(console.warn);
	}, [signedIn, setSignedIn]);

	// On mount: if signed in, fetch user info
	useEffect(() => {
		if (signedIn && !user) {
			void fetchCurrentUser()
				.then((u) => setUser(u))
				.catch((err) => {
					// 不要在这里登出：明确的 401（token 失效/撤销）已由 request() 内部
					// notifyUnauthorized → onUnauthorized 监听器统一处理登出。
					// 这里只会收到暂时性错误（网络/超时/5xx），登出反而会因为快速刷新误踢用户。
					if (!isTransientNetworkError(err)) {
						console.warn("[useAuth] fetchCurrentUser on mount failed (transient, keep session):", err);
					}
				});
		}
	}, [signedIn, user, setUser]);

	// Listen for 401 responses (refresh 已失败) - auto logout
	useEffect(() => {
		return onUnauthorized(() => {
			logout();
		});
	}, [logout]);

	// 主进程在 refresh 失败时广播 unauthorized
	useEffect(() => {
		return window.astravia.auth.onUnauthorized(() => {
			logout();
		});
	}, [logout]);

	// Listen for OAuth callback from main process
	useEffect(() => {
		const cleanup = window.astravia.auth.onOAuthCallback(() => {
			// 主进程已在 acceptSession 中落盘令牌并排程刷新，这里只切登录态并拉业务数据。
			setSignedIn(true);
			setLoginOpen(false);
			void fetchCurrentUser()
				.then((u) => setUser(u))
				.catch(console.error);
		});
		return cleanup;
	}, [setSignedIn, setUser, setLoginOpen]);

	// SSE：服务端在管理动作发生时推送。没有这两条，后台改完权益要等用户重登，
	// 踢下线要等 access token 过期（30 分钟）。
	useSSEEvent(
		"subscription:changed",
		useCallback(() => {
			void window.astravia.subscription
				.getStatus()
				.then((result) => {
					if (result.status) setSubscriptionStatus(result.status);
				})
				.catch(console.error);
		}, [setSubscriptionStatus]),
	);

	useSSEEvent(
		"auth:revoked",
		useCallback(() => {
			logout();
		}, [logout]),
	);

	// 登录态变化时刷新远程模型列表与套餐状态；登出时清空。
	useEffect(() => {
		if (!signedIn) {
			modelCatalog.reset();
			setRemoteProviders({});
			// 登出：重置内存态为 null，读 atom 时回退到 localStorage 缓存(保留上次已知)。
			setSubscriptionStatus(null);
			return;
		}
		// force：登录是确定的变更时机，忽略 TTL 直接拉。
		// 401 时主进程返回 {}，会无条件覆盖旧的远程 providers，
		// 否则 ModelSelector 仍会展示已失效的线上模型。
		void modelCatalog.revalidate({ force: true, sources: ["remote"] });
		void window.astravia.subscription
			.getStatus()
			.then((result) => {
				// 拉取成功才覆盖；失败(status:null)保持内存态不变，UI 用 localStorage 缓存回退。
				if (result.status) setSubscriptionStatus(result.status);
			})
			.catch(console.error);
	}, [signedIn, setRemoteProviders, setSubscriptionStatus]);

	// SSE: connect while signed in, disconnect on logout
	useEffect(() => {
		if (!signedIn) return;
		sseClient.connect();
		const unsubState = sseClient.onStateChange(setSseState);
		return () => {
			unsubState();
		};
	}, [signedIn, sseClient, setSseState]);

	return { signedIn, user, logout };
}

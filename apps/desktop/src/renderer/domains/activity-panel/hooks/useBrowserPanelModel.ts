import type { BrowserPanelLabels } from "@astravia-org/theme-ui/activity";
import {
	browserUrlByWorkspaceAtom,
	getBrowserUrlForWorkspace,
	setBrowserUrlForWorkspaceAtom,
} from "@shared/store/atoms";
import { resolvedThemeAtom } from "@shared/store/ui-atoms";
import { useAtomValue, useSetAtom } from "jotai";
import { type FormEvent, type RefObject, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useActivityWorkspace } from "../registry/context";
import { browserThemeCss } from "../services/browser-theme-css";

/** 所有会话的内置浏览器共享一份持久 cookie/会话，登录一次到处复用。 */
const BROWSER_PARTITION = "persist:astravia-browser";

/** Electron <webview> 标签运行时方法的最小接口（仅声明本面板用到的）。 */
interface WebviewElement extends HTMLElement {
	canGoBack(): boolean;
	canGoForward(): boolean;
	goBack(): void;
	goForward(): void;
	reload(): void;
	stop(): void;
	loadURL(url: string): Promise<void>;
	getURL(): string;
	getWebContentsId(): number;
}

/** 把地址栏输入规整为可加载的 URL：已带协议直接用，否则补 https://，空则返回 null。 */
function normalizeUrl(input: string): string | null {
	const trimmed = input.trim();
	if (!trimmed) return null;
	if (/^[a-z]+:\/\//i.test(trimmed)) return trimmed;
	return `https://${trimmed}`;
}

export interface BrowserPanelModel {
	workspaceId: string;
	labels: BrowserPanelLabels;
	address: string;
	canBack: boolean;
	canForward: boolean;
	loading: boolean;
	failed: boolean;
	hasPage: boolean;
	currentUrl: string;
	partition: string;
	webviewRef: RefObject<WebviewElement | null>;
	onAddressChange: (value: string) => void;
	onAddressSubmit: (event: FormEvent) => void;
	onBack: () => void;
	onForward: () => void;
	onStop: () => void;
	onReload: () => void;
	onOpenExternal: () => void;
	onRetry: () => void;
}

export function useBrowserPanelModel(): BrowserPanelModel {
	const { t } = useTranslation("chat");
	const workspace = useActivityWorkspace();
	const workspaceId = workspace.id;
	const urlMap = useAtomValue(browserUrlByWorkspaceAtom);
	const targetUrl = getBrowserUrlForWorkspace(urlMap, workspaceId);
	const setWorkspaceUrl = useSetAtom(setBrowserUrlForWorkspaceAtom);

	const webviewRef = useRef<WebviewElement | null>(null);
	const readyRef = useRef(false);
	const pendingRef = useRef<string | null>(null);
	const [address, setAddress] = useState(targetUrl ?? "");
	const [currentUrl, setCurrentUrl] = useState(targetUrl ?? "");
	const [canBack, setCanBack] = useState(false);
	const [canForward, setCanForward] = useState(false);
	const [loading, setLoading] = useState(false);
	const [failed, setFailed] = useState(false);

	// 把宿主主题注入 guest：webview 是独立文档，宿主的 color-scheme 不会自动传进去，
	// 深色主题下滚动条等 UA 部件仍按浅色绘制。注入时显式传入当前主题，
	// 不靠 ref 默认值——切主题时要重新插一份，不能只在挂载时跑一次。
	const theme = useAtomValue(resolvedThemeAtom);
	// guest 重新加载（dom-ready）时事件绑定闭包里拿不到最新主题，经 ref 读取。
	const themeRef = useRef(theme);
	const injectedCssKeyRef = useRef<string | null>(null);
	const syncTheme = useCallback((mode: "light" | "dark"): void => {
		const el = webviewRef.current as
			| (HTMLWebViewElement & {
					insertCSS(css: string): Promise<string>;
					removeInsertedCSS(key: string): Promise<void>;
			  })
			| null;
		if (!el) return;
		void (async () => {
			try {
				const key = await el.insertCSS(browserThemeCss(mode));
				const stale = injectedCssKeyRef.current;
				injectedCssKeyRef.current = key;
				if (stale) await el.removeInsertedCSS(stale).catch(() => undefined);
			} catch {
				// guest 尚未就绪或正在销毁：等下一次 dom-ready / 主题切换再注入。
			}
		})();
	}, []);
	useEffect(() => {
		themeRef.current = theme;
		syncTheme(theme);
	}, [syncTheme, theme]);

	useEffect(() => {
		const el = webviewRef.current;
		if (!el) return;
		const syncNav = (): void => {
			setCanBack(el.canGoBack());
			setCanForward(el.canGoForward());
		};
		const onStart = (): void => {
			setLoading(true);
			setFailed(false);
		};
		const onStop = (): void => {
			setLoading(false);
			syncNav();
		};
		const onReady = (): void => {
			readyRef.current = true;
			const pending = pendingRef.current;
			pendingRef.current = null;
			if (pending && el.getURL() !== pending) void el.loadURL(pending).catch(() => setFailed(true));
			// guest 每次重新加载都会丢掉注入的样式表，dom-ready 时补一次宿主主题。
			void syncTheme(themeRef.current);
		};
		const onNavigate = (event: Event): void => {
			const { url } = event as unknown as { url: string };
			// about:blank 是为挂载 guest 而设的占位初始页，不当作真实页面回写。
			if (url === "about:blank") return;
			setCurrentUrl(url);
			setAddress(url);
			syncNav();
			setWorkspaceUrl({ workspaceId, url });
		};
		const onInPage = (event: Event): void => {
			const ev = event as unknown as { url: string; isMainFrame: boolean };
			if (!ev.isMainFrame || ev.url === "about:blank") return;
			setCurrentUrl(ev.url);
			setAddress(ev.url);
			syncNav();
			setWorkspaceUrl({ workspaceId, url: ev.url });
		};
		const onFail = (event: Event): void => {
			// errorCode -3 (ABORTED) 多因重定向/手动停止，非真实失败，忽略。
			const ev = event as unknown as { errorCode: number; isMainFrame: boolean };
			if (ev.isMainFrame && ev.errorCode !== -3) {
				setLoading(false);
				setFailed(true);
			}
		};
		el.addEventListener("did-start-loading", onStart);
		el.addEventListener("did-stop-loading", onStop);
		el.addEventListener("dom-ready", onReady);
		el.addEventListener("did-navigate", onNavigate);
		el.addEventListener("did-navigate-in-page", onInPage);
		el.addEventListener("did-fail-load", onFail);
		return () => {
			el.removeEventListener("did-start-loading", onStart);
			el.removeEventListener("did-stop-loading", onStop);
			el.removeEventListener("dom-ready", onReady);
			el.removeEventListener("did-navigate", onNavigate);
			el.removeEventListener("did-navigate-in-page", onInPage);
			el.removeEventListener("did-fail-load", onFail);
		};
	}, [syncTheme, workspaceId, setWorkspaceUrl]);

	// 外部 targetUrl 变化（点会话链接 / 地址栏导航）→ 与当前页不同则加载；未就绪先挂起。
	useEffect(() => {
		const el = webviewRef.current;
		if (!el || !targetUrl) return;
		if (!readyRef.current) {
			pendingRef.current = targetUrl;
			return;
		}
		if (el.getURL() !== targetUrl) void el.loadURL(targetUrl).catch(() => setFailed(true));
	}, [targetUrl]);

	const navigate = useCallback(
		(raw: string) => {
			const url = normalizeUrl(raw);
			if (!url) return;
			setWorkspaceUrl({ workspaceId, url });
		},
		[workspaceId, setWorkspaceUrl],
	);

	const onAddressSubmit = useCallback(
		(event: FormEvent) => {
			event.preventDefault();
			navigate(address);
		},
		[address, navigate],
	);

	const retry = useCallback(() => {
		const el = webviewRef.current;
		if (!el) return;
		setFailed(false);
		el.reload();
	}, []);

	const openExternal = useCallback(() => {
		if (currentUrl) void window.astravia.auth.openExternal(currentUrl);
	}, [currentUrl]);

	const labels = useMemo(
		(): BrowserPanelLabels => ({
			noSession: t("browser.noSession"),
			back: t("browser.back"),
			forward: t("browser.forward"),
			stop: t("browser.stop"),
			reload: t("browser.reload"),
			addressPlaceholder: t("browser.addressPlaceholder"),
			openExternal: t("browser.openExternal"),
			empty: t("browser.empty"),
			loading: t("browser.loading"),
			failed: t("browser.failed"),
			retry: t("browser.retry"),
		}),
		[t],
	);

	return {
		workspaceId,
		labels,
		address,
		canBack,
		canForward,
		loading,
		failed,
		hasPage: currentUrl !== "" || targetUrl != null,
		currentUrl,
		partition: BROWSER_PARTITION,
		webviewRef,
		onAddressChange: setAddress,
		onAddressSubmit,
		onBack: () => webviewRef.current?.goBack(),
		onForward: () => webviewRef.current?.goForward(),
		onStop: () => webviewRef.current?.stop(),
		onReload: () => webviewRef.current?.reload(),
		onOpenExternal: openExternal,
		onRetry: retry,
	};
}

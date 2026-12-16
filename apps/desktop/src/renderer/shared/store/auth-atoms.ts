import type { SubscriptionStatus } from "@preload/api.js";
import { atom } from "jotai";
import { remoteProvidersAtom } from "./model-catalog-atoms";
import { sseClientAtom } from "./sse-atoms";

export interface AuthUser {
	id: number;
	username: string;
	nickname: string;
	phone?: string;
	email?: string;
	avatar: string;
}

// 迁移旧版本遗留的明文凭据；登录令牌只由主进程保存，渲染层只保留登录态。
localStorage.removeItem("astravia-auth-token");
localStorage.removeItem("astravia-refresh-token");

export const authSignedInAtom = atom<boolean>(false);
export const authUserAtom = atom<AuthUser | null>(null);
export const loginPopoverOpenAtom = atom<boolean>(false);
/** 打开登录卡片时希望落在哪个视图（账户页「注册账号」直接进注册）。 */
export const loginPopoverStartAtom = atom<"signin" | "register">("signin");

/**
 * 登出：清服务器侧状态（登录态 / user / 远程 providers / SSE），并委托主进程
 * 清理本地凭据、通知服务端吊销 refresh token。不中断正在运行的会话，
 * 也不清 selectedModel——用户可能正用本地模型离线工作，token 掉了完全不影响他们。
 * 套餐状态的重置由 cloud 模块按登录态统一处理。
 *
 * 放在 shared store 而不是 cloud 模块里，是为了让宿主 UI（设置菜单）能在
 * 不 import cloud 代码的前提下触发登出；lite 构建下 user 恒为 null，
 * 登出入口不渲染，本 atom 不可达。
 */
export const cloudLogoutAtom = atom(null, (get, set) => {
	set(authSignedInAtom, false);
	set(authUserAtom, null);
	set(remoteProvidersAtom, {});
	get(sseClientAtom).disconnect();
	void Promise.resolve(window.astravia?.auth?.logout()).catch((err: unknown) => {
		console.warn("[cloudLogout] logout failed:", err);
	});
});

// ─── Remote providers (from server) ───
// 定义在 model-catalog-atoms（叶子模块），这里转出以保持既有引用路径。

export { remoteProvidersAtom } from "./model-catalog-atoms";

// ─── Subscription status (Astravia Go 套餐， 离线回退) ───

const SUBSCRIPTION_CACHE_KEY = "astravia-subscription-flags";

interface CachedSubscriptionFlags {
	go_enabled: boolean;
}

/**
 * 读取上次已知的 go 启用标志。
 * 首次运行(无缓存)默认关，隐藏全部特殊待遇。
 */
function readCachedFlags(): CachedSubscriptionFlags {
	try {
		const raw = localStorage.getItem(SUBSCRIPTION_CACHE_KEY);
		if (!raw) return { go_enabled: false };
		const parsed = JSON.parse(raw) as Partial<CachedSubscriptionFlags>;
		return {
			go_enabled: parsed.go_enabled === true,
		};
	} catch {
		return { go_enabled: false };
	}
}

function persistFlags(flags: CachedSubscriptionFlags): void {
	try {
		localStorage.setItem(SUBSCRIPTION_CACHE_KEY, JSON.stringify(flags));
	} catch {
		// localStorage 不可用时忽略——内存中的 atom 仍然生效。
	}
}

// 内部基础 atom：初始为 null（未拉取过）。fetch 成功后 set 进来。
const subscriptionStatusBaseAtom = atom<SubscriptionStatus | null>(null);

/**
 * 套餐状态读写 atom。
 * - 读：返回当前内存状态；若尚未拉取(null)，回退到 localStorage 缓存的 go 标志构造的最小状态。
 * - 写：set SubscriptionStatus 时持久化 go 标志；set null 不动缓存(离线/失败时仍用上次已知)。
 */
export const subscriptionStatusAtom = atom<SubscriptionStatus, [SubscriptionStatus | null], void>(
	(get): SubscriptionStatus => {
		const current = get(subscriptionStatusBaseAtom);
		if (current) return current;
		const cached = readCachedFlags();
		return {
			active: false,
			go_enabled: cached.go_enabled,
		};
	},
	(_get, set, next) => {
		set(subscriptionStatusBaseAtom, next);
		if (next) {
			persistFlags({ go_enabled: next.go_enabled });
		}
	},
);

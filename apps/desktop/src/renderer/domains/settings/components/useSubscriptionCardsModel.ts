import { createWebHandoff } from "@shared/lib/api";
import type { ResetCountdown } from "@shared/lib/subscription-format";
import { formatExpiry, getResetCountdown, WINDOW_LABEL_KEYS } from "@shared/lib/subscription-format";
import { remoteProvidersAtom, subscriptionStatusAtom } from "@shared/store/atoms";
import { modelCatalog } from "@shared/store/model-catalog";
import { showToast } from "@shared/store/toast-atoms";
import { useAtom, useAtomValue } from "jotai";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { recordSettingsUsage } from "./recordSettingsUsage";

export type ModelCost = { cacheRead: number; cacheWrite: number; input: number; output: number };
export type RemoteModel = {
	api?: string;
	contextWindow?: number;
	id: string;
	input?: string[];
	maxTokens?: number;
	multiplier?: ModelCost;
	name?: string;
	reasoning?: boolean;
	tags?: string[];
};
export type RemoteProvider = { api?: string; baseUrl?: string; icon?: string; models?: RemoteModel[] };

export interface SubscriptionWindowViewModel {
	consumed: number;
	kind: string;
	label: string;
	limit: number;
	/** 已本地化的重置倒计时文案（超过一天按「天+小时」计，不再堆几百小时），空串则不展示 */
	resetLabel: string;
}

export interface SubscriptionCardsModel {
	actions: {
		refresh: () => Promise<void>;
		/** 用一次性交接码打开 SaaS 套餐升级页（选择真实套餐与支付渠道） */
		upgrade?: () => void;
	};
	expiry: string | null;
	goProvider: RemoteProvider | undefined;
	labels: {
		expiryDate: (date: string) => string;
		freeModel: string;
		modelMultiplier: (value: string) => string;
		refresh: string;
		refreshing: string;
		thinking: string;
		unlimitedQuota: string;
		updated: string;
		upgrade?: string;
		vision: string;
	};
	refreshing: boolean;
	showGoCard: boolean;
	windows: SubscriptionWindowViewModel[];
}

export function formatMultiplier(n: number): string {
	return Number.isInteger(n) ? String(n) : String(Number(n.toFixed(2)));
}

export function formatWindowReset(resetAt: string, now: number): ResetCountdown | null {
	return getResetCountdown(resetAt, now);
}

export function useSubscriptionCardsModel(): SubscriptionCardsModel {
	const { t } = useTranslation("settings");
	const remoteProviders = useAtomValue(remoteProvidersAtom);
	const [subscriptionStatus, setSubscriptionStatus] = useAtom(subscriptionStatusAtom);
	const [refreshing, setRefreshing] = useState(false);
	const [now, setNow] = useState(() => Date.now());

	const handleRefreshRemote = useCallback(async () => {
		setRefreshing(true);
		try {
			const [, sub] = await Promise.all([
				modelCatalog.revalidate({ force: true, sources: ["remote"] }),
				window.astravia.subscription.getStatus(),
			]);
			if (sub.status) setSubscriptionStatus(sub.status);
			recordSettingsUsage({ tab: "subscription", action: "refreshed", target: "status" });
		} catch {
			// 刷新失败时保留现有展示。
		} finally {
			setRefreshing(false);
		}
	}, [setSubscriptionStatus]);

	useEffect(() => {
		void window.astravia.subscription
			.getStatus()
			.then((sub) => {
				if (sub.status) setSubscriptionStatus(sub.status);
			})
			.catch(() => {});
	}, [setSubscriptionStatus]);

	useEffect(() => {
		const timer = setInterval(() => setNow(Date.now()), 60000);
		return () => clearInterval(timer);
	}, []);

	const remoteEntries = Object.entries(remoteProviders as Record<string, RemoteProvider>);
	const goProvider = remoteEntries.find(([name]) => name === "astravia-go")?.[1];
	const showGoCard = subscriptionStatus.active && subscriptionStatus.go_enabled;

	const labels = useMemo(
		() => ({
			expiryDate: (date: string) => t("expiryDate", { date }),
			freeModel: t("freeModel"),
			modelMultiplier: (value: string) => t("modelMultiplier", { value }),
			refresh: t("refresh"),
			refreshing: t("refreshing"),
			thinking: t("thinking"),
			unlimitedQuota: t("unlimitedQuota"),
			updated: t("updated"),
			upgrade: t("upgradePlan"),
			vision: t("vision"),
		}),
		[t],
	);

	const windows = useMemo<SubscriptionWindowViewModel[]>(
		() =>
			(subscriptionStatus.windows ?? []).map((windowInfo) => {
				const countdown = getResetCountdown(windowInfo.reset_at, now);
				return {
					consumed: windowInfo.consumed,
					kind: windowInfo.kind,
					label: t(WINDOW_LABEL_KEYS[windowInfo.kind]),
					limit: windowInfo.limit,
					resetLabel: countdown ? t(countdown.key, countdown.params ?? {}) : "",
				};
			}),
		[subscriptionStatus.windows, now, t],
	);

	const upgradeInFlight = useRef(false);
	const handleUpgrade = useCallback(() => {
		if (upgradeInFlight.current) return;
		upgradeInFlight.current = true;
		// desktop 不内嵌收银台：向当前企业后台申请一次性交接码，再用系统浏览器打开 SaaS 升级页。
		recordSettingsUsage({ tab: "subscription", action: "selected", target: "upgrade-saas-page" });
		void createWebHandoff()
			.then((handoff) => window.astravia.shell.openExternal(handoff.url))
			.catch((error: unknown) => {
				console.error("[SubscriptionCards] upgrade handoff failed", error);
				showToast({ variant: "error", message: t("upgradeOpenFailed") });
			})
			.finally(() => {
				upgradeInFlight.current = false;
			});
	}, [t]);

	return {
		actions: {
			refresh: handleRefreshRemote,
			upgrade: handleUpgrade,
		},
		expiry: formatExpiry(subscriptionStatus.expires_at),
		goProvider,
		labels,
		refreshing,
		showGoCard,
		windows,
	};
}

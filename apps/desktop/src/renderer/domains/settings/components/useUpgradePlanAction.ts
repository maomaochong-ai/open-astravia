import { showToast } from "@shared/store/toast-atoms";
import { useCallback, useRef } from "react";
import { useTranslation } from "react-i18next";
import { createWebHandoff } from "../services/upgrade-handoff";
import { recordSettingsUsage } from "./recordSettingsUsage";

/** 升级套餐入口：申请一次性交接码后在系统浏览器打开 SaaS 升级页。 */
export function useUpgradePlanAction(): () => void {
	const { t } = useTranslation("settings");
	const upgradeInFlight = useRef(false);
	return useCallback(() => {
		if (upgradeInFlight.current) return;
		upgradeInFlight.current = true;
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
}

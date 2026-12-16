import { updateProfile } from "@shared/lib/api";
import {
	authSignedInAtom,
	authUserAtom,
	cloudLogoutAtom,
	loginPopoverOpenAtom,
	loginPopoverStartAtom,
	subscriptionStatusAtom,
} from "@shared/store/auth-atoms";
import { useAtom, useAtomValue, useSetAtom } from "jotai";
import { useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { recordSettingsUsage } from "./recordSettingsUsage";

export interface AccountSettingsModel {
	actions: {
		saveNickname: (nickname: string) => Promise<{ error?: string; ok: boolean }>;
		/** 未登录时的登录入口：打开左下角的授权登录浮层（侧栏设置不再承载它）。 */
		login: () => void;
		/** 未登录时的注册入口：打开同一张卡片并直接落在注册视图。 */
		register: () => void;
		/**
		 * 退出登录：清本地凭据并向服务端注销 refresh token（见 cloudLogoutAtom）。
		 *
		 * 入口在页头顶栏的按钮组里（与搜索按钮同款），账户页底部不再重复放一个。
		 */
		logout: () => void;
	};
	badge?: {
		color: string;
		text: string;
		title: string;
	};
	displayName?: string;
	labels: {
		cancel: string;
		editNickname: string;
		enterNickname: string;
		login: string;
		register: string;
		/** 未登录卡片里的一句话：说明登录能带来什么，而不是只说「请先登录」。 */
		loginHint: string;
		logout: string;
		/** 登出按钮旁边的一句解释：退出后会发生什么。 */
		logoutHint: string;
		pleaseLogin: string;
		save: string;
		saving: string;
	};
	user?: {
		avatar?: string | null;
		email?: string | null;
		nickname?: string | null;
		username: string;
	};
}

export function useAccountSettingsModel(): AccountSettingsModel {
	const { t } = useTranslation("settings");
	const signedIn = useAtomValue(authSignedInAtom);
	const [user, setUser] = useAtom(authUserAtom);
	const subscription = useAtomValue(subscriptionStatusAtom);
	const setLoginOpen = useSetAtom(loginPopoverOpenAtom);
	const setLoginStartView = useSetAtom(loginPopoverStartAtom);
	const logout = useSetAtom(cloudLogoutAtom);

	const saveNickname = useCallback(
		async (nickname: string): Promise<{ error?: string; ok: boolean }> => {
			const nextNickname = nickname.trim();
			if (!signedIn || !nextNickname) return { ok: false };
			try {
				const updated = await updateProfile({ nickname: nextNickname });
				setUser((prev) => (prev ? { ...prev, nickname: updated.nickname } : prev));
				recordSettingsUsage({ tab: "account", action: "saved", target: "nickname" });
				return { ok: true };
			} catch (error) {
				return { error: error instanceof Error ? error.message : t("saveFailed"), ok: false };
			}
		},
		[signedIn, setUser, t],
	);

	const badge =
		subscription.go_enabled && subscription.badge_text
			? {
					color: subscription.badge_color || "var(--primary)",
					text: subscription.badge_text,
					title: subscription.tier_name || "Astravia Go",
				}
			: undefined;

	const labels = useMemo(
		() => ({
			cancel: t("cancel"),
			editNickname: t("editNickname"),
			enterNickname: t("enterNickname"),
			login: t("loginAction"),
			register: t("registerAction"),
			loginHint: t("loginHint"),
			logout: t("logoutAction"),
			logoutHint: t("logoutHint"),
			pleaseLogin: t("pleaseLogin"),
			save: t("save"),
			saving: t("saving"),
		}),
		[t],
	);

	return {
		actions: {
			saveNickname,
			login: () => {
				setLoginStartView("signin");
				setLoginOpen(true);
			},
			register: () => {
				setLoginStartView("register");
				setLoginOpen(true);
			},
			logout: () => {
				recordSettingsUsage({ tab: "account", action: "changed", target: "logout" });
				logout();
			},
		},
		badge,
		displayName: user ? user.nickname || user.username : undefined,
		labels,
		user: user
			? {
					avatar: user.avatar,
					email: user.email,
					nickname: user.nickname,
					username: user.username,
				}
			: undefined,
	};
}

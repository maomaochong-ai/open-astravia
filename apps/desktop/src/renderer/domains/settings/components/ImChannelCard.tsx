import { useTranslation } from "react-i18next";
import type { ImTransportStatus } from "@preload/api";
import { ImChannelCardView, type ImChannelCardIcon, type ImStatusBadgeStatus } from "@astravia-org/theme-ui/settings";

const STATUS_LABEL: Record<ImTransportStatus, string> = {
	offline: "imbStatusOffline",
	connecting: "imbStatusConnecting",
	online: "imbStatusOnline",
	error: "imbStatusError",
	awaiting_bind: "imbStatusAwaitingBind",
};

export function ImChannelCard({
	name,
	subtitle,
	icon,
	configured,
	isActive,
	transportStatus,
	allowlistEmpty,
	configureLabel,
	onConfigure,
	onActivate,
}: {
	name: string;
	subtitle: string;
	icon: ImChannelCardIcon;
	configured: boolean;
	isActive: boolean;
	transportStatus: ImTransportStatus;
	/** 渠道已启用但白名单为空：所有入站消息都会被拒绝。 */
	allowlistEmpty?: boolean;
	configureLabel: string;
	onConfigure: () => void;
	onActivate?: () => void;
}): JSX.Element {
	const { t } = useTranslation("settings");
	const effectiveStatus: ImTransportStatus = isActive ? transportStatus : "offline";

	return (
		<div className="grid gap-1.5">
		<ImChannelCardView
			name={name}
			subtitle={subtitle}
			icon={icon}
			configured={configured}
			isActive={isActive}
			effectiveStatus={effectiveStatus as ImStatusBadgeStatus}
			onConfigure={onConfigure}
			onActivate={onActivate}
			labels={{
				channelActive: t("channelActive"),
				channelConfigured: t("channelConfigured"),
				channelNotAssociated: t("channelNotAssociated"),
				activateChannelTitle: t("activateChannelTitle"),
				configureLabel,
				statusLabel: t(STATUS_LABEL[effectiveStatus] as "imbStatusOffline"),
			}}
		/>
		{allowlistEmpty && (
			<p className="flex items-start gap-1.5 rounded-lg border border-amber-500/30 bg-amber-500/15 px-2 py-1 text-[11px] text-amber-400">
				<span className="icon-[mdi--shield-alert-outline] mt-0.5 h-3.5 w-3.5 shrink-0" />
				<span>{t("imAccessEmptyWarning")}</span>
			</p>
		)}
		</div>
	);
}

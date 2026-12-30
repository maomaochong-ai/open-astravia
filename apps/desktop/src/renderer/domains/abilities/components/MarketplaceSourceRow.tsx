import type { MarketplaceSource, OpenMarketplaceSourceSnapshot } from "@preload/api";
import { Button, ButtonGroup, ButtonGroupItem, cn, Switch } from "@astravia-org/ui";
import { useState } from "react";
import { useTranslation } from "react-i18next";

type FailedStatusKey =
	| "abilities:sources.status.cached"
	| "abilities:sources.status.authRequired"
	| "abilities:sources.status.forbidden"
	| "abilities:sources.status.notFound"
	| "abilities:sources.status.rateLimited"
	| "abilities:sources.status.appOutdated"
	| "abilities:sources.status.failed";

function failedStatusKey(snapshot?: OpenMarketplaceSourceSnapshot): FailedStatusKey {
	// 版本过旧要盖过「正在显示缓存」：缓存能不能继续用是次要的，升级才是唯一出路。
	if (snapshot?.error === "app-outdated") return "abilities:sources.status.appOutdated";
	if (snapshot?.marketplaceVersion) return "abilities:sources.status.cached";
	switch (snapshot?.error) {
		case "auth-required":
			return "abilities:sources.status.authRequired";
		case "forbidden":
			return "abilities:sources.status.forbidden";
		case "not-found":
			return "abilities:sources.status.notFound";
		case "rate-limited":
			return "abilities:sources.status.rateLimited";
		default:
			return "abilities:sources.status.failed";
	}
}

/** 舞台里的一张来源卡片：上半是身份与启停，下半是自动更新与操作。内置来源不可停用或删除，但允许配置或清除访问凭据。 */
export function MarketplaceSourceRow({
	source,
	snapshot,
	failed,
	busy,
	onRefresh,
	onAutoUpdate,
	onToggle,
	onEdit,
	onRemove,
	onClearCredential,
}: {
	source: MarketplaceSource;
	snapshot?: OpenMarketplaceSourceSnapshot;
	failed: boolean;
	busy: boolean;
	onRefresh: () => void;
	onAutoUpdate: (enabled: boolean) => void;
	onToggle: (enabled: boolean) => void;
	onEdit: () => void;
	onRemove: () => void;
	onClearCredential: () => void;
}): JSX.Element {
	const { t } = useTranslation(["abilities", "common"]);
	const [confirmingRemove, setConfirmingRemove] = useState(false);

	const actions = [
		{
			key: "refresh",
			icon: "icon-[solar--refresh-linear]",
			label: t("abilities:sources.actions.refresh", { name: source.name }),
			disabled: !source.enabled,
			onClick: onRefresh,
		},
		...(source.credentialConfigured
			? [
					{
						key: "clear-credential",
						icon: "icon-[solar--key-minimalistic-square-linear]",
						label: t("abilities:sources.actions.clearCredential"),
						onClick: onClearCredential,
					},
				]
			: []),
		...(source.builtin
			? source.credentialConfigured
				? []
				: [
						{
							key: "configure-credential",
							icon: "icon-[solar--key-minimalistic-square-linear]",
							label: t("abilities:sources.actions.configureCredential"),
							onClick: onEdit,
						},
					]
			: [
					{
						key: "edit",
						icon: "icon-[solar--pen-2-linear]",
						label: t("abilities:sources.actions.edit"),
						onClick: onEdit,
					},
					{
						key: "remove",
						icon: "icon-[solar--trash-bin-trash-linear]",
						label: t("abilities:sources.actions.remove"),
						destructive: true,
						onClick: () => setConfirmingRemove(true),
					},
				]),
	];

	return (
		// 与其它舞台的卡片同一档底色：浅色下舞台背景与 card 几乎同亮，要深一档才看得出轮廓。
		<li className="flex items-start gap-3 rounded-xl bg-muted px-4 py-3.5 dark:bg-card">
			<span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-background text-muted-foreground">
				<span aria-hidden className="icon-[mdi--github] size-5" />
			</span>
			<div className="min-w-0 flex-1">
				<div className="flex items-start gap-3">
					<div className="min-w-0 flex-1">
						<div className="flex items-center gap-1.5">
							<span className="truncate text-[13px] font-medium text-foreground">{source.name}</span>
							{source.builtin && (
								<span className="shrink-0 rounded-md bg-background px-1.5 py-0.5 text-[10px] text-muted-foreground">
									{t("abilities:sources.builtinBadge")}
								</span>
							)}
						</div>
						<p className="mt-0.5 truncate text-[12px] text-muted-foreground">
							{source.repository.replace("https://github.com/", "")} · {source.ref}
						</p>
						<p
							role="status"
							className={cn(
								"mt-0.5 text-[12px] leading-relaxed",
								source.enabled && failed ? "text-destructive" : "text-muted-foreground/70",
							)}
						>
							{!source.enabled
								? t("abilities:sources.status.disabled")
								: failed
									? t(failedStatusKey(snapshot), { version: snapshot?.requiredAppVersion })
									: snapshot?.marketplaceVersion
										? t("abilities:sources.status.ready", { version: snapshot.marketplaceVersion })
										: t("abilities:sources.status.pending")}
						</p>
						{source.credentialConfigured && (
							<p className="mt-0.5 text-[12px] text-muted-foreground/70">
								{t("abilities:sources.credentialConfigured")}
							</p>
						)}
					</div>
					{source.builtin && !source.community ? (
						<span
							className="icon-[solar--lock-keyhole-minimalistic-linear] mt-0.5 size-4 shrink-0 text-muted-foreground/60"
							role="img"
							aria-label={t("abilities:sources.lockedHint")}
							title={t("abilities:sources.lockedHint")}
						/>
					) : (
						<Switch
							size="sm"
							className="mt-0.5 shrink-0"
							checked={source.enabled}
							disabled={busy}
							aria-label={t("abilities:sources.actions.toggle")}
							onCheckedChange={onToggle}
						/>
					)}
				</div>
				<div className="mt-2.5 flex min-h-8 items-center justify-between gap-3">
					<label className="flex items-center gap-2 text-[12px] text-muted-foreground">
						<Switch size="sm" checked={source.autoUpdate} disabled={busy} onCheckedChange={onAutoUpdate} />
						{t("abilities:sources.actions.autoUpdate")}
					</label>
					{confirmingRemove ? (
						<div className="flex shrink-0 items-center gap-1.5">
							<Button size="sm" variant="ghost" disabled={busy} onClick={() => setConfirmingRemove(false)}>
								{t("common:actions.cancel")}
							</Button>
							<Button size="sm" variant="destructive" disabled={busy} onClick={onRemove}>
								{t("abilities:sources.actions.confirmRemove")}
							</Button>
						</div>
					) : (
						<ButtonGroup blur={false} shape="square" variant="flat" className="shrink-0">
							{actions.map((action) => (
								<ButtonGroupItem
									key={action.key}
									icon={<span aria-hidden className={cn(action.icon, "size-3.5")} />}
									title={action.label}
									aria-label={action.label}
									disabled={busy || action.disabled}
									className={action.destructive ? "hover:text-destructive" : undefined}
									onClick={action.onClick}
								/>
							))}
						</ButtonGroup>
					)}
				</div>
			</div>
		</li>
	);
}

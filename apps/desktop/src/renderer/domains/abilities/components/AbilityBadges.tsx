import { cn } from "@astravia-org/ui";
import { useTranslation } from "react-i18next";
import { ABILITY_TYPE_ICON, ABILITY_TYPE_LABEL_KEY } from "../lib/ability-presentation";
import type { AbilityItem, CommunityTrust } from "../types";

export function AbilityTypeBadge({ item, className }: { item: AbilityItem; className?: string }): JSX.Element {
	const { t } = useTranslation("abilities");
	return (
		<span
			className={cn(
				"inline-flex shrink-0 items-center gap-1 rounded-full bg-accent/60 px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground/80",
				className,
			)}
		>
			<span className={cn("h-3 w-3", ABILITY_TYPE_ICON[item.type])} />
			{t(ABILITY_TYPE_LABEL_KEY[item.type])}
		</span>
	);
}

function CommunityTrustBadge({ trust }: { trust: Exclude<CommunityTrust, "official"> }): JSX.Element {
	const { t } = useTranslation("abilities");
	return (
		<span
			title={t(`community.trustHint.${trust}`)}
			className={cn(
				"inline-flex shrink-0 items-center text-[10px]",
				// 社区里大多数都未审核，逐张用警告色等于满屏报警；启用前会单独说明风险。
				trust === "unreviewed"
					? "text-muted-foreground/70"
					: "rounded-full bg-primary/10 px-1.5 py-0.5 font-medium text-primary",
			)}
		>
			{t(`community.trust.${trust}`)}
		</span>
	);
}

/** 只呈现需要用户处理的状态与社区条目的可信标记；其余来源由分组与详情页来源信息表达。 */
export function AbilityStatusBadges({ item }: { item: AbilityItem }): JSX.Element {
	const { t } = useTranslation("abilities");
	const isPreset =
		item.isBuiltin ||
		item.catalogSource.kind === "builtin" ||
		(item.type === "skill" && item.skillProvenance?.kind === "builtin");
	return (
		<>
			{isPreset && (
				<span className="inline-flex shrink-0 items-center rounded-full bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
					{t("status.builtin")}
				</span>
			)}
			{item.type === "plugin" && item.communityTrust && item.communityTrust !== "official" ? (
				<CommunityTrustBadge trust={item.communityTrust} />
			) : null}
			{item.type === "plugin" && item.blocked ? (
				<span className="inline-flex shrink-0 items-center rounded-full bg-destructive/15 px-1.5 py-0.5 text-[10px] font-medium text-destructive">
					{t("status.blocked")}
				</span>
			) : null}
			{item.sameNameIds?.length ? (
				<span className="inline-flex shrink-0 items-center rounded-full bg-primary/10 px-1.5 py-0.5 text-[10px] font-medium text-primary">
					{t("status.sameName", { count: item.sameNameIds.length })}
				</span>
			) : null}
			{item.installed && !item.enabled && (
				<span className="inline-flex shrink-0 items-center rounded-full bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
					{t("status.disabled")}
				</span>
			)}
			{item.setupRequired && (
				<span className="inline-flex shrink-0 items-center rounded-full bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-400">
					{t("status.setupRequired")}
				</span>
			)}
			{item.needsUpdate && (
				<span className="inline-flex shrink-0 items-center rounded-full bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-400">
					{t("status.updateAvailable")}
				</span>
			)}
		</>
	);
}

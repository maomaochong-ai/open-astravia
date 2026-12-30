import { cn } from "@astravia-org/ui";
import { useTranslation } from "react-i18next";
import { PLUGIN_PERMISSION_LABEL_KEYS, pluginSourceLabelKey } from "../../lib/plugin-permission-labels";
import type { PluginAbility } from "../../types";
import { DETAIL_LABEL } from "./ability-detail-surface";
import { PluginConnectionsSection } from "./PluginConnectionsSection";
import { PluginContributionsSection } from "./PluginContributionsSection";
import { PluginFileGrantsSection } from "./PluginFileGrantsSection";
import { PluginSchedulesSection } from "./PluginSchedulesSection";

/**
 * plugin 专属区块：版本来源、内聚成员与权限清单（只读）。
 * 权限与可运行指令的统一配置放在「权限配置」舞台；系统插件权限自动授予、不可改。
 */
export function PluginAbilitySection({ item }: { item: PluginAbility }): JSX.Element | null {
	const { t } = useTranslation("abilities");
	const plugin = item.plugin;
	const isSystem = plugin?.source === "system";

	const contributions = item.market?.config.contributions;
	const hasContributions = Boolean(contributions?.mcp_servers?.length || contributions?.skills?.length);

	if (item.permissions.length === 0 && !hasContributions && !plugin) return null;

	return (
		<section className="flex flex-col gap-8">
			{plugin ? (
				<div className="flex flex-wrap gap-x-8 gap-y-2 text-[12px]">
					<div>
						<div className="text-[11px] text-muted-foreground/60">{t("plugin.currentVersion")}</div>
						<div className="mt-1 font-medium tabular-nums text-foreground">{plugin.activeVersion}</div>
					</div>
					<div>
						<div className="text-[11px] text-muted-foreground/60">{t("plugin.source.label")}</div>
						<div className="mt-1 font-medium text-foreground">{t(pluginSourceLabelKey(plugin.source))}</div>
					</div>
				</div>
			) : null}

			<PluginContributionsSection item={item} />
			{plugin ? <PluginConnectionsSection pluginId={plugin.id} /> : null}
			{plugin ? <PluginSchedulesSection pluginId={plugin.id} /> : null}
			{plugin ? <PluginFileGrantsSection pluginId={plugin.id} /> : null}

			<div>
				<div className={cn("mb-2.5 flex items-baseline gap-2", DETAIL_LABEL)}>
					{t("plugin.permissions")}
					{isSystem ? (
						<span className="text-[11px] font-normal text-muted-foreground">
							{t("plugin.permissionsSystemHint")}
						</span>
					) : null}
				</div>
				{/* 这里只保留可扫描的清单；开关与说明在「权限配置」舞台里。 */}
				{item.permissions.length > 0 ? (
					<div className="grid grid-cols-[repeat(auto-fill,minmax(180px,1fr))] gap-x-4 gap-y-2">
						{item.permissions.map((permission) => (
							<div key={permission} className="flex items-center gap-1.5 text-[12px] text-muted-foreground">
								<span className="icon-[solar--shield-check-linear] h-3.5 w-3.5 shrink-0 text-muted-foreground/60" />
								<span className="min-w-0 flex-1 truncate">
									{t(PLUGIN_PERMISSION_LABEL_KEYS[permission])}
								</span>
							</div>
						))}
					</div>
				) : (
					<div className="text-[12px] text-muted-foreground">{t("plugin.noPermissions")}</div>
				)}
			</div>
		</section>
	);
}

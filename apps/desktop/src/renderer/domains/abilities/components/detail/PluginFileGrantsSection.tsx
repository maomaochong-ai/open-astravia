import { showToast } from "@shared/store/toast-atoms";
import type { PluginFsGrant } from "@astravia-org/plugin-sdk";
import { Button, cn } from "@astravia-org/ui";
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { DETAIL_LABEL } from "./ability-detail-surface";

/** 用户在系统选择框里授给这个插件的位置；没有授过就不占地方。 */
export function PluginFileGrantsSection({ pluginId }: { pluginId: string }): JSX.Element | null {
	const { t } = useTranslation("abilities");
	const [grants, setGrants] = useState<readonly PluginFsGrant[]>([]);

	useEffect(() => {
		let cancelled = false;
		const load = () => {
			void window.astravia.pluginHost.manage
				.listFileGrants(pluginId)
				.then((next) => {
					if (!cancelled) setGrants(next);
				})
				.catch((error: unknown) => console.warn("Plugin file grants load failed", error));
		};
		load();
		const unsubscribe = window.astravia.pluginHost.onFileGrantsChanged((event) => {
			if (event.pluginId === pluginId) load();
		});
		return () => {
			cancelled = true;
			unsubscribe();
		};
	}, [pluginId]);

	const revoke = useCallback(
		(grant: PluginFsGrant) => {
			void window.astravia.pluginHost.manage.revokeFileGrant(pluginId, grant.grantId).catch((error: unknown) => {
				console.warn("Plugin file grant revoke failed", error);
				showToast({ variant: "error", message: t("plugin.fileGrants.revokeFailed") });
			});
		},
		[pluginId, t],
	);

	if (grants.length === 0) return null;

	return (
		<div>
			<div className={cn("mb-1.5", DETAIL_LABEL)}>
				{t("plugin.fileGrants.title")}
			</div>
			{grants.map((grant) => (
				<div key={grant.grantId} className="flex items-center gap-2.5 py-1.5">
					<span
						aria-hidden="true"
						className={
							grant.kind === "directory"
								? "icon-[solar--folder-linear] h-4 w-4 shrink-0 text-muted-foreground"
								: "icon-[solar--file-linear] h-4 w-4 shrink-0 text-muted-foreground"
						}
					/>
					<div className="min-w-0 flex-1">
						<div className="truncate text-[12px] font-medium text-foreground">{grant.name}</div>
						<div className="truncate text-[11px] text-muted-foreground" title={grant.path}>
							{t(`plugin.fileGrants.${grant.access}`)}
							{grant.available ? "" : ` · ${t("plugin.fileGrants.unavailable")}`} · {grant.path}
						</div>
					</div>
					<Button
						variant="ghost"
						size="sm"
						aria-label={t("plugin.fileGrants.revokeLabel", { name: grant.name })}
						onClick={() => revoke(grant)}
					>
						{t("plugin.fileGrants.revoke")}
					</Button>
				</div>
			))}
		</div>
	);
}

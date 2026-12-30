import { showToast } from "@shared/store/toast-atoms";
import type { PluginConnectionStatus } from "@astravia-org/plugin-sdk";
import { Button, cn } from "@astravia-org/ui";
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { DETAIL_LABEL } from "./ability-detail-surface";

/** 用户通过这个插件连接的账号；没连过就不占地方。 */
export function PluginConnectionsSection({ pluginId }: { pluginId: string }): JSX.Element | null {
	const { t } = useTranslation("abilities");
	const [connections, setConnections] = useState<readonly PluginConnectionStatus[]>([]);

	useEffect(() => {
		let cancelled = false;
		const load = () => {
			void window.astravia.pluginHost.manage
				.listConnections(pluginId)
				.then((next) => {
					if (!cancelled) setConnections(next);
				})
				.catch((error: unknown) => console.warn("Plugin connections load failed", error));
		};
		load();
		const unsubscribe = window.astravia.pluginHost.onConnectionChanged((event) => {
			if (event.pluginId === pluginId) load();
		});
		return () => {
			cancelled = true;
			unsubscribe();
		};
	}, [pluginId]);

	const disconnect = useCallback(
		(connection: PluginConnectionStatus) => {
			void window.astravia.pluginHost.manage
				.disconnect(pluginId, connection.providerId)
				.catch((error: unknown) => {
					console.warn("Plugin connection removal failed", error);
					showToast({ variant: "error", message: t("plugin.connections.disconnectFailed") });
				});
		},
		[pluginId, t],
	);

	if (connections.length === 0) return null;

	return (
		<div>
			<div className={cn("mb-1.5", DETAIL_LABEL)}>
				{t("plugin.connections.title")}
			</div>
			{connections.map((connection) => (
				<div key={connection.providerId} className="flex items-center gap-2.5 py-1.5">
					<span
						aria-hidden="true"
						className="icon-[solar--user-circle-linear] h-4 w-4 shrink-0 text-muted-foreground"
					/>
					<div className="min-w-0 flex-1">
						<div className="truncate text-[12px] font-medium text-foreground">{connection.label}</div>
						<div className="truncate text-[11px] text-muted-foreground">
							{connection.needsReauth
								? t("plugin.connections.needsReauth")
								: (connection.account ?? t("plugin.connections.connected"))}
						</div>
					</div>
					<Button
						variant="ghost"
						size="sm"
						aria-label={t("plugin.connections.disconnectLabel", { name: connection.label })}
						onClick={() => disconnect(connection)}
					>
						{t("plugin.connections.disconnect")}
					</Button>
				</div>
			))}
		</div>
	);
}

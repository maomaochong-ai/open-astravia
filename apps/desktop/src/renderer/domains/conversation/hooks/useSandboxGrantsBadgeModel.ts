import type { RuntimeSandboxGrantInfo } from "@astravia/runtime-core";
import type { SandboxGrantsBadgeViewLabels, SandboxGrantViewItem } from "@astravia-org/theme-ui/chat";
import type { TFunction } from "i18next";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

const REFRESH_INTERVAL_MS = 4000;

function formatRelative(timestamp: number, now: number): string {
	const deltaSec = Math.max(0, Math.round((now - timestamp) / 1000));
	if (deltaSec < 60) return `${deltaSec} 秒前`;
	const min = Math.floor(deltaSec / 60);
	if (min < 60) return `${min} 分钟前`;
	const hr = Math.floor(min / 60);
	if (hr < 24) return `${hr} 小时前`;
	const day = Math.floor(hr / 24);
	return `${day} 天前`;
}

function formatAbsolute(timestamp: number): string {
	return new Date(timestamp).toLocaleString();
}

function capabilityLabel(cap: RuntimeSandboxGrantInfo["capability"], t: TFunction<"chat">): string {
	switch (cap) {
		case "file.read":
			return t("capability.read");
		case "file.write":
			return t("capability.write");
		case "network":
			return t("capability.network");
		case "unsandboxed":
			return t("capability.unsandboxed");
	}
}

/** 授权覆盖的范围：路径为根目录，不经沙箱为程序名，联网覆盖本会话所有命令。 */
function grantScopeLabel(grant: RuntimeSandboxGrantInfo, t: TFunction<"chat">): string {
	return grant.capability === "network" ? t("sandboxPermission.networkGrantScope") : grant.grantRoot;
}

export interface SandboxGrantsBadgeModel {
	count: number;
	open: boolean;
	grants: SandboxGrantViewItem[];
	labels: SandboxGrantsBadgeViewLabels;
	onOpenChange: (open: boolean) => void;
	onRevokeAll: () => void;
	onRevoke: (grantId: string) => void;
}

interface ScopedGrant {
	readonly runtimeId: string;
	readonly grant: RuntimeSandboxGrantInfo;
}

export function useSandboxGrantsBadgeModel(runtimeIds: readonly string[]): SandboxGrantsBadgeModel | null {
	const { t } = useTranslation("chat");
	const [grants, setGrants] = useState<ScopedGrant[]>([]);
	const [open, setOpen] = useState(false);
	const [now, setNow] = useState(() => Date.now());

	const refresh = useCallback(async () => {
		if (runtimeIds.length === 0) {
			setGrants([]);
			return;
		}
		try {
			const results = await Promise.allSettled(
				runtimeIds.map(async (runtimeId) => ({
					runtimeId,
					grants: await window.astravia.session.listSandboxGrants(runtimeId),
				})),
			);
			setGrants(
				results.flatMap((result) =>
					result.status === "fulfilled"
						? result.value.grants.map((grant) => ({ runtimeId: result.value.runtimeId, grant }))
						: [],
				),
			);
		} catch {
			// Ignore — IPC may be torn down during navigation.
		}
	}, [runtimeIds]);

	useEffect(() => {
		void refresh();
		const id = window.setInterval(() => {
			setNow(Date.now());
			void refresh();
		}, REFRESH_INTERVAL_MS);
		return () => window.clearInterval(id);
	}, [refresh]);

	useEffect(() => {
		if (!open) return;
		void refresh();
	}, [open, refresh]);

	const handleRevoke = useCallback(
		async (scopedGrantId: string) => {
			const scopedGrant = grants.find(({ runtimeId, grant }) => `${runtimeId}:${grant.id}` === scopedGrantId);
			if (!scopedGrant) return;
			await window.astravia.session.revokeSandboxGrant(scopedGrant.runtimeId, scopedGrant.grant.id);
			await refresh();
		},
		[grants, refresh],
	);

	const handleRevokeAll = useCallback(async () => {
		await Promise.all(runtimeIds.map((runtimeId) => window.astravia.session.revokeAllSandboxGrants(runtimeId)));
		await refresh();
	}, [runtimeIds, refresh]);

	const sortedGrants = useMemo(
		(): SandboxGrantViewItem[] =>
			grants
				.slice()
				.sort((a, b) => b.grant.createdAt - a.grant.createdAt)
				.map(({ runtimeId, grant }) => ({
					id: `${runtimeId}:${grant.id}`,
					capabilityLabel: capabilityLabel(grant.capability, t),
					toolName: grant.toolName,
					grantRoot: grantScopeLabel(grant, t),
					firstTarget: grant.firstTarget,
					relativeTime: formatRelative(grant.createdAt, now),
					absoluteTime: formatAbsolute(grant.createdAt),
				})),
		[grants, now, t],
	);

	const labels = useMemo(
		(): SandboxGrantsBadgeViewLabels => ({
			tooltip: t("sandboxGrantsBadge.tooltip"),
			title: t("sandboxGrantsBadge.title"),
			revokeAll: t("sandboxGrantsBadge.revokeAll"),
			revoke: t("sandboxGrantsBadge.revoke"),
			close: t("sandboxGrantsBadge.close"),
			scope: t("sandboxGrantsBadge.scope"),
			firstTarget: t("sandboxGrantsBadge.firstTarget"),
			grantedAt: t("sandboxGrantsBadge.grantedAt"),
			stageDescription: t("sandboxGrantsBadge.stageDescription"),
		}),
		[t],
	);

	if (runtimeIds.length === 0 || grants.length === 0) return null;

	return {
		count: grants.length,
		open,
		grants: sortedGrants,
		labels,
		onOpenChange: setOpen,
		onRevokeAll: () => void handleRevokeAll(),
		onRevoke: (grantId) => void handleRevoke(grantId),
	};
}

import type { PermissionKind, PermissionStatus, PermissionsSnapshot } from "@preload/api";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { SETTINGS_SECTION } from "../registry";

export interface PermissionItemModel {
	field: keyof PermissionsSnapshot;
	hideStatus?: boolean;
	icon: string;
	kind: PermissionKind;
	title: string;
}

export interface PermissionsSettingsModel {
	actions: {
		open: (kind: PermissionKind) => Promise<void>;
	};
	error: string | null;
	items: PermissionItemModel[];
	labels: {
		checkInSystemSettings: string;
		goToAuthorize: string;
		sectionSystem: string;
		status: Record<PermissionStatus, string>;
		subtitle: string;
		title: string;
	};
	snapshot: PermissionsSnapshot | null;
}

const ITEM_DEFS = [
	{
		kind: "full-disk-access",
		field: "fullDiskAccess",
		titleKey: "permFullDiskAccess",
		icon: "icon-[mdi--harddisk]",
	},
	{
		kind: "accessibility",
		field: "accessibility",
		titleKey: "permAccessibility",
		icon: "icon-[mdi--gesture-tap]",
	},
	{
		kind: "screen-recording",
		field: "screenRecording",
		titleKey: "permScreenRecording",
		icon: "icon-[mdi--monitor-screenshot]",
	},
	{
		kind: "notifications",
		field: "notifications",
		titleKey: "permNotifications",
		icon: "icon-[mdi--bell-outline]",
		hideStatus: true,
	},
] as const satisfies ReadonlyArray<{
	field: keyof PermissionsSnapshot;
	hideStatus?: boolean;
	icon: string;
	kind: PermissionKind;
	titleKey: string;
}>;

// 系统设置里的勾选不会派发任何事件，只能按间隔轮询；焦点事件并不总是触发。
const PERMISSION_POLL_MS = 1500;

export function usePermissionsSettingsModel(): PermissionsSettingsModel {
	const { t } = useTranslation("settings");
	const [snapshot, setSnapshot] = useState<PermissionsSnapshot | null>(null);
	const [error, setError] = useState<string | null>(null);

	useEffect(() => {
		let disposed = false;
		let inFlight = false;
		const refresh = async () => {
			if (disposed || inFlight) return;
			inFlight = true;
			try {
				const nextSnapshot = await window.astravia.permissions.checkAll();
				if (disposed) return;
				setSnapshot(nextSnapshot);
				setError(null);
			} catch (err) {
				if (disposed) return;
				setError(err instanceof Error ? err.message : String(err));
			} finally {
				inFlight = false;
			}
		};
		void refresh();
		const handler = () => {
			void refresh();
		};
		const onVisibility = () => {
			if (document.visibilityState === "visible") void refresh();
		};
		window.addEventListener("focus", handler);
		document.addEventListener("visibilitychange", onVisibility);
		const timer = window.setInterval(() => {
			if (document.visibilityState === "visible") void refresh();
		}, PERMISSION_POLL_MS);
		return () => {
			disposed = true;
			window.removeEventListener("focus", handler);
			document.removeEventListener("visibilitychange", onVisibility);
			window.clearInterval(timer);
		};
	}, []);

	const handleOpen = useCallback(async (kind: PermissionKind) => {
		try {
			await window.astravia.permissions.openPane(kind);
		} catch (err) {
			setError(err instanceof Error ? err.message : String(err));
		}
	}, []);

	const items = useMemo<PermissionItemModel[]>(
		() =>
			ITEM_DEFS.map((item) => ({
				kind: item.kind,
				field: item.field,
				title: t(item.titleKey),
				icon: item.icon,
				hideStatus: "hideStatus" in item ? item.hideStatus : undefined,
			})),
		[t],
	);

	const labels = useMemo(
		() => ({
			checkInSystemSettings: t("checkInSystemSettings"),
			goToAuthorize: t("goToAuthorize"),
			sectionSystem: t(SETTINGS_SECTION["permissions-system"].titleKey),
			status: {
				granted: t("granted"),
				denied: t("denied"),
				unknown: t("unknown"),
			},
			subtitle: t("permissionsDescription"),
			title: t("permissions"),
		}),
		[t],
	);

	return {
		actions: {
			open: handleOpen,
		},
		error,
		items,
		labels,
		snapshot,
	};
}

import { openSetupWizard } from "@domains/setup-wizard";
import type {
	BuiltinNotificationSoundId,
	DesktopNotificationPreferences,
	NotificationDeliveryScope,
	NotificationEventType,
} from "@preload/api";
import { playNotificationSound } from "@shared/audio/notification-sound-player";
import { useSandboxAvailability } from "@shared/hooks/useSandboxAvailability";
import {
	confirmDialogAtom,
	debugModeAtom,
	type LinkOpenTarget,
	linkOpenTargetAtom,
	type SessionExecutionMode,
	sessionExecutionModeAtom,
	setLinkOpenTargetAtom,
	workspacePathAtom,
} from "@shared/store/atoms";
import { diagnosticsExportDialogOpenAtom } from "@shared/store/diagnostics-export-atoms";
import { showToast } from "@shared/store/toast-atoms";
import { useAtom, useAtomValue, useSetAtom } from "jotai";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { DEFAULT_NOTIFICATION_PREFERENCES, DEFAULT_NOTIFICATION_SOUND_ID } from "@/shared/notification-preferences";
import { SETTINGS_SECTION } from "../registry";
import { recordSettingsUsage } from "./recordSettingsUsage";

export interface GeneralSettingsModel {
	actions: {
		changeExecutionMode: (mode: string) => Promise<void>;
		changeLinkOpenTarget: (target: LinkOpenTarget) => void;
		exportDiagnostics: () => Promise<void>;
		resetWorkspace: () => Promise<void>;
		selectWorkspace: () => Promise<void>;
		startAppGuide: () => void;
		toggleDebug: (checked: boolean) => void;
		toggleNotifications: (checked: boolean) => void;
		toggleSound: (enabled: boolean) => void;
		changeNotificationSystemScope: (scope: NotificationDeliveryScope) => void;
		changeNotificationSoundScope: (scope: NotificationDeliveryScope) => void;
		changeNotificationSoundVolume: (volume: number) => void;
		changeNotificationEventSystem: (event: NotificationEventType, enabled: boolean) => void;
		/** 一次选择同时用于三种事件，并立刻试听：选择器本身就是预览。 */
		changeNotificationSound: (soundId: BuiltinNotificationSoundId) => void;
	};
	debugMode: boolean;
	executionMode: SessionExecutionMode;
	linkOpenTarget: LinkOpenTarget;
	labels: GeneralSettingsLabels;
	notificationsEnabled: boolean;
	notificationPreferences: DesktopNotificationPreferences;
	notificationSoundId: BuiltinNotificationSoundId;
	/** 选择器正在播放的音；`key` 每次都换，重复点同一个音也会重新播。 */
	notificationSoundPlayback: NotificationSoundPlayback | null;
	sandboxUnavailableReason: string | null;
	workspacePath: string;
}

export interface NotificationSoundPlayback {
	soundId: BuiltinNotificationSoundId;
	key: number;
}

interface GeneralSettingsLabels {
	appVersion: string;
	debugMode: string;
	debugModeDescription: string;
	export: string;
	exportDiagnostics: string;
	exportDiagnosticsDescription: string;
	fullAccess: string;
	linkOpenTarget: string;
	linkOpenTargetDescription: string;
	linkOpenTargetBuiltin: string;
	linkOpenTargetSystem: string;
	reset: string;
	sandboxDescription: string;
	sandboxTitle: string;
	sections: {
		app: string;
		basics: string;
		developer: string;
		notifications: string;
	};
	startAppGuide: string;
	startAppGuideAction: string;
	startAppGuideDescription: string;
	systemNotifications: string;
	systemNotificationsDescription: string;
	notificationSound: string;
	notificationSoundDescription: string;
	notificationSystemTiming: string;
	notificationSoundTiming: string;
	notificationSoundVolume: string;
	notificationEvents: string;
	notificationEventCompleted: string;
	notificationEventFailed: string;
	notificationEventActionRequired: string;
	notificationSystemBanner: string;
	notificationSoundPicker: string;
	notificationSoundPickerDescription: string;
	notificationSoundPickerClose: string;
	notificationScopes: Record<NotificationDeliveryScope, string>;
	notificationSounds: Record<BuiltinNotificationSoundId, string>;
	notificationSoundDescriptions: Record<BuiltinNotificationSoundId, string>;
	title: string;
	useSandbox: string;
	workspaceDescription: string;
	workspaceTitle: string;
}

export function useGeneralSettingsModel(): GeneralSettingsModel {
	const { t } = useTranslation("settings");
	const [workspacePath, setWorkspacePath] = useAtom(workspacePathAtom);
	const [debugMode, setDebugMode] = useAtom(debugModeAtom);
	const [executionMode, setExecutionMode] = useAtom(sessionExecutionModeAtom);
	const linkOpenTarget = useAtomValue(linkOpenTargetAtom);
	const setLinkOpenTarget = useSetAtom(setLinkOpenTargetAtom);
	const setConfirmDialog = useSetAtom(confirmDialogAtom);
	const setDiagnosticsExportOpen = useSetAtom(diagnosticsExportDialogOpenAtom);
	// 沙盒可用性统一由共享 hook 判定：设置页与模型选择器不再各读一份快照。
	const { reason: sandboxUnavailableReason } = useSandboxAvailability();
	const [notificationsEnabled, setNotificationsEnabled] = useState(true);
	const [notificationPreferences, setNotificationPreferences] = useState(DEFAULT_NOTIFICATION_PREFERENCES);
	const [notificationSoundPlayback, setNotificationSoundPlayback] = useState<NotificationSoundPlayback | null>(null);

	/** 沙盒不可用的统一提示：同一句文案既做选项标题，也做点击后的 toast。 */
	const notifySandboxUnavailable = useCallback(
		(message: string) => {
			// 复用既有文案键：它已经带上 reason 占位，不必为同一句话再开一个。
			showToast({ variant: "error", title: t("executionModeChangeFailed", { reason: message }), message });
		},
		[t],
	);

	useEffect(() => {
		void window.astravia.config.get().then((config) => {
			setNotificationsEnabled(config.notificationsEnabled !== false);
			setNotificationPreferences(config.notificationPreferences);
			const mode = config.defaultExecutionMode ?? "full-access";
			setExecutionMode(mode);
			localStorage.setItem("astravia-session-execution-mode", mode);
		});
	}, [setExecutionMode]);

	/**
	 * 先写主进程配置，写入成功后再改界面。
	 *
	 * 顺序反了就是「重启后回默认」：旧实现在写盘前先改 atom 与 localStorage，主进程写失败
	 * （路径无权限、磁盘被占用）时用户看到新路径，重启时 config 里的旧值（默认值）又会
	 * 把本地镜像盖回去。失败时把错误弹给用户，界面保持原值。
	 */
	const persistWorkspace = useCallback(
		async (nextPath: string, action: "selected" | "reset") => {
			try {
				// 写入成功才改界面；写失败会抛出，界面保持原值。
				await window.astravia.config.set({ workspacePath: nextPath });
				setWorkspacePath(nextPath);
				recordSettingsUsage({ tab: "general", action, target: "workspace" });
			} catch (error) {
				console.error("[settings] workspace path not saved:", error);
				setConfirmDialog({
					title: t("workspaceSaveFailedTitle"),
					message: t("workspaceSaveFailedMessage"),
					confirmLabel: t("workspaceSaveFailedConfirm"),
					variant: "danger",
					onConfirm: () => {},
				});
			}
		},
		[setConfirmDialog, setWorkspacePath, t],
	);

	const selectWorkspace = useCallback(async () => {
		const selected = await window.astravia.dialog.selectFolder();
		if (!selected) return;
		await persistWorkspace(selected, "selected");
	}, [persistWorkspace]);

	const resetWorkspace = useCallback(async () => {
		await persistWorkspace("~/.astravia/workspace", "reset");
	}, [persistWorkspace]);

	const toggleDebug = useCallback(
		(checked: boolean) => {
			if (!checked) {
				setConfirmDialog({
					title: t("closeDebugTitle"),
					message: t("closeDebugMessage"),
					confirmLabel: t("closeDebugConfirm"),
					variant: "danger",
					onConfirm: () => {
						void window.astravia.debug.clearDebugDir();
						setDebugMode(false);
						localStorage.setItem("astravia-debug-mode", "false");
						void window.astravia.config.set({ debugMode: false });
						recordSettingsUsage({ tab: "general", action: "disabled", target: "debug-mode" });
					},
				});
				return;
			}
			setDebugMode(true);
			localStorage.setItem("astravia-debug-mode", "true");
			void window.astravia.config.set({ debugMode: true });
			recordSettingsUsage({ tab: "general", action: "enabled", target: "debug-mode" });
		},
		[setConfirmDialog, setDebugMode, t],
	);

	// 导出改为先开引导弹窗：里面讲清包里有什么、会不会上传、怎么发出去，并让用户自选保存位置。
	// 弹窗自己管理导出阶段与错误，这里只负责打开它。
	const exportDiagnostics = useCallback(async () => {
		setDiagnosticsExportOpen(true);
	}, [setDiagnosticsExportOpen]);

	const toggleNotifications = useCallback((checked: boolean) => {
		setNotificationsEnabled(checked);
		void window.astravia.config.set({ notificationsEnabled: checked });
		recordSettingsUsage({ tab: "general", action: checked ? "enabled" : "disabled", target: "notifications" });
	}, []);

	const updateNotificationPreferences = useCallback(
		(update: (current: DesktopNotificationPreferences) => DesktopNotificationPreferences) => {
			setNotificationPreferences((current) => {
				const next = update(current);
				void window.astravia.config.set({ notificationPreferences: next });
				return next;
			});
		},
		[],
	);

	const changeNotificationEvent = useCallback(
		(
			event: NotificationEventType,
			update: (
				current: DesktopNotificationPreferences["events"][NotificationEventType],
			) => DesktopNotificationPreferences["events"][NotificationEventType],
		) =>
			updateNotificationPreferences((current) => ({
				...current,
				events: { ...current.events, [event]: update(current.events[event]) },
			})),
		[updateNotificationPreferences],
	);

	const changeExecutionMode = useCallback(
		async (mode: string) => {
			const nextMode = mode as SessionExecutionMode;
			if (nextMode === executionMode) return;
			/*
			 * 沙盒不可选时不要默默返回：用户看到的是「点了没反应」，分不清是权限、系统不支持
			 * 还是探测还没跑完。选项本身已置灰，这里是键盘操作与程序调用时的兵底反馈。
			 */
			if (nextMode === "sandbox" && sandboxUnavailableReason) {
				notifySandboxUnavailable(sandboxUnavailableReason);
				return;
			}
			const previousMode = executionMode;
			setExecutionMode(nextMode);
			localStorage.setItem("astravia-session-execution-mode", nextMode);
			try {
				await window.astravia.config.set({ defaultExecutionMode: nextMode });
				recordSettingsUsage({ tab: "general", action: "changed", target: "execution-mode", value: nextMode });
			} catch (error) {
				setExecutionMode(previousMode);
				localStorage.setItem("astravia-session-execution-mode", previousMode);
				console.error("[GeneralSettings] failed to switch execution mode:", error);
				notifySandboxUnavailable(sandboxUnavailableReason ?? String(error));
			}
		},
		[executionMode, sandboxUnavailableReason, setExecutionMode, notifySandboxUnavailable],
	);

	const startAppGuide = useCallback(() => {
		openSetupWizard();
		recordSettingsUsage({ tab: "general", action: "selected", target: "setup-guide" });
	}, []);

	const changeLinkOpenTarget = useCallback(
		(target: LinkOpenTarget) => {
			if (target === linkOpenTarget) return;
			setLinkOpenTarget(target);
			void window.astravia.config.set({ linkOpenTarget: target }).catch((error: unknown) => {
				console.error("[GeneralSettings] failed to save link open target:", error);
			});
			recordSettingsUsage({ tab: "general", action: "changed", target: "link-open-target", value: target });
		},
		[linkOpenTarget, setLinkOpenTarget],
	);

	const labels = useMemo<GeneralSettingsLabels>(
		() => ({
			debugMode: t("debugMode"),
			debugModeDescription: t("debugModeDescription"),
			export: t("export"),
			exportDiagnostics: t("exportDiagnostics"),
			exportDiagnosticsDescription: t("exportDiagnosticsDescription"),
			fullAccess: t("fullAccess"),
			linkOpenTarget: t("linkOpenTarget"),
			linkOpenTargetDescription: t("linkOpenTargetDescription"),
			linkOpenTargetBuiltin: t("linkOpenTargetBuiltin"),
			linkOpenTargetSystem: t("linkOpenTargetSystem"),
			reset: t("reset"),
			sandboxDescription: t("sandboxDescription"),
			sandboxTitle: t("sandbox.title"),
			sections: {
				app: t(SETTINGS_SECTION["general-app"].titleKey),
				basics: t(SETTINGS_SECTION["general-basics"].titleKey),
				developer: t(SETTINGS_SECTION["general-developer"].titleKey),
				notifications: t(SETTINGS_SECTION["general-notifications"].titleKey),
			},
			appVersion: t("appVersion"),
			startAppGuide: t("startAppGuide"),
			startAppGuideAction: t("startAppGuideAction"),
			startAppGuideDescription: t("startAppGuideDescription"),
			systemNotifications: t("systemNotifications"),
			systemNotificationsDescription: t("systemNotificationsDescription"),
			notificationSound: t("notificationSound"),
			notificationSoundDescription: t("notificationSoundDescription"),
			notificationSystemTiming: t("notificationSystemTiming"),
			notificationSoundTiming: t("notificationSoundTiming"),
			notificationSoundVolume: t("notificationSoundVolume"),
			notificationEvents: t("notificationEvents"),
			notificationEventCompleted: t("notificationEventCompleted"),
			notificationEventFailed: t("notificationEventFailed"),
			notificationEventActionRequired: t("notificationEventActionRequired"),
			notificationSystemBanner: t("notificationSystemBanner"),
			notificationSoundPicker: t("notificationSoundPicker.title"),
			notificationSoundPickerDescription: t("notificationSoundPicker.description"),
			notificationSoundPickerClose: t("notificationSoundPicker.close"),
			notificationScopes: {
				"background-only": t("notificationScopeBackground"),
				"away-from-session": t("notificationScopeAway"),
				always: t("notificationScopeAlways"),
			},
			notificationSounds: {
				"soft-chime": t("notificationSoundSoftChime"),
				"warm-tone": t("notificationSoundWarmTone"),
				"quick-double": t("notificationSoundQuickDouble"),
				"crisp-drop": t("notificationSoundCrispDrop"),
				"falling-chime": t("notificationSoundFallingChime"),
				"crystal-bell": t("notificationSoundCrystalBell"),
				bounce: t("notificationSoundBounce"),
				"rising-triad": t("notificationSoundRisingTriad"),
			},
			notificationSoundDescriptions: {
				"soft-chime": t("notificationSoundSoftChimeDescription"),
				"warm-tone": t("notificationSoundWarmToneDescription"),
				"quick-double": t("notificationSoundQuickDoubleDescription"),
				"crisp-drop": t("notificationSoundCrispDropDescription"),
				"falling-chime": t("notificationSoundFallingChimeDescription"),
				"crystal-bell": t("notificationSoundCrystalBellDescription"),
				bounce: t("notificationSoundBounceDescription"),
				"rising-triad": t("notificationSoundRisingTriadDescription"),
			},
			title: t("general"),
			useSandbox: t("useSandbox"),
			workspaceDescription: t("workspaceDescription"),
			workspaceTitle: t("workspace.title"),
		}),
		[t],
	);

	return {
		actions: {
			changeExecutionMode,
			changeLinkOpenTarget,
			exportDiagnostics,
			resetWorkspace,
			selectWorkspace,
			startAppGuide,
			toggleDebug,
			toggleNotifications,
			toggleSound: (enabled) => updateNotificationPreferences((current) => ({ ...current, soundEnabled: enabled })),
			changeNotificationSystemScope: (scope) =>
				updateNotificationPreferences((current) => ({ ...current, systemScope: scope })),
			changeNotificationSoundScope: (scope) =>
				updateNotificationPreferences((current) => ({ ...current, soundScope: scope })),
			changeNotificationSoundVolume: (soundVolume) =>
				updateNotificationPreferences((current) => ({ ...current, soundVolume })),
			changeNotificationEventSystem: (event, systemEnabled) =>
				changeNotificationEvent(event, (current) => ({ ...current, systemEnabled })),
			changeNotificationSound: (soundId) => {
				// 选中即试听：每次点击都换一个 key，重复点同一个音也会重新播。
				const playback = { soundId, key: Date.now() };
				setNotificationSoundPlayback(playback);
				void playNotificationSound(soundId, notificationPreferences.soundVolume).then(() =>
					setNotificationSoundPlayback((current) => (current === playback ? null : current)),
				);
				// 三种事件共用同一个提示音：换音不必逐个事件去设。
				updateNotificationPreferences((current) => ({
					...current,
					events: {
						completed: { ...current.events.completed, soundId },
						failed: { ...current.events.failed, soundId },
						actionRequired: { ...current.events.actionRequired, soundId },
					},
				}));
			},
		},
		debugMode,
		executionMode,
		linkOpenTarget,
		labels,
		notificationsEnabled,
		notificationPreferences,
		notificationSoundId: notificationPreferences.events.completed.soundId ?? DEFAULT_NOTIFICATION_SOUND_ID,
		notificationSoundPlayback,
		sandboxUnavailableReason,
		workspacePath,
	};
}

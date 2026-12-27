import { isSetupWizardCompleted } from "@domains/setup-wizard";
import { defaultExecutionModeAtom } from "@shared/store/atoms";
import { useSetAtom } from "jotai";
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

export interface ExecutionModeMigrationModel {
	readonly open: boolean;
	readonly saving: boolean;
	readonly sandboxUnavailableReason: string | null;
	readonly onChooseSandbox: () => Promise<void>;
	readonly onKeepFullAccess: () => Promise<void>;
	readonly onDismiss: () => void;
}

export function useExecutionModeMigrationModel(): ExecutionModeMigrationModel {
	const { t } = useTranslation(["settings", "chat"]);
	const setDefaultExecutionMode = useSetAtom(defaultExecutionModeAtom);
	const [open, setOpen] = useState(false);
	const [saving, setSaving] = useState(false);
	const [sandboxUnavailableReasonKey, setSandboxUnavailableReasonKey] = useState<string | null>(null);

	useEffect(() => {
		if (!isSetupWizardCompleted()) return;
		let cancelled = false;
		void window.astravia.config.get().then((config) => {
			if (cancelled) return;
			if (config.executionModeDefaultSource !== "legacy-unconfirmed") return;
			const capability = config.sandbox ?? config.linuxSandbox;
			if (capability?.status === "unavailable") {
				setSandboxUnavailableReasonKey(capability.reason ?? "unknown_error");
			} else {
				setSandboxUnavailableReasonKey(null);
			}
			setOpen(true);
		});
		return () => {
			cancelled = true;
		};
	}, []);

	const commitMode = useCallback(
		async (mode: "sandbox" | "full-access") => {
			setSaving(true);
			try {
				await window.astravia.config.set({ defaultExecutionMode: mode });
				setDefaultExecutionMode(mode);
				setOpen(false);
			} finally {
				setSaving(false);
			}
		},
		[setDefaultExecutionMode],
	);

	const onChooseSandbox = useCallback(() => commitMode("sandbox"), [commitMode]);
	const onKeepFullAccess = useCallback(() => commitMode("full-access"), [commitMode]);
	const onDismiss = useCallback(() => setOpen(false), []);

	const sandboxUnavailableReason =
		sandboxUnavailableReasonKey === null
			? null
			: t(`chat:sandboxReason.${sandboxUnavailableReasonKey}`, { defaultValue: sandboxUnavailableReasonKey });

	return {
		open,
		saving,
		sandboxUnavailableReason,
		onChooseSandbox,
		onKeepFullAccess,
		onDismiss,
	};
}

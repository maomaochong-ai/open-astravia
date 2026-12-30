import type { PluginPackagePreview } from "@preload/api";
import { i18n } from "@shared/i18n";
import { ipcErrorMessage } from "@shared/lib/ipc-error";
import { finishPluginPackageInstallAtom } from "@shared/store/atoms";
import { showToast } from "@shared/store/toast-atoms";
import { useSetAtom } from "jotai";
import { useCallback, useEffect, useState } from "react";
import { usePluginI18n } from "../../plugins/runtime/plugin-i18n";
import { changeSet, initialPluginSetupDraft, type PluginSetupDraft } from "../lib/plugin-setup-draft";
import type { PluginChangeSet } from "../types";

export type PluginPackageInstallState =
	| { status: "reading" }
	| { status: "failed"; reason: string }
	| { status: "blocked"; blocked: NonNullable<PluginPackagePreview["blocked"]> }
	| {
			status: "ready";
			preview: PluginPackagePreview;
			permissionChanges?: PluginChangeSet<PluginPackagePreview["permissions"][number]>;
			commandChanges?: PluginChangeSet<string>;
			draft: PluginSetupDraft;
	  };

export interface PluginPackageInstallModel {
	state: PluginPackageInstallState;
	displayName: string;
	submitting: boolean;
	/** 安装失败的原因；舞台保留，可以重试。 */
	error: string | null;
	setDraft: (draft: PluginSetupDraft) => void;
	install: () => Promise<void>;
	close: () => void;
}

function toState(preview: PluginPackagePreview): PluginPackageInstallState {
	if (preview.blocked) return { status: "blocked", blocked: preview.blocked };
	const { installed } = preview;
	if (!installed) return { status: "ready", preview, draft: initialPluginSetupDraft(preview) };
	const permissionChanges = changeSet(installed.permissions, preview.permissions);
	const commandChanges = changeSet(installed.commands, preview.commands);
	return {
		status: "ready",
		preview,
		permissionChanges,
		commandChanges,
		draft: initialPluginSetupDraft(preview, {
			enabled: installed.enabled,
			grantedPermissions: installed.grantedPermissions,
			grantedCommands: installed.grantedCommands,
			addedPermissions: permissionChanges.added,
			addedCommands: commandChanges.added,
		}),
	};
}

/** 一个本地插件包从读取、授权到安装的过程；用户确认之前不写入任何东西。 */
export function usePluginPackageInstallModel(path: string): PluginPackageInstallModel {
	const finish = useSetAtom(finishPluginPackageInstallAtom);
	const resolveText = usePluginI18n();
	const [state, setState] = useState<PluginPackageInstallState>({ status: "reading" });
	const [submitting, setSubmitting] = useState(false);
	const [error, setError] = useState<string | null>(null);

	useEffect(() => {
		let active = true;
		window.astravia.plugins.previewPackage(path).then(
			(preview) => active && setState(toState(preview)),
			(reason: unknown) => active && setState({ status: "failed", reason: ipcErrorMessage(reason) }),
		);
		return () => {
			active = false;
		};
	}, [path]);

	const close = useCallback(() => finish(path), [finish, path]);

	const preview = state.status === "ready" ? state.preview : undefined;
	const resolvedName = preview ? resolveText(preview, preview.name) : "";
	// 语言包里查不到时会得到裸 key，不如显示插件标识。
	const displayName = preview && preview.name === `%${resolvedName}%` ? preview.id : resolvedName;

	const install = async (): Promise<void> => {
		if (state.status !== "ready" || submitting) return;
		const { draft, preview: confirmed } = state;
		setSubmitting(true);
		setError(null);
		try {
			await window.astravia.plugins.installFromPath(confirmed.path, {
				source: "archive",
				expectedId: confirmed.id,
				expectedVersion: confirmed.version,
				expectedSha256: confirmed.sha256,
			});
			await window.astravia.plugins.applySetup(confirmed.id, draft);
			showToast({
				variant: "success",
				message: i18n.t(
					draft.enabled ? "abilities:plugin.package.installed" : "abilities:plugin.package.installedDisabled",
					{ name: displayName, version: confirmed.version },
				),
			});
			close();
		} catch (reason) {
			setError(ipcErrorMessage(reason));
			setSubmitting(false);
		}
	};

	return {
		state,
		displayName,
		submitting,
		error,
		setDraft: (draft) => setState((current) => (current.status === "ready" ? { ...current, draft } : current)),
		install,
		close,
	};
}

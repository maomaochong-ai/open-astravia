import { pathBasename } from "@shared/lib/utils";
import { useTranslation } from "react-i18next";
import { type PluginPackageSource, usePluginPackageInstallModel } from "../hooks/usePluginPackageInstallModel";
import { PluginPackageStatusStageView } from "./PluginPackageStatusStageView";
import { PluginSetupStageView } from "./PluginSetupStageView";

/** 一个安装包的读取、授权与安装；包从哪来由 `source` 决定。 */
export function PluginPackageInstallStage({ source }: { source: PluginPackageSource }): JSX.Element {
	const { t } = useTranslation("abilities");
	const model = usePluginPackageInstallModel(source);
	const { state } = model;
	const fileName = pathBasename(source.path);
	const details = source.details ?? [fileName];

	if (state.status === "reading") {
		return (
			<PluginPackageStatusStageView
				fileName={details[0] ?? fileName}
				tone="reading"
				title={t("plugin.package.reading")}
				description={t("plugin.package.readingHint")}
				onClose={model.close}
			/>
		);
	}
	if (state.status !== "ready") {
		return (
			<PluginPackageStatusStageView
				fileName={details[0] ?? fileName}
				tone="failed"
				title={t("plugin.package.failedTitle")}
				description={
					state.status === "failed"
						? t("plugin.package.failedHint")
						: t(state.blocked === "system-plugin" ? "plugin.package.blockedSystem" : "plugin.package.blockedApi")
				}
				detail={state.status === "failed" ? state.reason : undefined}
				onClose={model.close}
			/>
		);
	}

	const { preview, permissionChanges, commandChanges } = state;
	return (
		<PluginSetupStageView
			identity={{
				icon: preview.iconUrl,
				title: model.displayName,
				version: preview.version,
				details: [...(preview.author ? [t("plugin.package.author", { author: preview.author })] : []), ...details],
			}}
			permissions={preview.permissions}
			commands={preview.commands}
			addedPermissions={permissionChanges?.added}
			addedCommands={commandChanges?.added}
			removedPermissions={permissionChanges?.removed}
			removedCommands={commandChanges?.removed}
			draft={state.draft}
			onDraftChange={model.setDraft}
			copy={{
				title: t(preview.installed ? "plugin.package.replaceTitle" : "plugin.package.title"),
				description: preview.installed
					? t("plugin.package.replaceHint", { version: preview.installed.version, next: preview.version })
					: t("plugin.package.hint"),
				confirm: t(preview.installed ? "plugin.package.replace" : "plugin.package.install"),
				submitting: t("plugin.package.installing"),
			}}
			trustNotice={source.trustNotice}
			busy={model.submitting}
			submitting={model.submitting}
			error={model.error}
			onConfirm={() => void model.install()}
			onCancel={model.close}
		/>
	);
}

import { pathBasename } from "@shared/lib/utils";
import { pluginPackageInstallQueueAtom } from "@shared/store/atoms";
import { useAtomValue } from "jotai";
import { useTranslation } from "react-i18next";
import { usePluginPackageInstallModel } from "../hooks/usePluginPackageInstallModel";
import { usePluginPackageRequests } from "../hooks/usePluginPackageRequests";
import { PluginPackageStatusStageView } from "./PluginPackageStatusStageView";
import { PluginSetupStageView } from "./PluginSetupStageView";

/** 应用级入口：任何页面都能接收 `.astraviapkg`，逐个弹出安装授权舞台。 */
export function PluginPackageInstallHost(): JSX.Element | null {
	usePluginPackageRequests();
	const path = useAtomValue(pluginPackageInstallQueueAtom)[0];
	return path ? <PluginPackageInstallStage key={path} path={path} /> : null;
}

function PluginPackageInstallStage({ path }: { path: string }): JSX.Element {
	const { t } = useTranslation("abilities");
	const model = usePluginPackageInstallModel(path);
	const { state } = model;
	const fileName = pathBasename(path);

	if (state.status === "reading") {
		return (
			<PluginPackageStatusStageView
				fileName={fileName}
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
				fileName={fileName}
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
				details: [...(preview.author ? [t("plugin.package.author", { author: preview.author })] : []), fileName],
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
			busy={model.submitting}
			submitting={model.submitting}
			error={model.error}
			onConfirm={() => void model.install()}
			onCancel={model.close}
		/>
	);
}

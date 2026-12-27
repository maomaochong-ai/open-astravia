import { PluginAiError } from "@astravia-org/plugin-sdk";
import { i18n } from "@shared/i18n";
import { localModelsConfigAtom } from "@shared/store/model-catalog-atoms";
import { getDefaultStore } from "jotai";
import type { PluginAiModelFailure } from "../../../../shared/plugin-ai-outcome";
import { router } from "../../../router";

function failureMessage(failure: PluginAiModelFailure, modelSource: PluginAiError["modelSource"]): string {
	const model = failure.modelKey ?? "";
	switch (failure.code) {
		case "model-not-configured":
			return i18n.t("settings:pluginAi.notConfigured");
		case "model-unavailable":
			return modelSource === "request"
				? i18n.t("settings:pluginAi.requestedUnavailable", { model })
				: i18n.t("settings:pluginAi.defaultUnavailable", { model });
		case "credentials-missing": {
			const provider = failure.provider ?? "";
			const displayName = getDefaultStore().get(localModelsConfigAtom)?.providers[provider]?.displayName;
			return i18n.t("settings:pluginAi.credentialsMissing", { provider: displayName ?? provider });
		}
	}
}

export function createPluginAiError(
	failure: PluginAiModelFailure,
	modelSource: PluginAiError["modelSource"],
): PluginAiError {
	return new PluginAiError({ ...failure, modelSource, message: failureMessage(failure, modelSource) });
}

/** 插件常把原始错误包一层再上报，顺着 `cause` 找几层。 */
export function findPluginAiError(error: unknown): PluginAiError | undefined {
	let current = error;
	for (let depth = 0; depth < 5 && current instanceof Error; depth++) {
		if (current instanceof PluginAiError) return current;
		current = current.cause;
	}
	return undefined;
}

function openModelSettings(section: string): void {
	void router.navigate({ to: "/settings/$tab", params: { tab: "models" }, search: { section } });
}

/** 用户解决这个问题该去的地方；插件自己选的模型只有插件知道在哪改，它没给入口就不显示按钮。 */
export function modelSetupAction(
	error: PluginAiError,
	openPluginModelSettings: (() => void) | undefined,
): { label: string; onClick: () => void } | undefined {
	switch (error.code) {
		case "model-not-configured":
			return {
				label: i18n.t("settings:pluginAi.addModel"),
				onClick: () => openModelSettings("models-preset-providers"),
			};
		case "credentials-missing":
			return {
				label: i18n.t("settings:pluginAi.fillCredentials"),
				onClick: () => openModelSettings("models-preset-providers"),
			};
		case "model-unavailable": {
			const onClick =
				error.modelSource === "request" ? openPluginModelSettings : () => openModelSettings("models-default");
			return onClick && { label: i18n.t("settings:pluginAi.changeModel"), onClick };
		}
	}
}

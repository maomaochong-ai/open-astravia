import type { InstalledPlugin } from "@preload/api.js";
import type { TFunction } from "i18next";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { formatApprovalWhyConfirm } from "../../approvalCopy";
import type { PluginStageCopy, PluginStageFact } from "./PluginApprovalStage";

export interface PluginStageTarget {
	/** 列表还没到、或没有这个 id 的已安装插件时为 null。 */
	plugin: InstalledPlugin | null;
	name: string;
	version?: string;
	/** 显示名与 id 不同时才在名字下方给出 id。 */
	detail?: string;
	/** 宿主解析出的清单图标；能否画由舞台决定。 */
	icon?: string;
	facts: PluginStageFact[];
}

/**
 * 请求本身只带插件 id；舞台按 id 读出已安装插件的名字、版本、图标与当前状态，
 * 列表加载中或插件已不在时退回裸 id。
 */
export function usePluginStageTarget(id: string | undefined): PluginStageTarget {
	const { t } = useTranslation("common");
	const [plugin, setPlugin] = useState<InstalledPlugin | null>(null);

	useEffect(() => {
		if (!id) return;
		let cancelled = false;
		void window.astravia.plugins
			.list()
			.then((items) => {
				if (!cancelled) setPlugin(items.find((item) => item.id === id) ?? null);
			})
			.catch(() => undefined);
		return () => {
			cancelled = true;
		};
	}, [id]);

	const name = plugin?.name?.trim() || id || "";
	const facts: PluginStageFact[] = [];
	if (plugin) {
		facts.push({
			key: "state",
			label: t("manageApproval.plugins.stage.facts.state"),
			value: t(`manageApproval.plugins.stage.states.${plugin.enabled ? "enabled" : "disabled"}`),
			tone: plugin.enabled ? "on" : undefined,
		});
		facts.push({
			key: "source",
			label: t("manageApproval.plugins.stage.facts.source"),
			value: t(`manageApproval.plugins.stage.sources.${plugin.source === "remote" ? "url" : plugin.source}`),
		});
		if (plugin.author) {
			facts.push({ key: "author", label: t("manageApproval.plugins.stage.facts.author"), value: plugin.author });
		}
	}
	return {
		plugin,
		name,
		version: plugin ? plugin.activeVersion || plugin.version : undefined,
		detail: id && name !== id ? id : undefined,
		icon: plugin?.iconUrl,
		facts,
	};
}

/** 每类插件请求共用的说明列文案。 */
export function pluginStageCommonCopy(
	t: TFunction<"common">,
	permission: string,
	eyebrow: "install" | "manage",
): Pick<PluginStageCopy, "eyebrow" | "whyConfirm" | "reject" | "responding"> {
	return {
		eyebrow: t(`manageApproval.plugins.stage.eyebrows.${eyebrow}`),
		whyConfirm: formatApprovalWhyConfirm(t, permission),
		reject: t("actionApproval.reject"),
		responding: t("actionApproval.processing"),
	};
}

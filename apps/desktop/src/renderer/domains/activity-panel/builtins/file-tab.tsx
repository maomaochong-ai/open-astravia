import { lazy } from "react";
import { useTranslation } from "react-i18next";

import { useActivityPanelCwd } from "../registry/context";
import type { ActivityTabDefinition } from "../registry/types";

const loadFileTabContent = () =>
	import("../components/file-tab/FileTabContent").then((module) => ({ default: module.FileTabContent }));

const FileTabContent = lazy(loadFileTabContent);

/**
 * 空闲期预热默认标签卡的内容 chunk（文件卡同时也是首次打开活动面板时看到的那张）。
 * 这个 chunk 包含目录树与预览，第一次点开会现付下载 + 解析 + 求值；预热把它变成点开即得。
 */
export function preloadFileTabContent(): Promise<unknown> {
	return loadFileTabContent();
}

function FileActivityTab(): JSX.Element {
	const cwd = useActivityPanelCwd();
	return <FileTabContent cwd={cwd} />;
}

export const fileTabDefinition: ActivityTabDefinition = {
	id: "file",
	order: 0,
	removable: false,
	source: "builtin",
	useMeta: () => {
		const { t } = useTranslation("chat");
		return {
			label: t("activityPanel.tabs.file"),
			icon: "icon-[fluent-emoji-flat--file-folder]",
		};
	},
	component: FileActivityTab,
};

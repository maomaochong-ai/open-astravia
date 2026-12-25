import { DetailDrawer } from "@astravia-org/theme-ui/overlays";
import { type FetchedModelRowView, ModelsFetchedModelsDrawerView } from "@astravia-org/theme-ui/settings";
import { useMemo, useRef } from "react";
import { useTranslation } from "react-i18next";
import { filterFetchedModels } from "./fetched-models";
import type { CustomImageProvidersModel, FetchedImageModelsState } from "./useCustomImageProvidersModel";

/** 自定义图片服务「从接口拉取」的抽屉，与文本模型共用同一套列表视图；勾选结果只进表单，保存时才落盘。 */
export function CustomImageModelsDrawer({ model }: { model: CustomImageProvidersModel }): JSX.Element | null {
	const { t } = useTranslation("settings");
	const { draft, fetched } = model;
	// 关闭时状态立即清空，留一份快照让退出动画期间内容不闪空。
	const lastStateRef = useRef<FetchedImageModelsState | null>(null);
	if (fetched.state) lastStateRef.current = fetched.state;
	const state = fetched.state ?? lastStateRef.current;

	const rows = useMemo<FetchedModelRowView[]>(() => {
		if (!state) return [];
		const existing = new Set(draft?.models.map((item) => item.id.trim()));
		return filterFetchedModels(state.models, state.search).map((item) => ({
			...item,
			selected: state.selected.includes(item.id),
			alreadyAdded: existing.has(item.id),
		}));
	}, [draft?.models, state]);

	if (!state) return null;
	const title = t("fetchedModelsTitle");
	const subtitle = [draft?.name.trim(), draft?.baseUrl.trim()].filter(Boolean).join(" · ");
	const selectedCount = state.selected.length;
	return (
		<DetailDrawer open={fetched.state !== null} title={title} description={subtitle} onClose={fetched.close}>
			<ModelsFetchedModelsDrawerView
				labels={{
					title,
					subtitle,
					hint: t("agentSettings.imageGeneration.custom.fetchedHint", { n: state.models.length }),
					searchPlaceholder: t("searchFetchedModels"),
					clearSearch: t("clearModelSearch"),
					listLabel: t("fetchedModelsListLabel", { provider: subtitle }),
					emptyList: t("noModels"),
					emptySearch: t("noMatchingModels"),
					selectAll: t("selectAllFetchedModels"),
					deselectAll: t("deselectAllFetchedModels"),
					selectedCount: t("fetchedModelsSelected", { n: selectedCount }),
					alreadyAdded: t("alreadyAdded"),
					vision: t("vision"),
					thinking: t("thinking"),
					testAction: t("testConnect"),
					testing: t("testing"),
					testOk: t("testOk"),
					testFail: t("testFailed"),
					apply: t("addSelectedModels", { n: selectedCount }),
					cancel: t("cancel"),
					retry: t("fetchAgain"),
					loading: t("fetching"),
				}}
				status={state.status}
				error={state.error}
				rows={rows}
				totalCount={state.models.length}
				selectedCount={selectedCount}
				searchQuery={state.search}
				saving={false}
				onSearchQueryChange={fetched.setSearch}
				onToggle={fetched.toggle}
				onSelectAll={fetched.selectAll}
				onDeselectAll={fetched.deselectAll}
				onRetry={fetched.start}
				onApply={fetched.apply}
				onClose={fetched.close}
			/>
		</DetailDrawer>
	);
}

import type {
	CustomImageModel,
	CustomImageModelsFailure,
	CustomImageProviderSummary,
	FetchedImageModel,
} from "@preload/api-types/media.js";
import { waitForCommittedPaint } from "@shared/lib/committed-paint";
import { useCallback, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { deselectModels, filterFetchedModels, selectModels, toggleModelSelection } from "./fetched-models";
import { recordSettingsUsage } from "./recordSettingsUsage";

export interface CustomImageModelDraft extends CustomImageModel {
	/** 行标识：模型名可编辑，不能拿来当 key。 */
	key: string;
}

export interface CustomImageProviderDraft {
	id?: string;
	name: string;
	baseUrl: string;
	apiKey: string;
	models: CustomImageModelDraft[];
	/** 编辑时：库里已有 key，留空即沿用。 */
	hasStoredApiKey: boolean;
}

/** 「从接口拉取」抽屉的状态；null 表示抽屉关闭。 */
export interface FetchedImageModelsState {
	status: "loading" | "ready" | "error";
	models: FetchedImageModel[];
	selected: string[];
	search: string;
	error?: string;
}

type CustomLabelKey =
	| "add"
	| "addModel"
	| "apiKey"
	| "apiKeyKeepHint"
	| "baseUrl"
	| "cancel"
	| "delete"
	| "description"
	| "edit"
	| "fetchModels"
	| "fetchModelsHint"
	| "model"
	| "models"
	| "name"
	| "removeModel"
	| "save"
	| "supportsImageToImage"
	| "supportsTextToImage"
	| "title";

const CUSTOM_LABEL_KEYS: readonly CustomLabelKey[] = [
	"add",
	"addModel",
	"apiKey",
	"apiKeyKeepHint",
	"baseUrl",
	"cancel",
	"delete",
	"description",
	"edit",
	"fetchModels",
	"fetchModelsHint",
	"model",
	"models",
	"name",
	"removeModel",
	"save",
	"supportsImageToImage",
	"supportsTextToImage",
	"title",
];

export interface CustomImageProvidersModel {
	providers: readonly CustomImageProviderSummary[];
	draft: CustomImageProviderDraft | null;
	error: string | null;
	saving: boolean;
	startAdd: () => void;
	startEdit: (id: string) => void;
	cancel: () => void;
	updateDraft: (patch: Partial<Omit<CustomImageProviderDraft, "models">>) => void;
	addModel: () => void;
	updateModel: (key: string, patch: Partial<CustomImageModel>) => void;
	removeModel: (key: string) => void;
	save: () => Promise<void>;
	remove: (id: string) => Promise<void>;
	/** 从接口拉取模型；`canStart` 为 false 时还缺 Base URL 或 API Key。 */
	fetched: {
		canStart: boolean;
		state: FetchedImageModelsState | null;
		start: () => void;
		close: () => void;
		setSearch: (search: string) => void;
		toggle: (id: string) => void;
		selectAll: () => void;
		deselectAll: () => void;
		apply: () => void;
	};
	labels: Record<CustomLabelKey, string>;
}

/** 接口不报告图片能力，新模型默认只标文生图，图生图由用户核对后勾选。 */
function newModel(id: string): CustomImageModelDraft {
	return { key: crypto.randomUUID(), id, supportsTextToImage: true, supportsImageToImage: false };
}

function modelIds(draft: CustomImageProviderDraft | null): Set<string> {
	return new Set(draft?.models.map((model) => model.id.trim()).filter(Boolean));
}

function firstDuplicate(ids: readonly string[]): string | undefined {
	return ids.find((id, index) => ids.indexOf(id) !== index);
}

/** 自定义图片服务的增删改表单；`reload` 在写入后刷新服务列表与上方两个下拉。 */
export function useCustomImageProvidersModel(
	providers: readonly CustomImageProviderSummary[],
	reload: () => Promise<void>,
): CustomImageProvidersModel {
	const { t } = useTranslation("settings");
	const [draft, setDraft] = useState<CustomImageProviderDraft | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [saving, setSaving] = useState(false);
	const [fetched, setFetched] = useState<FetchedImageModelsState | null>(null);
	// 每次拉取换一个号；关闭抽屉或重新拉取后，旧请求的结果不再写回。
	const fetchToken = useRef(0);

	const closeFetched = useCallback(() => {
		fetchToken.current += 1;
		setFetched(null);
	}, []);

	const startAdd = useCallback(() => {
		setError(null);
		setDraft({
			name: "",
			baseUrl: "",
			apiKey: "",
			models: [newModel("")],
			hasStoredApiKey: false,
		});
	}, []);

	const startEdit = useCallback(
		(id: string) => {
			const entry = providers.find((candidate) => candidate.id === id);
			if (!entry) return;
			setError(null);
			setDraft({
				id: entry.id,
				name: entry.name,
				baseUrl: entry.baseUrl,
				apiKey: "",
				models: entry.models.map((model) => ({ ...model, key: crypto.randomUUID() })),
				hasStoredApiKey: entry.hasApiKey,
			});
		},
		[providers],
	);

	const cancelDraft = useCallback(() => {
		setDraft(null);
		setError(null);
		closeFetched();
	}, [closeFetched]);

	const updateDraft = useCallback((patch: Partial<Omit<CustomImageProviderDraft, "models">>) => {
		setDraft((current) => (current ? { ...current, ...patch } : current));
	}, []);

	const updateModels = useCallback((update: (models: CustomImageModelDraft[]) => CustomImageModelDraft[]) => {
		setDraft((current) => (current ? { ...current, models: update(current.models) } : current));
	}, []);

	const addModel = useCallback(() => updateModels((models) => [...models, newModel("")]), [updateModels]);

	const updateModel = useCallback(
		(key: string, patch: Partial<CustomImageModel>) =>
			updateModels((models) => models.map((model) => (model.key === key ? { ...model, ...patch } : model))),
		[updateModels],
	);

	const removeModel = useCallback(
		(key: string) => updateModels((models) => models.filter((model) => model.key !== key)),
		[updateModels],
	);

	const describeFailure = useCallback(
		(failure: CustomImageModelsFailure): string => {
			const prefix = "agentSettings.imageGeneration.custom.fetchErrors" as const;
			switch (failure.reason) {
				case "unauthorized":
				case "not-supported":
				case "http":
					return t(`${prefix}.${failure.reason}`, { status: failure.status });
				case "network":
					return t(`${prefix}.network`, { detail: failure.detail });
				default:
					return t(`${prefix}.${failure.reason}`);
			}
		},
		[t],
	);

	const canFetch = Boolean(draft?.baseUrl.trim() && (draft.apiKey.trim() || draft.hasStoredApiKey));

	const startFetch = useCallback(async (): Promise<void> => {
		if (!draft || !canFetch) return;
		fetchToken.current += 1;
		const token = fetchToken.current;
		const settle = (next: Pick<FetchedImageModelsState, "status" | "models" | "error">): void => {
			if (fetchToken.current === token) setFetched((current) => (current ? { ...current, ...next } : current));
		};
		// 先让抽屉和加载态画出来，再发请求。
		setFetched({ status: "loading", models: [], selected: [], search: "" });
		await waitForCommittedPaint();
		if (fetchToken.current !== token) return;
		const apiKey = draft.apiKey.trim();
		try {
			const result = await window.astravia.media.customImageProviders.fetchModels({
				...(draft.id ? { id: draft.id } : {}),
				baseUrl: draft.baseUrl.trim(),
				...(apiKey ? { apiKey } : {}),
			});
			if (result.ok) settle({ status: "ready", models: result.models });
			else settle({ status: "error", models: [], error: describeFailure(result) });
		} catch (cause) {
			const detail = cause instanceof Error ? cause.message : String(cause);
			settle({ status: "error", models: [], error: describeFailure({ reason: "network", detail }) });
		}
	}, [canFetch, describeFailure, draft]);

	const patchFetched = useCallback(
		(update: (state: FetchedImageModelsState) => Partial<FetchedImageModelsState>) =>
			setFetched((current) => (current ? { ...current, ...update(current) } : current)),
		[],
	);

	const visibleIds = (state: FetchedImageModelsState): string[] =>
		filterFetchedModels(state.models, state.search).map((model) => model.id);

	const applyFetched = useCallback(() => {
		if (!fetched) return;
		updateModels((models) => {
			const existing = new Set(models.map((model) => model.id.trim()));
			// 空行只是手动填写的占位，有了拉取结果就不再保留。
			return [
				...models.filter((model) => model.id.trim()),
				...fetched.selected.filter((id) => !existing.has(id)).map(newModel),
			];
		});
		closeFetched();
		recordSettingsUsage({ tab: "agent", action: "added", target: "custom-image-model", value: "fetched" });
	}, [closeFetched, fetched, updateModels]);

	const saveDraft = useCallback(async (): Promise<void> => {
		if (!draft) return;
		const name = draft.name.trim();
		// 没填名字的行视为未添加。
		const models = draft.models
			.map(({ id, supportsTextToImage, supportsImageToImage }) => ({
				id: id.trim(),
				supportsTextToImage,
				supportsImageToImage,
			}))
			.filter((model) => model.id);
		const baseUrl = draft.baseUrl.trim();
		const apiKey = draft.apiKey.trim();
		if (!name || !baseUrl || models.length === 0) {
			setError(t("agentSettings.imageGeneration.custom.errors.required"));
			return;
		}
		if (!/^https?:\/\//i.test(baseUrl)) {
			setError(t("agentSettings.imageGeneration.custom.errors.baseUrl"));
			return;
		}
		const duplicate = firstDuplicate(models.map((model) => model.id));
		if (duplicate) {
			setError(t("agentSettings.imageGeneration.custom.errors.duplicateModel", { model: duplicate }));
			return;
		}
		const incapable = models.find((model) => !model.supportsTextToImage && !model.supportsImageToImage);
		if (incapable) {
			setError(t("agentSettings.imageGeneration.custom.errors.capability", { model: incapable.id }));
			return;
		}
		if (!apiKey && !draft.hasStoredApiKey) {
			setError(t("agentSettings.imageGeneration.custom.errors.apiKey"));
			return;
		}
		setSaving(true);
		setError(null);
		try {
			await window.astravia.media.customImageProviders.save({
				...(draft.id ? { id: draft.id } : {}),
				name,
				baseUrl,
				models,
				...(apiKey ? { apiKey } : {}),
			});
			setDraft(null);
			recordSettingsUsage({ tab: "agent", action: "saved", target: "custom-image-provider" });
			await reload();
		} catch (cause) {
			// 主进程的校验错误文案不含 key；key 只存在于 draft 里，不进错误。
			const message =
				cause instanceof Error ? cause.message.replace(/^Error invoking remote method '[^']+': /, "") : "";
			setError(t("agentSettings.imageGeneration.custom.errors.saveFailed", { message }));
		} finally {
			setSaving(false);
		}
	}, [draft, reload, t]);

	const remove = useCallback(
		async (id: string): Promise<void> => {
			try {
				await window.astravia.media.customImageProviders.remove(id);
				recordSettingsUsage({ tab: "agent", action: "deleted", target: "custom-image-provider" });
			} finally {
				await reload();
			}
		},
		[reload],
	);

	const labels = useMemo(
		() =>
			Object.fromEntries(
				CUSTOM_LABEL_KEYS.map((key) => [key, t(`agentSettings.imageGeneration.custom.${key}`)]),
			) as Record<CustomLabelKey, string>,
		[t],
	);

	return {
		providers,
		draft,
		error,
		saving,
		startAdd,
		startEdit,
		cancel: cancelDraft,
		updateDraft,
		addModel,
		updateModel,
		removeModel,
		save: saveDraft,
		remove,
		fetched: {
			canStart: canFetch,
			state: fetched,
			start: () => void startFetch(),
			close: closeFetched,
			setSearch: (search) => patchFetched(() => ({ search })),
			toggle: (id) => {
				if (modelIds(draft).has(id)) return;
				patchFetched((state) => ({ selected: toggleModelSelection(state.selected, id) }));
			},
			selectAll: () => {
				const existing = modelIds(draft);
				patchFetched((state) => ({
					selected: selectModels(
						state.selected,
						visibleIds(state).filter((id) => !existing.has(id)),
					),
				}));
			},
			deselectAll: () => patchFetched((state) => ({ selected: deselectModels(state.selected, visibleIds(state)) })),
			apply: applyFetched,
		},
		labels,
	};
}

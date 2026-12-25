import type { StoredRemakeSettings } from "./remake-plan-store";
import type { RemakeProjectModels } from "./remake-project";

/** Map stored remake settings onto the per-kind model refs that `applyRemakePlan` writes into node data. */
export function settingsToModels(settings: StoredRemakeSettings | undefined): RemakeProjectModels | undefined {
	const image = settings?.imageModel
		? { providerId: settings.imageModel.providerId, modelId: settings.imageModel.modelId }
		: undefined;
	const video = settings?.videoModel
		? { providerId: settings.videoModel.providerId, modelId: settings.videoModel.modelId }
		: undefined;
	return image || video ? { ...(image ? { image } : {}), ...(video ? { video } : {}) } : undefined;
}

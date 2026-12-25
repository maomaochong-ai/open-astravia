export interface AssetItem {
	id: string;
	name: string;
	kind: string;
	relativePath?: string;
	url?: string;
	durationSec?: number;
	projectId: string;
	projectName?: string;
	canvasId?: string;
	nodeId?: string;
	model?: string;
	prompt?: string;
	source?: "generated" | "uploaded" | "local";
}

export interface ProductionModelOption {
	id: string;
	name: string;
}

export interface ProductionModelCatalog {
	image: ProductionModelOption[];
	video: ProductionModelOption[];
	imageModel: ProductionModelOption[];
	videoModel: ProductionModelOption[];
	audioModel: ProductionModelOption[];
}

/** Local stand-in: model lists come from the plugin generation service in a later phase. */
export function useProductionModels(): ProductionModelCatalog {
	return { image: [], video: [], imageModel: [], videoModel: [], audioModel: [] };
}

export function modelOption(model: ProductionModelOption): { value: string; label: string } {
	return { value: model.id, label: model.name };
}

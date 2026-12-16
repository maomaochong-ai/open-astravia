import type { ModelDefinition } from "../model-settings-service.js";

/** models.dev 给单个模型另行指定的 SDK 包（`provider.npm`），以及与服务商默认不同时的地址。 */
export interface CatalogModelEndpoint {
	npm: string;
	baseUrl?: string;
}

const ENDPOINT_API_BY_NPM: Readonly<Record<string, string>> = {
	"@ai-sdk/openai": "openai-responses",
	"@ai-sdk/anthropic": "anthropic-messages",
	"@ai-sdk/google": "google-generative-ai",
};

/**
 * 预设服务商只有一个默认协议与地址，网关却会把个别模型放在别的协议上。
 *
 * 模型可以单独指定协议和 baseUrl；未知的 SDK 包无法确定请求格式，返回 `null` 不展示。
 */
export function applyModelEndpoint(
	model: ModelDefinition,
	endpoint: CatalogModelEndpoint | undefined,
): ModelDefinition | null {
	if (!endpoint) return model;
	const api = ENDPOINT_API_BY_NPM[endpoint.npm];
	if (api === undefined) {
		if (endpoint.npm === "@ai-sdk/openai-compatible") {
			return endpoint.baseUrl === undefined ? model : { ...model, baseUrl: endpoint.baseUrl };
		}
		return null;
	}
	return {
		...model,
		api,
		...(endpoint.baseUrl === undefined ? {} : { baseUrl: endpoint.baseUrl }),
	};
}

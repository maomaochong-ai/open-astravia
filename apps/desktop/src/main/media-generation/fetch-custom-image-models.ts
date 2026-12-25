import type { CustomImageModelsResult } from "../../preload/api-types/media.js";
import { parseProviderModels } from "../models/parse-provider-models.js";
import { type CustomImageFetch, redactApiKey } from "./openai-compatible-image-provider.js";

const FETCH_TIMEOUT_MS = 15_000;

/**
 * 请求 `GET {baseUrl}/models`，列出服务商的模型 id。
 *
 * 接口不区分图片模型和文本模型，也不报告是否支持文生图 / 图生图，所以原样返回，
 * 由用户挑选并标注能力。失败归类成原因码返回，文案由渲染进程按界面语言给出。
 */
export async function fetchCustomImageModels(
	fetchImpl: CustomImageFetch,
	baseUrl: string,
	apiKey: string,
): Promise<CustomImageModelsResult> {
	try {
		const response = await fetchImpl(`${baseUrl}/models`, {
			method: "GET",
			headers: { Authorization: `Bearer ${apiKey}` },
			signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
		});
		if (!response.ok) {
			const { status } = response;
			if (status === 401 || status === 403) return { ok: false, reason: "unauthorized", status };
			if (status === 404 || status === 405 || status === 501) return { ok: false, reason: "not-supported", status };
			return { ok: false, reason: "http", status };
		}
		// 先取正文再解析：正文中断属于网络错误，解析失败才是「不是模型列表」。
		const text = await response.text();
		let body: unknown;
		try {
			body = JSON.parse(text);
		} catch {
			return { ok: false, reason: "invalid-response" };
		}
		const models = parseProviderModels(body).map(({ id, name, ownedBy }) => ({
			id,
			...(name ? { name } : {}),
			...(ownedBy ? { ownedBy } : {}),
		}));
		return models.length > 0 ? { ok: true, models } : { ok: false, reason: "no-models" };
	} catch (error) {
		if (error instanceof Error && error.name === "TimeoutError") return { ok: false, reason: "timeout" };
		const detail = error instanceof Error ? error.message : String(error);
		return { ok: false, reason: "network", detail: redactApiKey(detail, apiKey) };
	}
}

import { request } from "@shared/lib/api";

export interface WebHandoff {
	readonly url: string;
	readonly expires_in: number;
}

/** 向当前企业后台申请一次性交接码，用于在系统浏览器打开 SaaS 套餐升级页。 */
export async function createWebHandoff(): Promise<WebHandoff> {
	return request<WebHandoff>("/auth/web-handoff", { method: "POST", body: {} });
}

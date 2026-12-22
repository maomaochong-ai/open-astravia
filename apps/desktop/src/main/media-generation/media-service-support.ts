import type { MediaFailure } from "@astravia-org/capability-sdk";
import type { CredentialRef } from "../credentials/credential-vault.js";

/** 上游经常用 403 + 欠费/余额文案表示计费问题，需要与真正的密钥失效区分开。 */
const MEDIA_BILLING_KEYWORDS = /overdue|insufficient|balance|billing|arrear|quota|credit/i;

/**
 * 按计费语义细分 HTTP 401/402/403：
 * - 任意 402、或消息带计费关键词的 403 → quota-exhausted（retryable: false）；
 * - 其余 401/403 → unauthenticated（retryable: false）；
 * - 其它状态返回 undefined，由调用方按自己的规则归类。
 */
export function classifyMediaHttpFailure(status: number, message: string): MediaFailure | undefined {
	if (status === 402) return { code: "quota-exhausted", message, retryable: false };
	if (status === 403 && MEDIA_BILLING_KEYWORDS.test(message)) {
		return { code: "quota-exhausted", message, retryable: false };
	}
	if (status === 401 || status === 403) return { code: "unauthenticated", message, retryable: false };
	return undefined;
}

export type BaseUrlValidation =
	| { readonly ok: true; readonly url: string }
	| { readonly ok: false; readonly message: string };

/** 媒体服务地址只接受干净的 http(s) URL；不允许内嵌凭据、查询串或片段。 */
export function validateMediaServiceBaseUrl(value: string): BaseUrlValidation {
	let url: URL;
	try {
		url = new URL(value.trim());
	} catch {
		return { ok: false, message: "Base URL is not a valid URL" };
	}
	if (url.protocol !== "https:" && url.protocol !== "http:") {
		return { ok: false, message: "Base URL must start with http:// or https://" };
	}
	if (url.username || url.password) {
		return { ok: false, message: "Base URL must not embed credentials" };
	}
	if (url.search || url.hash) {
		return { ok: false, message: "Base URL must not contain a query or fragment" };
	}
	return { ok: true, url: url.toString().replace(/\/+$/, "") };
}

export function mediaServiceCredentialRef(namespace: string, id: string, name = "api-key"): CredentialRef {
	return { namespace, ownerId: id, name };
}

/** 上游错误文本脱敏 key 并截断后才允许进入日志、任务错误或界面。 */
export function redactMediaSecret(text: string, secret: string, maxLength = 300): string {
	const cleaned = secret ? text.split(secret).join("***") : text;
	return cleaned.length > maxLength ? `${cleaned.slice(0, maxLength)}…` : cleaned;
}

import type { CredentialRef } from "../credentials/credential-vault.js";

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

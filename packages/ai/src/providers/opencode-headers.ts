import { getClientUserAgent } from "../client-identity.js";
import type { Api, Model } from "../types.js";

export const OPENCODE_SESSION_HEADER = "x-opencode-session";

type OpenCodeModelLike = Pick<Model<Api>, "provider" | "baseUrl" | "gatewayUrl" | "headers">;

export function isOpenCodeModel(model: Pick<OpenCodeModelLike, "provider" | "baseUrl" | "gatewayUrl">): boolean {
	const provider = model.provider.trim().toLowerCase();
	if (provider === "opencode" || provider.startsWith("opencode-")) return true;
	return isOpenCodeUrl(model.baseUrl) || isOpenCodeUrl(model.gatewayUrl);
}

/**
 * OpenCode Console / Go requires `x-opencode-session` for routing & prompt caching
 * and recommends identifying the client with its own `User-Agent` instead of a generic SDK name.
 * See https://opencode.ai/docs/console/go/#where-can-i-use-it
 */
export function buildOpenCodeHeaders(
	model: OpenCodeModelLike,
	sessionId?: string,
	optionsHeaders?: Record<string, string>,
): Record<string, string> {
	if (!isOpenCodeModel(model)) return {};

	const headers: Record<string, string> = {};
	if (!hasHeader(model.headers, OPENCODE_SESSION_HEADER) && !hasHeader(optionsHeaders, OPENCODE_SESSION_HEADER)) {
		const trimmed = sessionId?.trim();
		headers[OPENCODE_SESSION_HEADER] = trimmed && trimmed.length > 0 ? trimmed : createEphemeralSessionId();
	}
	if (!hasHeader(model.headers, "user-agent") && !hasHeader(optionsHeaders, "user-agent")) {
		headers["User-Agent"] = getClientUserAgent();
	}
	return headers;
}

function isOpenCodeUrl(rawUrl: string | undefined): boolean {
	if (!rawUrl) return false;
	try {
		const hostname = new URL(rawUrl).hostname.toLowerCase();
		return hostname === "opencode.ai" || hostname.endsWith(".opencode.ai");
	} catch {
		return false;
	}
}

function hasHeader(headers: Record<string, string> | undefined, targetName: string): boolean {
	if (!headers) return false;
	const target = targetName.toLowerCase();
	for (const key of Object.keys(headers)) {
		if (key.toLowerCase() === target) return true;
	}
	return false;
}

function createEphemeralSessionId(): string {
	const uuid =
		typeof globalThis.crypto?.randomUUID === "function"
			? globalThis.crypto.randomUUID()
			: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
	return `ses_${uuid}`;
}

import { readFile } from "node:fs/promises";
import { net } from "electron";
import { getCloudBridge } from "../cloud-bridge.js";
import { mainT } from "../i18n/index.js";
import { getModelsConfigPath } from "./model-settings-service.js";

/**
 * Probe the given (provider, model)'s baseUrl to see if the model server is
 * reachable. Returns ok=true on any HTTP response (including 4xx/5xx — the
 * host answered, auth/path issues are a separate concern), ok=false on
 * network / DNS / TLS failures.
 *
 * Resolves the provider from local models.json first (LAN servers like
 * Ollama / vLLM), then falls back to the auth-server's remote provider
 * catalogue (Astravia Go et al.). Re-fetches remote on demand instead of
 * trusting the renderer's atom, which may be stale.
 *
 * Uses electron.net.fetch deliberately so we go through Chromium's network
 * stack and bypass macOS 15 LNP, same as the GUI session.
 *
 * Shared by the IM bridge model probe and the knowledge-base model probe.
 */
export async function probeModelProvider(ref: {
	provider: string;
	model: string;
}): Promise<{ ok: boolean; message?: string; error?: string }> {
	// 1) Local models.json first.
	let provider: { baseUrl?: string } | undefined;
	try {
		const raw = await readFile(getModelsConfigPath(), "utf8");
		const parsed = JSON.parse(raw) as {
			providers?: Record<string, { baseUrl?: string }>;
		};
		provider = parsed.providers?.[ref.provider];
	} catch {
		// File missing/unreadable is fine — fall through to remote.
	}

	// 2) Fall back to the cloud provider catalogue (Astravia Go)。
	//    lite 构建没有云端目录，本地查不到就直接失败。
	let source: "local" | "remote" = "local";
	const cloud = getCloudBridge();
	if (!provider && cloud) {
		const remote = await cloud.fetchRemoteProviders();
		const r = remote.providers[ref.provider] as { baseUrl?: string } | undefined;
		if (r) {
			provider = r;
			source = "remote";
		} else if (remote.error && Object.keys(remote.providers).length === 0) {
			return {
				ok: false,
				error: mainT("modelProvider.notFoundLocallyOrRemotely", { provider: ref.provider, detail: remote.error }),
			};
		}
	}

	if (!provider) {
		return {
			ok: false,
			error: mainT("modelProvider.notFoundLocallyOrRemotelyUnknown", { provider: ref.provider }),
		};
	}
	if (!provider.baseUrl) {
		return { ok: false, error: mainT("modelProvider.missingBaseUrl", { provider: ref.provider }) };
	}

	// Reachability check only — hit the bare origin and treat any HTTP
	// response as "host reachable". Only network / DNS / TLS failures fail.
	let origin: string;
	try {
		const u = new URL(provider.baseUrl);
		origin = `${u.protocol}//${u.host}`;
	} catch {
		return {
			ok: false,
			error: mainT("modelProvider.invalidProviderBaseUrl", { provider: ref.provider, baseUrl: provider.baseUrl }),
		};
	}
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), 5_000);
	try {
		await net.fetch(origin, { method: "GET", signal: controller.signal });
		return {
			ok: true,
			message: mainT(source === "remote" ? "modelProvider.reachableRemote" : "modelProvider.reachable"),
		};
	} catch (err) {
		const msg = err instanceof Error ? err.message : String(err);
		const redacted = mainT("modelProvider.redactedTarget");
		const sanitized = msg
			.replace(/https?:\/\/[^\s]+/gi, redacted)
			.replace(/\b\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?\b/g, redacted);
		return { ok: false, error: mainT("modelProvider.unreachable", { detail: sanitized }) };
	} finally {
		clearTimeout(timer);
	}
}

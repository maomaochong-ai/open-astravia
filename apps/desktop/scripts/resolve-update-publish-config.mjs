const SUPPORTED_PROVIDERS = new Set(["generic", "github"]);
const DEFAULT_UPDATE_PROVIDER = "generic";
const DEFAULT_UPDATE_URL = "https://releases.astravia.dev/desktop/stable";

/**
 * 开源版客户端从 R2 读取更新清单：安装包在 `app/v<version>/`，
 * 清单在 `app/latest*.yml`，因此这里是一个稳定路径的 generic 更新源。
 */
export const OPEN_SOURCE_UPDATE_CHANNEL_URL = "https://dl.astravia.dev/app";

function requireValue(env, key, provider) {
	const value = env[key]?.trim();
	if (!value) {
		throw new Error(`[update-publish] ${key} is required when ASTRAVIA_UPDATE_PROVIDER=${provider}`);
	}
	return value;
}

function normalizeHttpUrl(rawUrl) {
	const url = new URL(rawUrl);
	if (url.protocol !== "https:" && url.protocol !== "http:") {
		throw new Error("[update-publish] ASTRAVIA_UPDATE_URL must use http or https");
	}
	return url.toString().replace(/\/+$/, "");
}

export function resolveUpdatePublishConfig(env = process.env) {
	const provider = (env.ASTRAVIA_UPDATE_PROVIDER?.trim() || DEFAULT_UPDATE_PROVIDER).toLowerCase();
	if (!SUPPORTED_PROVIDERS.has(provider)) {
		throw new Error(
			`[update-publish] unsupported ASTRAVIA_UPDATE_PROVIDER=${provider}; expected generic or github`,
		);
	}
	if (provider === "generic") {
		return {
			provider: "generic",
			url: normalizeHttpUrl(env.ASTRAVIA_UPDATE_URL?.trim() || DEFAULT_UPDATE_URL),
			useMultipleRangeRequest: true,
		};
	}

	return {
		provider: "github",
		owner: requireValue(env, "ASTRAVIA_UPDATE_GITHUB_OWNER", provider),
		repo: requireValue(env, "ASTRAVIA_UPDATE_GITHUB_REPO", provider),
		releaseType: "release",
	};
}

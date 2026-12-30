/**
 * System proxy settings expressed as proxy environment variables.
 *
 * Child processes such as the im-gateway sidecar (Go) and plugin CLIs (gh,
 * git, curl) honour HTTPS_PROXY / HTTP_PROXY / NO_PROXY and nothing else. They
 * do not read the macOS or Windows system proxy settings. Electron/Chromium
 * does, so on a machine where a proxy is configured system-wide but not
 * exported into the environment, Astravia itself reaches the network while the
 * child dials direct and fails — Discord surfaces this as
 * `Get "https://discord.com/api/v9/gateway": EOF` (the TLS handshake being
 * reset), and gh as `error connecting to api.github.com`.
 *
 * We therefore ask Electron to resolve the proxy the way the rest of the app
 * would, and hand the result to the child as environment variables.
 *
 * Limitation: the env vars apply to the whole child process, so a PAC script
 * or a system bypass list that treats hosts differently cannot be represented
 * faithfully — the resolution for the probe URL is applied to all outbound
 * traffic. That matches how the system proxy behaves in the common
 * (non-PAC) case.
 */

/** Env var names Go's http.ProxyFromEnvironment consults, in both casings. */
const PROXY_ENV_KEYS = ["HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy", "ALL_PROXY", "all_proxy"];

/** Hosts the child must always reach directly. */
const NO_PROXY = "127.0.0.1,localhost,::1";

export interface SystemProxyEnv {
	/** Environment variables to merge into the child's env. Empty = none. */
	readonly env: Record<string, string>;
	/**
	 * Why the env looks the way it does. `inherited` means the parent
	 * process already carries an explicit proxy setting, which always wins
	 * over the system resolution.
	 */
	readonly source: "system" | "inherited" | "direct";
	/** Redacted proxy origin for logging; undefined when going direct. */
	readonly proxy?: string;
}

/**
 * Translate one PAC-style resolution string (Electron's
 * `session.resolveProxy` output) into a proxy URL Go understands.
 *
 * Accepts the entries PAC can return — `DIRECT`, `PROXY host:port`,
 * `HTTPS host:port`, `SOCKS`/`SOCKS5 host:port` — and walks a
 * semicolon-separated fallback list, skipping entries Go cannot use
 * (notably SOCKS4). Returns undefined when the result means "go direct".
 */
export function proxyUrlFromPacResult(pacResult: string): string | undefined {
	for (const rawEntry of pacResult.split(";")) {
		const entry = rawEntry.trim();
		if (entry === "" || entry.toUpperCase() === "DIRECT") continue;

		const match = /^(\S+)\s+(\S+)$/.exec(entry);
		if (!match) continue;
		const [, keyword, hostPort] = match;
		if (hostPort === undefined || keyword === undefined) continue;

		switch (keyword.toUpperCase()) {
			case "PROXY":
				return `http://${hostPort}`;
			case "HTTPS":
				return `https://${hostPort}`;
			// Go's ProxyFromEnvironment dials socks5 itself; socks4 has no
			// support, so fall through to the next PAC entry instead.
			case "SOCKS":
			case "SOCKS5":
				return `socks5://${hostPort}`;
			default:
				continue;
		}
	}
	return undefined;
}

/** Whether the parent process already carries an explicit proxy setting. */
export function hasExplicitProxyEnv(env: NodeJS.ProcessEnv): boolean {
	return PROXY_ENV_KEYS.some((key) => (env[key] ?? "").trim() !== "");
}

/**
 * Build the proxy environment for a child process.
 *
 * An explicit proxy already present in the parent environment is left
 * alone: the child inherits it, and silently overriding a deliberate
 * setting would be worse than doing nothing.
 *
 * `probeUrl` is a public HTTPS endpoint the child talks to; it is what Electron
 * is asked about. Any public host answers the same way outside of PAC setups.
 */
export async function resolveSystemProxyEnv(
	resolveProxy: (url: string) => Promise<string>,
	probeUrl: string,
	env: NodeJS.ProcessEnv = process.env,
): Promise<SystemProxyEnv> {
	if (hasExplicitProxyEnv(env)) {
		return { env: {}, source: "inherited" };
	}

	let pacResult: string;
	try {
		pacResult = await resolveProxy(probeUrl);
	} catch {
		// Proxy resolution is best effort: failing it must not stop the
		// child from starting.
		return { env: {}, source: "direct" };
	}

	const proxyUrl = proxyUrlFromPacResult(pacResult);
	if (proxyUrl === undefined) {
		return { env: {}, source: "direct" };
	}

	return {
		env: {
			HTTPS_PROXY: proxyUrl,
			HTTP_PROXY: proxyUrl,
			NO_PROXY,
		},
		source: "system",
		proxy: proxyUrl,
	};
}

/**
 * Default resolver backed by Electron's own proxy resolution, so the
 * child follows exactly what Chromium would do. Imported lazily to keep
 * this module loadable in tests without an Electron runtime.
 */
export async function electronProxyResolver(url: string): Promise<string> {
	const { session } = await import("electron");
	return session.defaultSession.resolveProxy(url);
}

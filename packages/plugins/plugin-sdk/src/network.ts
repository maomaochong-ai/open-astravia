export type PluginNetworkBody =
	| {
			type: "json";
			value: unknown;
	  }
	| {
			type: "multipart";
			fields?: Record<string, string>;
			files?: Array<{
				fieldName: string;
				fileName: string;
				mimeType: string;
				data: string;
			}>;
	  };

export interface PluginNetworkRequest {
	url: string;
	method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
	headers?: Record<string, string>;
	body?: PluginNetworkBody;
	responseType?: "json" | "text" | "base64";
	timeoutMs?: number;
	/**
	 * `"manual"` returns the 3xx response itself, with the absolute target in
	 * `headers.location`, instead of following it. Defaults to `"follow"` (up to 5 hops).
	 * Needs Plugin API `^2.23.0`.
	 */
	redirect?: "follow" | "manual";
	/** Read at most this many body bytes; capped at 32 MiB. Needs Plugin API `^2.23.0`. */
	maxBytes?: number;
	/**
	 * What to do when the body is larger than `maxBytes`: fail (default), or keep the first
	 * `maxBytes` bytes and set `truncated`. Truncating is not allowed for JSON.
	 * Needs Plugin API `^2.23.0`.
	 */
	overflow?: "error" | "truncate";
	/**
	 * How to decode a `text` body. Defaults to UTF-8. `"auto"` follows the byte order mark,
	 * the `Content-Type` charset, then an HTML `<meta charset>`; any other value is an
	 * encoding label such as `"gbk"`. Needs Plugin API `^2.23.0`.
	 */
	encoding?: "auto" | (string & {});
}

export interface PluginNetworkResponse<T = unknown> {
	ok: boolean;
	status: number;
	statusText: string;
	headers: Record<string, string>;
	body: T;
	/** URL of this response after redirects. Undefined before Plugin API 2.23. */
	url?: string;
	/** The body was cut at `maxBytes`. Undefined before Plugin API 2.23. */
	truncated?: boolean;
}

/**
 * Host-mediated network access for trusted plugins.
 *
 * Requests run in the main process so plugins do not depend on renderer CORS
 * behavior. Access requires the `network.fetch` permission and a matching
 * `plugin.json` `network.allowedHosts` declaration.
 */
export interface PluginNetworkApi {
	request<T = unknown>(request: PluginNetworkRequest): Promise<PluginNetworkResponse<T>>;
}

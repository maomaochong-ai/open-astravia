import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { renderBrowserResultPage } from "../mcp/mcp-oauth-host-ui.js";

export interface OAuthCallbackServer {
	readonly redirectUri: string;
	/** 等到带着正确 `state` 的回调；用户拒绝或中止时抛错。 */
	waitForCode(state: string, signal: AbortSignal): Promise<string>;
	close(): void;
}

function listenLoopback(server: Server, host: string, port: number): Promise<number> {
	return new Promise((resolve, reject) => {
		const onError = (error: Error) => reject(error);
		server.once("error", onError);
		server.listen(port, host, () => {
			server.off("error", onError);
			const address = server.address();
			if (!address || typeof address === "string") {
				reject(new Error("OAuth callback server has no port"));
				return;
			}
			resolve(address.port);
		});
	});
}

/** 只在本机回环地址上监听，授权结束就关闭。 */
export async function openOAuthCallbackServer(
	options: { readonly port?: number; readonly host?: "127.0.0.1" | "localhost" } = {},
): Promise<OAuthCallbackServer> {
	let accept: ((params: URLSearchParams) => boolean) | undefined;
	const handler = (request: IncomingMessage, response: ServerResponse): void => {
		const url = new URL(request.url ?? "/", "http://127.0.0.1");
		const params = url.searchParams;
		// 本机其他程序或网页也能访问这个端口：对不上 state 的请求一律不理，继续等真正的回调。
		if (url.pathname !== "/callback" || !accept?.(params)) {
			response.writeHead(404).end();
			return;
		}
		const error = params.get("error_description") ?? params.get("error") ?? undefined;
		response.writeHead(200, { "Content-Type": "text/html; charset=utf-8", Connection: "close" });
		response.end(renderBrowserResultPage(params.has("code"), error));
	};
	const requestedHost = options.host ?? "127.0.0.1";
	// localhost 在不同系统/浏览器上可能解析到 IPv4 或 IPv6：同时监听两个回环地址，
	// 保证 redirectUri 用 localhost 时无论浏览器连哪一族都能到达同一个回调处理。
	const primaryHost = requestedHost === "localhost" ? "127.0.0.1" : requestedHost;
	const servers: Server[] = [createServer(handler)];
	const port = await listenLoopback(servers[0], primaryHost, options.port ?? 0).catch((error: unknown) => {
		servers[0].close();
		throw error;
	});
	if (requestedHost === "localhost") {
		const secondary = createServer(handler);
		try {
			await listenLoopback(secondary, "::1", port);
			servers.push(secondary);
		} catch {
			// 机器未启用 IPv6 回环时仍可用 IPv4 回环。
			try {
				secondary.close();
			} catch {
				// ignore
			}
		}
	}
	return {
		redirectUri: `http://${requestedHost}:${port}/callback`,
		waitForCode: (state, signal) =>
			new Promise<string>((resolve, reject) => {
				const abort = (): void => reject(signal.reason);
				if (signal.aborted) return abort();
				signal.addEventListener("abort", abort, { once: true });
				accept = (params) => {
					if (params.get("state") !== state) return false;
					accept = undefined;
					signal.removeEventListener("abort", abort);
					const code = params.get("code");
					if (code) resolve(code);
					else {
						const reason = params.get("error_description") ?? params.get("error") ?? "no authorization code";
						reject(new Error(`Authorization failed: ${reason}`));
					}
					return true;
				};
			}),
		close: () => {
			for (const server of servers) server.close();
		},
	};
}

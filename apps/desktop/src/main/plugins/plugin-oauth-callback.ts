import { createServer } from "node:http";
import { renderBrowserResultPage } from "../mcp/mcp-oauth-host-ui.js";

export interface OAuthCallbackServer {
	readonly redirectUri: string;
	/** 等到带着正确 `state` 的回调；用户拒绝或中止时抛错。 */
	waitForCode(state: string, signal: AbortSignal): Promise<string>;
	close(): void;
}

/** 只在本机回环地址上监听，授权结束就关闭。 */
export async function openOAuthCallbackServer(
	options: { readonly port?: number; readonly host?: "127.0.0.1" | "localhost" } = {},
): Promise<OAuthCallbackServer> {
	let accept: ((params: URLSearchParams) => boolean) | undefined;
	const server = createServer((request, response) => {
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
	});
	await new Promise<void>((resolve, reject) => {
		server.once("error", reject);
		server.listen(options.port ?? 0, "127.0.0.1", resolve);
	});
	const address = server.address();
	if (!address || typeof address === "string") throw new Error("OAuth callback server has no port");
	return {
		redirectUri: `http://${options.host ?? "127.0.0.1"}:${address.port}/callback`,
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
			server.close();
		},
	};
}

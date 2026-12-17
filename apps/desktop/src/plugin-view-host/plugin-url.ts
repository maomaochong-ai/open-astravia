import type { RemotePluginBundle } from "./protocol";

/**
 * `/plugins/<id>/<revision>/<path>`：与原生拦截的 URL 布局一致，每一段单独转义。
 * `..` 会被 URL 解析器折叠成越出插件目录的路径，所以直接拒绝，不替清单悄悄改写。
 */
export function pluginFileUrl(
	bundle: Pick<RemotePluginBundle, "id" | "revision">,
	path: string,
	baseUrl: string,
): string {
	const pathSegments = path.split("/").filter((segment) => segment !== "" && segment !== ".");
	if (pathSegments.includes("..")) throw new Error(`Plugin file path leaves the plugin directory: ${path}`);
	const segments = [bundle.id, bundle.revision, ...pathSegments];
	return new URL(`/plugins/${segments.map(encodeURIComponent).join("/")}`, baseUrl).href;
}

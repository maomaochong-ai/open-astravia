import { resolve } from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import { HOST_SPECIFIERS, SHIM_PREFIX } from "./src/plugin-view-host/host-specifiers";

/**
 * 手机端插件视图宿主页面（0173）：在手机 WebView 里加载第三方插件的 Module Federation 包，
 * 与桌面渲染进程共享同一份 React / @astravia-org/* 单例。构建到 dist/plugin-view-host/，
 * 由桌面经远程连接提供给手机；所有资源都是相对路径，页面在哪个前缀下都能用。
 */

// 已构建插件里的静态 import（如 `from "astravia-host://plugin-sdk"`）在桌面由 Electron 协议提供，
// WebView 里没有这个协议。用 import map 把它们改指向同一个 bundle 里的 shim 入口，
// shim 与页面共用同一份 chunk，因此插件拿到的模块实例就是宿主共享的那一份。
function hostImportMap(): Plugin {
	return {
		name: "astravia-plugin-view-host-import-map",
		transformIndexHtml: {
			order: "post",
			handler(_html, context) {
				const imports: Record<string, string> = {};
				for (const chunk of Object.values(context.bundle ?? {})) {
					if (chunk.type !== "chunk" || !chunk.isEntry || !chunk.name.startsWith(SHIM_PREFIX)) continue;
					for (const specifier of HOST_SPECIFIERS[chunk.name.slice(SHIM_PREFIX.length)] ?? []) {
						imports[specifier] = `./${chunk.fileName}`;
					}
				}
				if (Object.keys(imports).length === 0) return [];
				// 必须是第一个脚本：import map 之后才开始解析的模块请求才会被它改写。
				return [
					{
						tag: "script",
						attrs: { type: "importmap" },
						children: JSON.stringify({ imports }),
						injectTo: "head-prepend",
					},
				];
			},
		},
	};
}

export default defineConfig({
	esbuild: { target: "safari17" },
	plugins: [react(), tailwindcss(), hostImportMap()],
	root: "src/plugin-view-host",
	base: "./",
	build: {
		outDir: resolve(process.cwd(), "dist/plugin-view-host"),
		emptyOutDir: true,
		sourcemap: false,
		target: "safari17",
		rollupOptions: {
			input: {
				main: resolve(__dirname, "src/plugin-view-host/index.html"),
				...Object.fromEntries(
					Object.keys(HOST_SPECIFIERS).map((name) => [
						`${SHIM_PREFIX}${name}`,
						resolve(__dirname, `src/plugin-view-host/shims/${name}.ts`),
					]),
				),
			},
			// 入口只被 import map 引用；不然 Rollup 会把只导出的 shim 当成可裁掉的空入口。
			preserveEntrySignatures: "exports-only",
		},
	},
});

import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { defineConfig } from "vitest/config";

/**
 * 渲染器与组件必须共用同一份 React。
 *
 * radix、lucide、react-remove-scroll、use-sidecar 这些是 **CJS** 包：Vite 只转译它们的源码，
 * 不会改写其中的 `require("react")`，所以 `resolve.alias` 与 `server.deps.inline` 都管不到
 * 这些调用——它们由 node 自己从仓库根解析，拿到 workspace 共用的那一份。
 * 本插件曾在 node_modules 里单独装一份 19.1.1，`useMemo` 于是读的是另一个 dispatcher，
 * 渲染任何宿主组件都报 `Invalid hook call`。
 *
 * 因此 alias 要钉的不是「插件自己那份」，而是 **node 会给 CJS 依赖找到的那一份**：
 * 从 `packages/ui`（所有宿主组件与 radix 的共同来源）解析出来的 react / react-dom。
 * 换包管理器或升级 React 时这里会跟着变，不需要记住哪个 bun hash。
 */
const hostRequire = createRequire(resolve(__dirname, "../../../ui/package.json"));
const hostReact = hostRequire.resolve("react");
const hostReactDom = hostRequire.resolve("react-dom");
const hostReactDir = dirname(hostReact);
const hostReactDomDir = dirname(hostReactDom);

export default defineConfig({
	esbuild: { jsx: "automatic" },
	resolve: {
		// 宿主组件（SegmentedControl 等）依赖 motion，它自带一份 React 解析路径；
		// 不一起去重会拿到第二个 React 实例，渲染时 useContext 为 null。
		dedupe: ["react", "react-dom", "motion", "framer-motion"],
		alias: [
			{ find: /^react$/, replacement: hostReact },
			{ find: /^react\/(.+)$/, replacement: `${hostReactDir}/$1` },
			{ find: /^react-dom$/, replacement: hostReactDom },
			{ find: /^react-dom\/(.+)$/, replacement: `${hostReactDomDir}/$1` },
		],
	},
	ssr: { resolve: { mainFields: ["module", "main"] } },
	// 宿主主题与插件从仓库根 node_modules 引带 `?url` 的 SVG（@lobehub/icons-static-svg），
	// 不放开仓库根会以 Denied ID 拒掉，整套用例在收集阶段就挂。
	server: {
		fs: { allow: [resolve(__dirname, "../../../..")] },
	},
	test: {
		setupFiles: ["./test/setup.ts"],
		include: ["test/**/*.test.{ts,tsx}"],
		// 这些用例在临时仓库里跑真实 git（快照、numstat、reset）。Windows 上
		// 一次快照要几百毫秒，几次叠加就超过默认的 5s——那是机器慢，不是行为错。
		testTimeout: 30_000,
		hookTimeout: 30_000,
		// ESM dependencies use Vite's deduplication; setup.ts handles CJS peers.
		server: {
			deps: {
				inline: [
					"radix-ui",
					/@radix-ui\//,
					/@floating-ui\//,
					"lucide-react",
					/@lobehub\//,
					/react-remove-scroll/,
					"react-style-singleton",
					"use-callback-ref",
					"use-sidecar",
				],
			},
		},
	},
});

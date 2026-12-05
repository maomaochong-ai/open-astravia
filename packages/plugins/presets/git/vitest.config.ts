import { resolve } from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
	esbuild: { jsx: "automatic" },
	resolve: {
		// 宿主组件（SegmentedControl 等）依赖 motion，它自带一份 React 解析路径；
		// 不一起去重会拿到第二个 React 实例，渲染时 useContext 为 null。
		dedupe: ["react", "react-dom", "motion", "framer-motion"],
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

import { defineConfig } from "vitest/config";

export default defineConfig({
	esbuild: { jsx: "automatic" },
	resolve: {
		// 宿主组件（StageDialogContent 等）依赖 motion 与 radix，它们自带一份 React 解析路径；
		// 不一起去重会拿到第二个 React 实例，渲染时 hooks 为 null。
		dedupe: ["react", "react-dom", "motion", "framer-motion"],
	},
	ssr: { resolve: { mainFields: ["module", "main"] } },
	test: {
		environment: "happy-dom",
		setupFiles: ["./test/setup.ts"],
		include: ["test/**/*.test.ts", "test/**/*.test.tsx"],
		/**
		 * 这个包的测试大量真起 runner 子进程跑 git（history-*、peek、runner 物化）。
		 * 单独跑单条 0.3~2s，整个包并行时会被压到 5s 以上——默认上限会把「慢」报成「坏」。
		 * 与 apps/desktop 里 todo-tab 那类用例同一处理：给足够余量，不放宽任何断言。
		 */
		testTimeout: 30_000,
		// ESM dependencies use Vite's deduplication; setup.ts handles CJS peers.
		server: {
			deps: {
				inline: [
					"radix-ui",
					/@radix-ui\//,
					/@floating-ui\//,
					"lucide-react",
					/react-remove-scroll/,
					"react-style-singleton",
					"use-callback-ref",
					"use-sidecar",
				],
			},
		},
	},
});

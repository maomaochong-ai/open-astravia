import { defineConfig } from "vitest/config";

export default defineConfig({
	test: {
		environment: "happy-dom",
		include: ["test/**/*.test.ts", "test/**/*.test.tsx"],
		/**
		 * 这个包的测试大量真起 runner 子进程跑 git（history-*、peek、runner 物化）。
		 * 单独跑单条 0.3~2s，整个包并行时会被压到 5s 以上——默认上限会把「慢」报成「坏」。
		 * 与 apps/desktop 里 todo-tab 那类用例同一处理：给足够余量，不放宽任何断言。
		 */
		testTimeout: 30_000,
	},
});

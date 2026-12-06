import { defineConfig } from "vitest/config";

/**
 * 本包只测自己 `src/**` 下的东西，`environment` 由各测试文件的 `@vitest-environment`
 * docblock 决定（渲染测试用 jsdom，纯逻辑留在 node 默认值），因此这里不设 `test`。
 *
 * `esbuild.jsx` 显式写死：`@astravia-org/ui` 以 TSX 源码形式被本包依赖与转译，而 Vite 按
 * 「文件就近的 tsconfig」决定 JSX 运行时，并且会跳过 `node_modules` 里的 tsconfig
 * （`tsconfck` 的 `ignoreNodeModules`）。Windows 上 bun 的 workspace 依赖落在
 * `node_modules/@astravia-org/ui` 这种实体目录里，tsconfig 读不到就退回经典运行时，
 * 渲染这些组件时报 `React is not defined`。声明成 `automatic` 与各包 tsconfig 的
 * `jsx: react-jsx` 等价，只是不再取决于路径。
 */
export default defineConfig({
	esbuild: { jsx: "automatic" },
});

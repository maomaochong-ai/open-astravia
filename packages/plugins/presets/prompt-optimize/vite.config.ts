import tailwindcss from "@tailwindcss/vite";
import { astraviaPluginFederation } from "@astravia-org/plugin-vite";
import { defineConfig } from "vite";

export default defineConfig({
	plugins: [
		tailwindcss(),
		astraviaPluginFederation({
			name: "prompt_optimize",
			entry: "./src/index.tsx",
			hostUi: true,
			// 设置页与舞台浮层复用宿主的 theme-ui 组件；不挂 shared 时插件会自带一份实例。
			hostThemeUi: true,
		}),
	],
	esbuild: {
		jsx: "automatic",
		jsxImportSource: "react",
	},
});

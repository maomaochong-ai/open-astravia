import tailwindcss from "@tailwindcss/vite";
import { astraviaPluginFederation } from "@astravia-org/plugin-vite";
import { defineConfig } from "vite";

export default defineConfig({
	plugins: [
		tailwindcss(),
		astraviaPluginFederation({
			name: "git",
			entry: "./src/index.tsx",
			hostUi: true,
			// 设置页与二进制预览复用宿主的 theme-ui 组件（SettingSection、FilePreview 等），
			// 不挂为 shared 时插件会自带一份实例，FilePreview 的宿主预览上下文读不到。
			hostThemeUi: true,
		}),
	],
	esbuild: {
		jsx: "automatic",
		jsxImportSource: "react",
	},
});

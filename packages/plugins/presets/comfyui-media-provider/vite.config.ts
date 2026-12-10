import tailwindcss from "@tailwindcss/vite";
import { astraviaPluginFederation } from "@astravia-org/plugin-vite";
import { defineConfig } from "vite";

export default defineConfig({
	plugins: [
		tailwindcss(),
		astraviaPluginFederation({
			name: "comfyui_media_provider",
			entry: "./src/index.tsx",
			hostUi: true,
			// 设置页复用宿主的 SettingSection / Input / Button，与「更多选项」里其他插件页同一套外观。
			hostThemeUi: true,
		}),
	],
	esbuild: {
		jsx: "automatic",
		jsxImportSource: "react",
	},
});

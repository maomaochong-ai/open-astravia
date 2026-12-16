import { readdirSync, readFileSync } from "node:fs";
import path, { resolve } from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import ts from "typescript";
import { defineConfig, loadEnv, type Plugin } from "vite";
import { createSentryBuildSetup, readValue } from "./sentry-vite";
import {
	resolveSpeechInputBuildConfig,
	SPEECH_INPUT_ENABLED_ENV,
} from "./scripts/speech-input-build-config.js";

// workspace 包是源码：它们必须由 Vite 直编，不能被预打包成 deps 缓存。本机 bun 没有 symlink
// 权限时这些包会被装成 node_modules 里的实体目录，扫描器据此把它们当第三方依赖打进
// `@astravia-org_theme-ui_*.js`，于是源码改动要等缓存失效才生效，甚至页面拿着旧导出报错。
// 显式 exclude 后，解析到 packages/* 的真实路径与直编 id 一致，HMR 与首次启动都直接读源码。
function listWorkspacePackageNames(): string[] {
	const repoRoot = resolve(__dirname, "../..");
	let rootManifest: { workspaces?: string[] };
	try {
		rootManifest = JSON.parse(readFileSync(resolve(repoRoot, "package.json"), "utf8"));
	} catch {
		return [];
	}
	const names: string[] = [];
	for (const pattern of rootManifest.workspaces ?? []) {
		const dirs = pattern.endsWith("/*")
			? readdirSync(resolve(repoRoot, pattern.slice(0, -2)), { withFileTypes: true })
					.filter((entry) => entry.isDirectory())
					.map((entry) => `${pattern.slice(0, -2)}/${entry.name}`)
			: [pattern];
		for (const dir of dirs) {
			try {
				const manifest = JSON.parse(readFileSync(resolve(repoRoot, dir, "package.json"), "utf8"));
				if (typeof manifest.name === "string") names.push(manifest.name);
			} catch {
				// 不是包或者是生成目录，跳过。
			}
		}
	}
	return names;
}

// 被 exclude 的包不会进预打包扫描：它们在运行中被直编时盖到的第三方依赖会晚一步出现，
// Vite 于是二次预打包并 reload 一次，正在懒加载的路由 chunk 拿到 Failed to fetch 落到错误页。
// 这里列出 theme-ui 直编后才会被发现的依赖（CodeMirror 的语言包），让首次扫描就打包完。
// 新增语言时把对应 specifier 补进本数组即可（不补只会多一次 reload，不会渲染错）。
const workspaceRuntimeDependencies = [
	"@codemirror/lang-css",
	"@codemirror/lang-html",
	"@codemirror/lang-javascript",
	"@codemirror/lang-json",
	"@codemirror/lang-markdown",
	"@codemirror/lang-python",
	"@codemirror/lang-xml",
	"@codemirror/lang-yaml",
	"@codemirror/legacy-modes/mode/clike",
	"@codemirror/legacy-modes/mode/dockerfile",
	"@codemirror/legacy-modes/mode/go",
	"@codemirror/legacy-modes/mode/lua",
	"@codemirror/legacy-modes/mode/properties",
	"@codemirror/legacy-modes/mode/r",
	"@codemirror/legacy-modes/mode/ruby",
	"@codemirror/legacy-modes/mode/rust",
	"@codemirror/legacy-modes/mode/sass",
	"@codemirror/legacy-modes/mode/shell",
	"@codemirror/legacy-modes/mode/sql",
	"@codemirror/legacy-modes/mode/swift",
	"@codemirror/legacy-modes/mode/toml",
];

function themeDevelopmentReload(): Plugin {
	const themeSourceDir = resolve(__dirname, "../../packages/themes/builtin/xianxia/src");
	return {
		name: "astravia-theme-development-reload",
		configureServer(server) {
			const reloadRenderer = (file: string): void => {
				const relativePath = path.relative(themeSourceDir, file);
				if (relativePath.startsWith("..") || path.isAbsolute(relativePath)) return;
				server.ws.send({ type: "full-reload" });
			};
			server.watcher.add(themeSourceDir);
			server.watcher.on("add", reloadRenderer);
			server.watcher.on("change", reloadRenderer);
			server.watcher.on("unlink", reloadRenderer);
			server.httpServer?.once("close", () => {
				server.watcher.off("add", reloadRenderer);
				server.watcher.off("change", reloadRenderer);
				server.watcher.off("unlink", reloadRenderer);
			});
		},
	};
}

function hostApiAccessTransform(): Plugin {
	const rendererRoot = path.resolve(__dirname, "src/renderer").replaceAll("\\", "/");
	const hostApiModule = `${rendererRoot}/shared/host-api.ts`;
	return {
		name: "astravia-host-api-access",
		enforce: "pre",
		transform(code, id) {
			const cleanId = id.split("?", 1)[0]?.replaceAll("\\", "/");
			if (!cleanId?.startsWith(`${rendererRoot}/`) || cleanId === hostApiModule || !/\.tsx?$/.test(cleanId)) {
				return null;
			}
			// 只有真的访问了 `window.astravia` 的模块才需要重写。先做一次字符串预筛，
			// 避免为每个模块都建一次 TypeScript AST——开发态每次请求都会走这个钩子。
			if (!code.includes("window.astravia")) return null;

			const scriptKind = cleanId.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
			const sourceFile = ts.createSourceFile(cleanId, code, ts.ScriptTarget.Latest, true, scriptKind);
			const replacements: Array<{ start: number; end: number }> = [];
			const visit = (node: ts.Node): void => {
				if (
					ts.isPropertyAccessExpression(node) &&
					node.name.text === "astravia" &&
					ts.isIdentifier(node.expression) &&
					node.expression.text === "window"
				) {
					replacements.push({ start: node.getStart(sourceFile), end: node.getEnd() });
				}
				ts.forEachChild(node, visit);
			};
			visit(sourceFile);
			if (replacements.length === 0) return null;

			let transformed = code;
			for (const replacement of replacements.sort((left, right) => right.start - left.start)) {
				transformed = `${transformed.slice(0, replacement.start)}__astraviaHostApi${transformed.slice(replacement.end)}`;
			}
			return {
				code: `import { hostApi as __astraviaHostApi } from "@shared/host-api";\n${transformed}`,
				map: null,
			};
		},
	};
}

export default defineConfig(({ mode }) => {
	const env = loadEnv(mode, process.cwd(), "ASTRAVIA_");
	for (const [key, value] of Object.entries(process.env)) {
		if (key.startsWith("ASTRAVIA_") && value !== undefined) env[key] = value;
	}
	const speechInputBuildConfig = resolveSpeechInputBuildConfig({ env });
	const themeDevelopmentEnabled =
		(process.env.ASTRAVIA_THEME_DEV_SERVER ?? env.ASTRAVIA_THEME_DEV_SERVER) === "1";
	const rawDevServerPort = process.env.ASTRAVIA_DESKTOP_DEV_PORT ?? env.ASTRAVIA_DESKTOP_DEV_PORT ?? "3020";
	const devServerPort = Number(rawDevServerPort);
	if (!Number.isInteger(devServerPort) || devServerPort < 1 || devServerPort > 65_535) {
		throw new Error(`Invalid ASTRAVIA_DESKTOP_DEV_PORT: ${rawDevServerPort}`);
	}
	// 外观「界面主题」区段：默认隐藏；ASTRAVIA_SHOW_UI_THEME=true 时展示（shell > .env）
	const showUiTheme = process.env.ASTRAVIA_SHOW_UI_THEME ?? env.ASTRAVIA_SHOW_UI_THEME ?? "";
	const sentry = createSentryBuildSetup(env, "dist/renderer");

	return {
		define: {
			"process.env.ASTRAVIA_SHOW_UI_THEME": JSON.stringify(showUiTheme),
			// 云服务构建期开关：默认 false（lite）；只有 ASTRAVIA_CLOUD_ENABLED=true 才产出完全体。
			// cloud 分支经常量折叠被整体裁掉（含动态 import 的 chunk）。
			"process.env.ASTRAVIA_CLOUD_ENABLED": JSON.stringify(
				(process.env.ASTRAVIA_CLOUD_ENABLED ?? env.ASTRAVIA_CLOUD_ENABLED) === "true" ? "true" : "false",
			),
			[`process.env.${SPEECH_INPUT_ENABLED_ENV}`]: JSON.stringify(String(speechInputBuildConfig.enabled)),
			"process.env.ASTRAVIA_SENTRY_ENABLED": JSON.stringify(
				readValue(env, "ASTRAVIA_SENTRY_DSN") ? "true" : "false",
			),
			"process.env.ASTRAVIA_POSTHOG_KEY": JSON.stringify(readValue(env, "ASTRAVIA_POSTHOG_KEY") ?? ""),
			"process.env.ASTRAVIA_POSTHOG_HOST": JSON.stringify(readValue(env, "ASTRAVIA_POSTHOG_HOST") ?? ""),
			"process.env.ASTRAVIA_POSTHOG_REPLAY_ENABLED": JSON.stringify(
				readValue(env, "ASTRAVIA_POSTHOG_REPLAY_ENABLED") ?? "",
			),
			"process.env.ASTRAVIA_POSTHOG_REPLAY_SAMPLE_RATE": JSON.stringify(
				readValue(env, "ASTRAVIA_POSTHOG_REPLAY_SAMPLE_RATE") ?? "",
			),
		},
		plugins: [
			hostApiAccessTransform(),
			react(),
			tailwindcss(),
			...(themeDevelopmentEnabled ? [themeDevelopmentReload()] : []),
			...sentry.plugins,
		],
		root: "src/renderer",
		base: "./",
		resolve: {
			alias: {
				"@shared": path.resolve(__dirname, "./src/renderer/shared"),
				"@domains": path.resolve(__dirname, "./src/renderer/domains"),
				"@cloud": path.resolve(__dirname, "./src/renderer/cloud"),
				"@astravia/remote-desktop": path.resolve(__dirname, "../../packages/remote-desktop/src/index.ts"),
				"@": path.resolve(__dirname, "./src"),
			},
			// 各 workspace 包（theme-ui / ui）在各自 node_modules 下有独立 react 入口；
			// 不 dedupe 时按解析路径分别实例化，theme 渲染会报 Invalid hook call。
			// react 之外 lexical 同样在根与应用 node_modules 各有一份；两份 lexical 的
			// “当前编辑器状态” 互不可见，composer 会报 Unable to find an active editor state。
			dedupe: [
				"react",
				"react-dom",
				"lexical",
				"@lexical/clipboard",
				"@lexical/html",
				"@lexical/link",
				"@lexical/list",
				"@lexical/markdown",
				"@lexical/react",
				"@lexical/rich-text",
				"@lexical/selection",
				"@lexical/table",
				"@lexical/text",
				"@lexical/utils",
			],
		},
		// 根 node_modules 里的 CJS 包（react-markdown → hast-util-to-jsx-runtime 链路）
		// 不预打包时 Vite 按原生 ESM 直接送到浏览器，命名空间没有 default，路由 chunk 报
		// “does not provide an export named 'default'” 并拖垮整个 renderer。
		optimizeDeps: {
			include: [
				"debug",
				"extend",
				"ms",
				"style-to-js",
				"style-to-object",
				...workspaceRuntimeDependencies,
			],
			// workspace 包一律直编：预打包会在 node_modules/.vite/deps 里留一份快照，
			// 源码改了页面还用旧的（典型症状：缺少某个刚加的导出）。
			exclude: listWorkspacePackageNames(),
			// 被 exclude 的包不参与预打包扫描，所以只保留入口 html；它们的第三方依赖由上面的
			// workspaceRuntimeDependencies 盖住，否则会在运行中二次预打包并 reload 一次。
			entries: [
				"index.html",
				"pet.html",
				"quickpanel.html",
				"onboarding.html",
				"remote-desktop-host.html",
			],
		},
		worker: {
			format: "es",
		},
		build: {
			// renderer 必须落到 dist/renderer：prepare-pack 按 DESKTOP_BUILD_OUTPUTS 从
			// 那里拷贝，sentry 的来源映射也盯这个目录。不写 outDir 时 vite 会按 root
			// （src/renderer）输出到 src/renderer/dist，打包阶段直接 ENOENT。
			outDir: resolve(__dirname, "dist/renderer"),
			emptyOutDir: false,
			sourcemap: sentry.enabled ? "hidden" : false,
			rollupOptions: {
				input: {
					main: resolve(__dirname, "src/renderer/index.html"),
					pet: resolve(__dirname, "src/renderer/pet.html"),
					quickpanel: resolve(__dirname, "src/renderer/quickpanel.html"),
					onboarding: resolve(__dirname, "src/renderer/onboarding.html"),
					"remote-desktop-host": resolve(__dirname, "src/renderer/remote-desktop-host.html"),
				},
			},
		},
		server: {
			// Keep off 3000 (apps/site Next) and 3010 (xianxia theme dev).
			host: "127.0.0.1",
			port: devServerPort,
			strictPort: true,
			warmup: {
				clientFiles: ["./main.tsx", "./renderApp.tsx", "./domains/conversation/components/NewSessionPage.tsx"],
			},
		},
	};
});

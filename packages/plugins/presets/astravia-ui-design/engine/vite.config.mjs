// Astravia Design Engine — shared vite template (materialized to ~/.astravia/design-engine/<version>/).
// The design bundle dir (x.astd/) is mounted via the ASTRAVIA_DESIGN_SRC env var; the engine itself
// never contains user content. See ADR-0053.
import { readdirSync, watch } from "node:fs";
import { dirname, resolve, relative } from "node:path";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const engineRoot = dirname(fileURLToPath(import.meta.url));
const designRoot = resolve(process.env.ASTRAVIA_DESIGN_SRC ?? resolve(process.cwd(), "design"));
const designRootPosix = designRoot.replaceAll("\\", "/");

/**
 * Babel plugin: tag every JSX element in design sources with
 * `data-astravia-design-source="frames/login.tsx:42"` so the canvas can map a selected DOM
 * node back to its exact source location. Dev-serve only — production/export
 * builds stay clean.
 */
function astraviaDesignSourceAttr({ types: t }) {
	return {
		name: "astravia-design-source-attr",
		visitor: {
			JSXOpeningElement(path, state) {
				const filename = state.filename ? state.filename.replaceAll("\\", "/") : null;
				if (!filename || !filename.startsWith(designRootPosix)) return;
				const loc = path.node.loc;
				if (!loc) return;
				const already = path.node.attributes.some(
					(attr) => t.isJSXAttribute(attr) && attr.name.name === "data-astravia-design-source",
				);
				if (already) return;
				const rel = relative(designRoot, state.filename).replaceAll("\\", "/");
				path.node.attributes.push(
					t.jsxAttribute(t.jsxIdentifier("data-astravia-design-source"), t.stringLiteral(`${rel}:${loc.start.line}`)),
				);
			},
		},
	};
}

/**
 * Inject the design dir as a Tailwind `@source` so utility classes in frames are detected.
 *
 * design.json is carved out: @tailwindcss/vite answers a change to any scanned file
 * that is not a JS/CSS module with a full-reload of every page, and the canvas
 * rewrites that manifest after every zoom, pan and frame move. Left in, each
 * gesture reloaded every live frame ~1s after it ended — a white flash on the
 * selected frame. The manifest holds layout only, never class names.
 */
function astraviaDesignThemeSource() {
	return {
		name: "astravia-design-theme-source",
		enforce: "pre",
		transform(code, id) {
			if (!id.replaceAll("\\", "/").endsWith("src/styles.css")) return null;
			return code.replace(
				"/*__ASTRAVIA_DESIGN_SOURCE__*/",
				`@source "${designRootPosix}";\n@source not "${designRootPosix}/design.json";`,
			);
		},
	};
}

const FRAMES_MODULE_ID = "virtual:astravia-design-frames";
const RESOLVED_FRAMES_MODULE_ID = `\0${FRAMES_MODULE_ID}`;

/**
 * The frame table (`virtual:astravia-design-frames`): one lazy loader per `frames/*.tsx`.
 *
 * This used to be `import.meta.glob("@design/frames/*.tsx")` in main.tsx, but
 * vite turns each matched file into a POSIX path RELATIVE to the importer. On
 * Windows, with the engine on C: and the design on D:, that comes out as
 * `../../../D:/…/frames/x.tsx`, which resolves nowhere: main.tsx 500s and every
 * frame renders blank. Here each import goes through the `@design` alias
 * instead, which resolves to an absolute path and is served as `/@fs/D:/…` —
 * no relative path between drives is ever computed.
 *
 * Keys keep the old glob's shape (`…/frames/<name>.tsx`); main.tsx only reads
 * the file name.
 */
function astraviaDesignFrames() {
	const listFrames = () => {
		try {
			return readdirSync(resolve(designRoot, "frames"), { withFileTypes: true })
				.filter((entry) => entry.isFile() && !entry.name.startsWith(".") && entry.name.endsWith(".tsx"))
				.map((entry) => entry.name)
				.sort();
		} catch {
			return []; // no frames dir yet
		}
	};
	return {
		name: "astravia-design-frames",
		resolveId(id) {
			return id === FRAMES_MODULE_ID ? RESOLVED_FRAMES_MODULE_ID : null;
		},
		load(id) {
			if (id !== RESOLVED_FRAMES_MODULE_ID) return null;
			const entries = listFrames().map((name) => {
				const spec = JSON.stringify(`@design/frames/${name}`);
				return `\t${spec}: () => import(${spec}),`;
			});
			return `export const frameLoaders = {\n${entries.join("\n")}\n};\n`;
		},
	};
}

/**
 * Reload when a design source file is ADDED or REMOVED (anywhere under the
 * design dir — frames/, components/, assets/, the root files).
 *
 * Design sources live OUTSIDE the vite root, and vite watches out-of-root files
 * one at a time as they are served (`ensureWatchedFile`). A brand-new file is
 * therefore watched by nobody, and two things go stale at once:
 *
 * - The frame table (`virtual:astravia-design-frames`, see {@link astraviaDesignFrames}) is built
 *   once and cached in the module graph. Without an invalidation, every
 *   freshly loaded iframe keeps getting the stale frame table
 *   ("Frame not found") until the server restarts.
 * - src/styles.css rescans the whole `@source` dir on every re-transform, but
 *   nothing asks it to re-transform: no HMR update ever names the stylesheet.
 *   The new file then renders against a stylesheet that predates it — every
 *   utility class only that file introduces is missing, which reads as a
 *   scrambled layout until the server restarts.
 *
 * Handing the directory to vite's own watcher does not help: an `add()` during
 * `configureServer` is dropped (it only takes effect once `listen()` has
 * resolved, which no plugin hook lines up with). So watch the directory
 * directly and invalidate by hand.
 *
 * Only the file SET matters here: edits keep flowing through vite's normal HMR
 * untouched, and that path already rebuilds the stylesheet.
 */
function astraviaDesignWatchDesign() {
	const stylesId = `${engineRoot.replaceAll("\\", "/")}/src/styles.css`;
	/**
	 * Dot-prefixed entries are skipped on purpose: `.snapshots/` is written on
	 * every canvas capture, and reloading on it would loop capture ↔ reload.
	 *
	 * `node_modules/` is skipped for cost, not correctness (ADR-0068): a design
	 * declaring two libraries goes from 4 files to 7000+, and this walk runs on
	 * every settle. Nothing in there is a design source, and a dependency change
	 * already reaches the client through package.json moving in this same set.
	 */
	// 非渲染文档/元数据文件不触发整页 full-reload（点开头文件如 .notes.json / .snapshots/ / .history/ 已由前缀跳过）。
	const IGNORED_NON_RENDER_FILES = new Set(["DESIGN.md", "direction.json"]);
	const isIgnoredPath = (relPath) =>
		relPath
			.replaceAll("\\", "/")
			.split("/")
			.some((seg) => seg.startsWith(".") || seg === "node_modules") ||
		IGNORED_NON_RENDER_FILES.has(relPath.replaceAll("\\", "/"));
	const listSources = (dir, prefix, out) => {
		for (const entry of readdirSync(dir, { withFileTypes: true })) {
			if (entry.name.startsWith(".") || entry.name === "node_modules") continue;
			const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
			if (!prefix && IGNORED_NON_RENDER_FILES.has(entry.name)) continue;
			if (entry.isDirectory()) listSources(`${dir}/${entry.name}`, rel, out);
			else out.push(rel);
		}
		return out;
	};
	const snapshot = () => {
		try {
			return listSources(designRoot, "", []).sort().join("\n");
		} catch {
			return "";
		}
	};
	const framesOf = (list) =>
		list
			.split("\n")
			.filter((rel) => rel.startsWith("frames/") && rel.endsWith(".tsx"))
			.join("\n");
	return {
		name: "astravia-design-watch-design",
		apply: "serve",
		configureServer(server) {
			let known = snapshot();
			let timer = null;
			let watcher;
			/**
			 * 依赖清单变了（ADR-0068 的 astravia_design_install）。
			 *
			 * 单独一个标记，因为下面的判据是**文件集合**变没变：第一次装包会新增
			 * package-lock.json 所以能被看见，第二次装包只是改写这两个文件的内容，
			 * 集合一模一样——不特判的话画布收不到任何通知，新装的包要等下一次改源码
			 * 才生效。
			 */
			let dependenciesChanged = false;
			try {
				watcher = watch(designRoot, { recursive: true }, (_event, filename) => {
					// Skip the noisy dirs before touching the disk (see listSources).
					// An npm install writes thousands of files under node_modules; on
					// platforms whose recursive watch reports them individually, every
					// one would schedule another full-tree walk.
					if (filename && isIgnoredPath(filename)) return;
					const base = (filename ?? "").replaceAll("\\", "/").split("/").pop();
					if (base === "package.json" || base === "package-lock.json") dependenciesChanged = true;
					// fs.watch fires several times per write; settle first, then diff.
					if (timer) clearTimeout(timer);
					timer = setTimeout(() => {
						timer = null;
						const next = snapshot();
						if (next === known && !dependenciesChanged) return;
						dependenciesChanged = false;
						const framesChanged = framesOf(next) !== framesOf(known);
						known = next;
						const environment = server.environments.client;
						if (framesChanged) {
							const mod = environment.moduleGraph.getModuleById(RESOLVED_FRAMES_MODULE_ID);
							if (mod) environment.moduleGraph.invalidateModule(mod);
						}
						// ?direct / ?inline variants each get their own module node.
						for (const cssMod of environment.moduleGraph.getModulesByFile(stylesId) ?? []) {
							environment.moduleGraph.invalidateModule(cssMod);
						}
						environment.hot.send({ type: "full-reload", path: "*" });
					}, 60);
				});
			} catch {
				return; // no design dir yet: it was just scaffolded, the server restarts with it
			}
			server.httpServer?.once("close", () => {
				if (timer) clearTimeout(timer);
				watcher.close();
			});
		},
	};
}

export default defineConfig(({ command }) => ({
	plugins: [
		react(command === "serve" ? { babel: { plugins: [astraviaDesignSourceAttr] } } : {}),
		astraviaDesignThemeSource(),
		astraviaDesignFrames(),
		astraviaDesignWatchDesign(),
		tailwindcss(),
	],
	resolve: {
		// Design sources live OUTSIDE the engine root, so node resolution from a
		// frame file would never reach engine/node_modules — pin react to it.
		alias: {
			"@design": designRoot,
			react: resolve(engineRoot, "node_modules/react"),
			"react-dom": resolve(engineRoot, "node_modules/react-dom"),
			// frame 源码里的 <Link to="..."> 会 import "react-router"，同样解析不到
			// 引擎的 node_modules；不钉住的话每个 frame 一加链接就编译失败。
			"react-router": resolve(engineRoot, "node_modules/react-router"),
			// 纯兜底，skill 里一个字都没提：这里的图标是 Iconify 的 CSS 类
			// （`icon-[lucide--search]`），但模型对「图标」的默认反应是
			// `import { Search } from "lucide-react"`，而且提示词纠正不掉。以前这一
			// import 就是整帧构建失败——用户拿到的是一块红色报错，不是设计稿。装上以后
			// 两条路都通，写哪种都能出图。
			"lucide-react": resolve(engineRoot, "node_modules/lucide-react"),
			// iOS 状态栏预设：`import { StatusBar } from "@astravia/ios"`。组件随引擎走而不是写进每份
			// 设计，这样 agent 改不坏它，升级也只改引擎这一份（见 ios/StatusBar.tsx 开头）。
			"@astravia/ios": resolve(engineRoot, "src/ios/StatusBar.tsx"),
		},
		dedupe: ["react", "react-dom", "react-router"],
	},
	// 设计源码在引擎 root 之外，vite 的依赖扫描够不到，得点名预构建核心依赖：
	// 避免首次进帧时临时发现依赖触发整页 reload，且 lucide-react 按单文件请求会打几百次。
	optimizeDeps: {
		include: ["react", "react-dom", "react-dom/client", "react/jsx-dev-runtime", "react-router", "lucide-react"],
	},
	server: {
		host: "127.0.0.1",
		strictPort: true,
		cors: true,
		// vite 自带的错误 overlay 会把整个 frame 糊成一张红色报错页——每个 frame 都是
		// 一个 iframe，画布上看到的就是设计稿整片消失。错误改由 src/bridge.ts 上报给
		// 画布：那边继续显示上一张位图，只在标题栏挂一个「构建失败」徽标。
		hmr: { overlay: false },
		fs: { allow: [process.cwd(), designRoot] },
	},
	build: {
		// Single chunk so the export snapshot can inline everything into one HTML.
		rollupOptions: { output: { inlineDynamicImports: true } },
		modulePreload: { polyfill: false },
		// 字体一律内联进 CSS。设计装的字体包（@fontsource/*）在 x.astd/node_modules/
		// 里，而分享包快照只能从设计自己的文件里找回 /assets/ 引用（见
		// snapshot-assets.ts，node_modules 不进包）——不内联的话，分享出去的预览全部
		// 退回系统字体。字体包按 unicode-range 分片，拉丁字体全部分片也就一两百 KB。
		assetsInlineLimit: (file) => (/\.(?:woff2?|ttf|otf)$/i.test(file) ? true : undefined),
		chunkSizeWarningLimit: 4096,
	},
}));

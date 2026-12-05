import { defineConfig, type Connect, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

// 星轨官网：Vite + React 的客户端应用。
// 页面由 src/pages 组装、文案在 src/content，路由走 History API，
// 所以 /features、/download、/about 都是同一个 index.html 渲染出来的。
const ROOT = import.meta.dirname;

/** 应用内路由；开发与预览服务器在找不到文件时回落到 index.html。 */
export const ROUTES = ["", "features", "download", "about"] as const;

/** 客户端路由需要服务器配合：这些路径没有对应文件，一律交给 index.html。 */
function spaFallback(): Connect.NextHandleFunction {
	return (req, _res, next) => {
		const [path, query] = (req.url ?? "").split("?");
		const route = path.replace(/^\/+|\/+$/g, "");
		if (route && !route.includes(".") && (ROUTES as readonly string[]).includes(route)) {
			req.url = `/index.html${query ? `?${query}` : ""}`;
		}
		next();
	};
}

function routesPlugin(): Plugin {
	return {
		name: "astravia-routes",
		configureServer(server) {
			server.middlewares.use(spaFallback());
		},
		configurePreviewServer(server) {
			server.middlewares.use(spaFallback());
		},
	};
}

/** 站点域名：sitemap 与 robots 里的绝对地址都用它。 */
const SITE_URL = "https://www.astravia.dev";

/**
 * robots.txt 与 sitemap.xml 在构建时生成，不入库。
 * 两者都是部署产物的附属信息：入库会出现「源码里一份、dist 里一份」两个事实源，
 * 改了域名或路由容易只改一处。
 */
function robotsPlugin(): Plugin {
	const robots = `User-agent: *\nAllow: /\n\nSitemap: ${SITE_URL}/sitemap.xml\n`;
	const sitemap = [
		'<?xml version="1.0" encoding="UTF-8"?>',
		'<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
		...ROUTES.map((route) => `  <url><loc>${SITE_URL}/${route}</loc></url>`),
		"</urlset>",
		"",
	].join("\n");

	return {
		name: "astravia-robots",
		// 开发与预览时也能直接请求到，不依赖 dist
		configureServer(server) {
			server.middlewares.use((req, res, next) => {
				const path = (req.url ?? "").split("?")[0];
				if (path === "/robots.txt") {
					res.setHeader("Content-Type", "text/plain; charset=utf-8");
					res.end(robots);
					return;
				}
				if (path === "/sitemap.xml") {
					res.setHeader("Content-Type", "application/xml; charset=utf-8");
					res.end(sitemap);
					return;
				}
				next();
			});
		},
		configurePreviewServer(server) {
			server.middlewares.use((req, res, next) => {
				const path = (req.url ?? "").split("?")[0];
				if (path === "/robots.txt") {
					res.setHeader("Content-Type", "text/plain; charset=utf-8");
					res.end(robots);
					return;
				}
				if (path === "/sitemap.xml") {
					res.setHeader("Content-Type", "application/xml; charset=utf-8");
					res.end(sitemap);
					return;
				}
				next();
			});
		},
		// 构建时写进 dist/
		generateBundle() {
			this.emitFile({ type: "asset", fileName: "robots.txt", source: robots });
			this.emitFile({ type: "asset", fileName: "sitemap.xml", source: sitemap });
		},
	};
}

export default defineConfig({
	base: "/",
	plugins: [react(), routesPlugin(), robotsPlugin()],
	build: {
		outDir: "dist",
		emptyOutDir: true,
		rollupOptions: {
			input: { index: `${ROOT}/index.html` },
		},
	},
	preview: { port: 4173 },
});

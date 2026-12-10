import enginePackageJson from "../../engine/package.json";

/**
 * 引擎自带、设计源码可以直接 import 的包。
 *
 * 这是 vite.config.mjs 里那组 alias 的另一半事实：这些包装在**引擎**的
 * node_modules 里，设计源码走 node 解析够不到，靠 alias 钉过去。设计自己装的包
 * 不在这张表里——那些在 `x.astd/node_modules/`，天然就能解析（ADR-0068）。
 *
 * 独立成轻量模块，避免入口层为了拿这张表或运行时版本把 173 KB 的引擎模板源码一并打进同步包。
 */
export const ENGINE_PROVIDED_PACKAGES = ["react", "react-dom", "react-router", "lucide-react", "@astravia/ios"] as const;

export const ENGINE_PROVIDED_PACKAGE_SET: ReadonlySet<string> = new Set(ENGINE_PROVIDED_PACKAGES);

let cachedRuntimeDeps: Record<string, string> | null = null;

/**
 * 新建设计时写进 `x.astd/package.json` 的运行时依赖版本。
 *
 * 从引擎 package.json 现取而不是再抄一份：两处各写一份，引擎升级 react 的那天
 * 就会对不上，而症状是第三方库的 peer 校验开始报警告，很难联想到这里。
 */
export function engineRuntimeDependencies(): Record<string, string> {
	if (!cachedRuntimeDeps) {
		const declared = (enginePackageJson.dependencies ?? {}) as Record<string, string>;
		const runtime: Record<string, string> = {};
		// lucide-react 不进去：它是图标的兜底路径（见 vite.config.mjs 的 alias 注释），
		// 由引擎 alias 接住，不该出现在用户设计的依赖清单里。
		for (const name of ["react", "react-dom", "react-router"]) {
			const version = declared[name];
			if (version) runtime[name] = version;
		}
		cachedRuntimeDeps = runtime;
	}
	return { ...cachedRuntimeDeps };
}

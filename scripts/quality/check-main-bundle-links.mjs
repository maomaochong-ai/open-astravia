// 校验 dist/main 里所有相对动态/静态 import 的目标文件是否真的存在。
// 用途：主进程 bundle 被重建（emptyOutDir=true）后，旧进程内存里的 chunk 名会落空，
// 这条脚本能在启动前把「产物自身不自洽」和「进程陈旧」两种情况分开。
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

const dir = process.argv[2] ?? "apps/desktop/dist/main";
const files = readdirSync(dir).filter((name) => name.endsWith(".js"));
const pattern = /(?:import\s*\(\s*|from\s*)["'](\.\/[^"']+\.js)["']/g;
/** JSDoc 里的 `@param {import('./client.js')}` 是类型注释，不是真实依赖。 */
function stripComments(source) {
	return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/[^\n]*/g, "$1");
}
const missing = [];
for (const file of files) {
	const source = stripComments(readFileSync(path.join(dir, file), "utf8"));
	for (const match of source.matchAll(pattern)) {
		const target = match[1];
		if (!existsSync(path.join(dir, target))) missing.push(`${file} -> ${target}`);
	}
}
console.log(`scanned ${files.length} files in ${dir}`);
console.log(missing.length === 0 ? "OK: every relative import resolves" : `MISSING (${missing.length}):`);
for (const line of missing) console.log(`  ${line}`);
process.exitCode = missing.length === 0 ? 0 : 1;

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * 构建期没有任何引用检查：public/ 里的图写错路径也不会报错，
 * 删掉的图会一直跟着部署包上线。这里把「资源与选择器是否还有人用」钉成用例。
 */
// 测试可能从仓库根或 website 目录启动，统一以本文件位置推出 website 目录。
const ROOT = fileURLToPath(new URL("..", import.meta.url));
const PUBLIC = join(ROOT, "public");

function walk(dir: string): string[] {
	return readdirSync(dir).flatMap((name) => {
		const path = join(dir, name);
		return statSync(path).isDirectory() ? walk(path) : [path];
	});
}

function stripComments(text: string): string {
	return text
		.replace(/\/\*[\s\S]*?\*\//g, "")
		.replace(/(^|[^:])\/\/[^\n]*/g, "$1")
		.replace(/<!--[\s\S]*?-->/g, "");
}

/**
 * 页面是组件，所以引用来源只包括 index.html 与 src 下的 ts/tsx。
 * 样式表单独读取：资源路径可以被样式表引用，但类选择器不能靠样式表自证有人使用。
 */
function readSources(): { files: string[]; text: string } {
	const files = [join(ROOT, "index.html"), ...walk(join(ROOT, "src")).filter((path) => /\.tsx?$/.test(path))];
	return { files, text: files.map((path) => readFileSync(path, "utf8")).join("\n") };
}

const { text: rawSourceText } = readSources();
/** 注释里提到的路径不是引用：图片名常被写进说明文字，那不能算「有人在用」。 */
const sourceText = stripComments(rawSourceText);
const cssFiles = walk(join(ROOT, "src")).filter((path) => path.endsWith(".css"));
const css = cssFiles
	.map((path) => readFileSync(path, "utf8"))
	.join("\n")
	.replace(/\/\*[\s\S]*?\*\//g, "");
/** 资源引用可以来自页面/组件，也可以来自样式表里的 url(...)。 */
const assetText = `${sourceText}\n${css}`;

/** 源码里以模板拼接方式引用的目录前缀，例如 `/download/${file}.webp` → `/download`。 */
const dynamicDirs = new Set(
	[...sourceText.matchAll(/["'`](\/[A-Za-z0-9._\-/]*?)\/\$\{[^}]+\}/g)].map((match) => match[1]),
);

/**
 * 精确路径命中就算引用；只有模板拼接的目录才允许按文件名匹配。
 * 不把「裸文件名出现在任何地方」当作引用——注释里提一句图片名不会让页面真的用到它。
 */
function isReferenced(path: string): boolean {
	const rel = `/${relative(PUBLIC, path).replace(/\\/g, "/")}`;
	if (assetText.includes(rel)) return true;
	const dir = rel.slice(0, rel.lastIndexOf("/"));
	const name = rel.split("/").pop() ?? rel;
	return dynamicDirs.has(dir) && sourceText.includes(name);
}

const CLASS_TOKEN = /^[a-zA-Z][a-zA-Z0-9_-]*$/;

/** 取样式表里的类选择器；url(...) 与字符串里的文件名（如 `.png`、`.woff2`）不是类。 */
function cssClasses(text: string): Set<string> {
	const selectors = text.replace(/url\([^)]*\)/g, "").replace(/"[^"]*"|'[^']*'/g, "");
	return new Set([...selectors.matchAll(/\.([a-zA-Z][a-zA-Z0-9_-]*)/g)].map((m) => m[1]));
}

/**
 * 从组件源码里提取真正写到 DOM 上的类名：
 * - className="..." / className={...}（含三元与模板字符串）
 * - classList.add/remove/toggle("...")
 * - index.html 的 class 属性
 *
 * 模板拼接只记录「静态前缀」（如 `perf-msg--${role}` → `perf-msg--`），
 * 不会把整份源码里的任意子串当作命中，避免样式表自匹配或英文文案误判。
 */
function collectUsedClasses(): { exact: Set<string>; prefixes: Set<string> } {
	const exact = new Set<string>();
	const prefixes = new Set<string>();

	const addExact = (token: string) => {
		const clean = token.trim().replace(/^[^a-zA-Z]+/g, "").replace(/[^a-zA-Z0-9_-]+$/g, "");
		if (clean && CLASS_TOKEN.test(clean)) exact.add(clean);
	};
	const addString = (value: string) => {
		for (const word of value.split(/\s+/)) addExact(word);
	};

	const scanExpr = (text: string, start = 0, end = text.length) => {
		let i = start;
		while (i < end) {
			const ch = text[i];
			if (ch === '"' || ch === "'") {
				const quote = ch;
				let j = i + 1;
				let content = "";
				while (j < end && text[j] !== quote) {
					if (text[j] === "\\" && j + 1 < end) {
						content += text[j + 1];
						j += 2;
						continue;
					}
					content += text[j];
					j += 1;
				}
				addString(content);
				i = j + 1;
			} else if (ch === "`") {
				let j = i + 1;
				let buf = "";
				while (j < end && text[j] !== "`") {
					if (text[j] === "\\" && j + 1 < end) {
						buf += text[j + 1];
						j += 2;
						continue;
					}
					if (text[j] === "$" && text[j + 1] === "{") {
						// 静态片段如果以 - / _ 结尾，说明后面拼的是动态后缀：记录为前缀。
						const flushed = buf.split(/\s+/).filter(Boolean);
						buf = "";
						const tail = flushed.pop();
						for (const word of flushed) addExact(word);
						if (tail) {
							if (tail.endsWith("-") || tail.endsWith("_")) prefixes.add(tail);
							else addExact(tail);
						}
						// 找到配对的 }（跳过字符串与嵌套模板），递归扫描表达式里的字面量
						let depth = 1;
						let k = j + 2;
						while (k < end && depth > 0) {
							const c = text[k];
							if (c === '"' || c === "'" || c === "`") {
								const q = c;
								k += 1;
								while (k < end && text[k] !== q) k += text[k] === "\\" ? 2 : 1;
							} else if (c === "{") depth += 1;
							else if (c === "}") depth -= 1;
							k += 1;
						}
						scanExpr(text, j + 2, k - 1);
						j = k;
						continue;
					}
					buf += text[j];
					j += 1;
				}
				for (const word of buf.split(/\s+/)) addExact(word);
				i = j + 1;
			} else {
				i += 1;
			}
		}
	};

	const tsxFiles = walk(join(ROOT, "src")).filter((path) => /\.tsx?$/.test(path));
	for (const file of tsxFiles) {
		const text = stripComments(readFileSync(file, "utf8"));
		// className，以及把类名作为 prop 传入的 tagClass 等
		for (const match of text.matchAll(/\b[A-Za-z]*[Cc]lass(?:Name)?\s*=\s*/g)) {
			let i = (match.index ?? 0) + match[0].length;
			while (i < text.length && /\s/.test(text[i])) i += 1;
			if (text[i] === '"' || text[i] === "'") {
				const quote = text[i];
				let j = i + 1;
				let content = "";
				while (j < text.length && text[j] !== quote) {
					if (text[j] === "\\" && j + 1 < text.length) {
						content += text[j + 1];
						j += 2;
						continue;
					}
					content += text[j];
					j += 1;
				}
				addString(content);
			} else if (text[i] === "{") {
				let depth = 1;
				let j = i + 1;
				while (j < text.length && depth > 0) {
					const c = text[j];
					if (c === '"' || c === "'" || c === "`") {
						const q = c;
						j += 1;
						while (j < text.length && text[j] !== q) j += text[j] === "\\" ? 2 : 1;
					} else if (c === "{") depth += 1;
					else if (c === "}") depth -= 1;
					j += 1;
				}
				scanExpr(text, i + 1, j - 1);
			}
		}
		for (const match of text.matchAll(/classList\.(?:add|remove|toggle)\(\s*["']([^"']+)["']/g)) {
			addString(match[1]);
		}
	}
	const html = readFileSync(join(ROOT, "index.html"), "utf8");
	for (const match of html.matchAll(/class="([^"]+)"/g)) addString(match[1]);

	return { exact, prefixes };
}

const { exact: usedClasses, prefixes: dynamicClassPrefixes } = collectUsedClasses();

describe("静态资源不得有僵尸", () => {
	it("public/ 下每个文件都被页面、源码或样式表引用", () => {
		const orphans = walk(PUBLIC)
			.map((path) => ({ path, rel: `/${relative(PUBLIC, path).replace(/\\/g, "/")}` }))
			// robots.txt 与 sitemap.xml 由 vite.config.ts 在构建时生成，不进 public/；
			// _redirects 给托管方读，不经由页面引用。
			.filter(({ rel }) => rel !== "/_redirects")
			// 用户明确要求：模型服务商图标保留在 public/download/，即使页面不再引用它们。
			.filter(({ rel }) => !/^\/download\/(?:openai|ollama|kimi|grok|mistral|doubao|minimax|zai)\.webp$/.test(rel))
			.filter(({ path }) => !isReferenced(path))
			.map(({ rel }) => rel);

		expect(orphans, `以下资源没有任何引用：\n${orphans.join("\n")}`).toEqual([]);
	});

	it("字体声明与实际文件一一对应", () => {
		const declared = [...css.matchAll(/url\("(\/fonts\/[^"]+)"\)/g)].map((m) => m[1]);
		const onDisk = walk(join(PUBLIC, "fonts")).map((p) => `/${relative(PUBLIC, p).replace(/\\/g, "/")}`);
		expect(new Set(declared)).toEqual(new Set(onDisk));
	});

	it("样式表里的每个类选择器都有人在用", () => {
		const classes = cssClasses(css);

		const unused = [...classes].filter(
			(name) =>
				!usedClasses.has(name) &&
				![...dynamicClassPrefixes].some((prefix) => prefix.length > 1 && name.startsWith(prefix)),
		);
		expect(unused, `以下类选择器没有任何元素使用：\n${unused.join("\n")}`).toEqual([]);
	});

	it("只用 classNames 里写死的类名，不出现无样式的拼写错误", () => {
		const inCss = cssClasses(css);
		// 只取静态字符串写法（className="a b"），模板拼接的类名由上面的用例覆盖。
		const used = new Set(
			[...sourceText.matchAll(/className="([^"]+)"/g)].flatMap((m) =>
				m[1].split(/\s+/).filter((token) => /^[a-zA-Z][\w-]*$/.test(token)),
			),
		);
		const missing = [...used].filter((name) => !inCss.has(name));
		expect(missing, `以下类没有任何样式：\n${missing.join("\n")}`).toEqual([]);
	});
});

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * 这张样式表是平铺写法：声明块里不该再出现 `{`。
 * 一旦出现，说明上一条规则的 `}` 被吃掉、后面的规则被套进了前一条里——
 * 浏览器不会报错，只会让选择器永远不命中（`.hub-col--left` 就这样静默失效过）。
 * `@media` / `@keyframes` 里的嵌套是合法的，所以按「外层块是什么」判断。
 *
 * 首页按区块拆出了自己的样式文件；这里检查 src 下所有 .css，而不只是 style.css。
 */
const ROOT = process.cwd();

type Block = "style" | "at" | "keyframes";
const KEYFRAME_STEP = /^(from|to|\d+(?:\.\d+)?%)$/;

function cssFiles(dir: string): string[] {
	return readdirSync(dir).flatMap((name) => {
		const path = join(dir, name);
		if (statSync(path).isDirectory()) return cssFiles(path);
		return path.endsWith(".css") ? [path] : [];
	});
}

const FILES = cssFiles(join(ROOT, "src")).map((path) => ({
	rel: relative(ROOT, path).replace(/\\/g, "/"),
	path,
}));

/** 关键帧可以写成 `0%, 100% {` 这样的选择器列表。 */
function isKeyframeStep(head: string): boolean {
	return head.length > 0 && head.split(",").every((part) => KEYFRAME_STEP.test(part.trim()));
}

function stripComments(text: string): string {
	return text.replace(/\/\*[\s\S]*?\*\//g, (block) => block.replace(/[^\n]/g, " "));
}

/** 返回被写进声明块里的选择器；空数组表示结构是平的。 */
export function findNestedRules(css: string): string[] {
	const text = stripComments(css);
	const stack: Block[] = [];
	const broken: string[] = [];
	let mark = 0;

	for (let i = 0; i < text.length; i += 1) {
		const ch = text[i];
		if (ch === "{") {
			const prelude = text.slice(mark, i);
			const cut = Math.max(prelude.lastIndexOf(";"), prelude.lastIndexOf("}"), prelude.lastIndexOf("{"));
			const head = prelude.slice(cut + 1).trim();
			const kind: Block = head.startsWith("@keyframes") ? "keyframes" : head.startsWith("@") ? "at" : "style";

			if (stack.length > 0) {
				const parent = stack[stack.length - 1];
				if (parent === "style") broken.push(head);
				else if (parent === "keyframes" && !isKeyframeStep(head)) broken.push(head);
			}

			stack.push(kind);
			mark = i + 1;
		} else if (ch === "}") {
			stack.pop();
			mark = i + 1;
		} else if (ch === ";") {
			mark = i + 1;
		}
	}

	return broken;
}

describe("样式表结构", () => {
	it("没有把整条规则嵌进声明块里", () => {
		for (const file of FILES) {
			const css = readFileSync(file.path, "utf8");
			expect(findNestedRules(css), file.rel).toEqual([]);
		}
	});

	it("块级括号成对", () => {
		for (const file of FILES) {
			const css = stripComments(readFileSync(file.path, "utf8"));
			expect([...css].filter((c) => c === "{").length, file.rel).toBe(
				[...css].filter((c) => c === "}").length,
			);
		}
	});

	it("检测器本身能抓住这类破坏", () => {
		const corrupted = ".hub-col {\n\tdisplay: grid;\n\t.hub-col--left {\n\t\tjustify-items: end;\n\t}\n}\n";
		expect(findNestedRules(corrupted)).toEqual([".hub-col--left"]);
		// 动画里的 from / to 与 @media 里的选择器是合法的，不该误报
		const legal =
			"@media (max-width: 860px) {\n\t:root { --x: 1px; }\n}\n@keyframes k { from { opacity: 0; } to { opacity: 1; } }\n";
		expect(findNestedRules(legal)).toEqual([]);
	});
});

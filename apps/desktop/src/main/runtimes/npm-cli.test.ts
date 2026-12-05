import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { pickNpmCli } from "./manager.js";

/**
 * npm 运行时的查找顺序。这里只验纯选择逻辑：有些 node 归档包（官方 zip）不带 npm，
 * 这时必须能退到本机另一份，否则所有依赖安装都报 `MODULE_NOT_FOUND`，
 * 而用户看到的只是「新建设计失败」「浏览器操作安装失败」，没法自己修。
 */
describe("pickNpmCli", () => {
	const binDirOf = (root: string) => join(root, "node_modules", "npm", "bin");
	const filesIn = (root: string) => [join(binDirOf(root), "npm-cli.js"), join(binDirOf(root), "npx-cli.js")];

	it("优先用运行时自带的 npm", () => {
		const present = new Set([...filesIn("/rt"), ...filesIn("/sys")]);
		const found = pickNpmCli([binDirOf("/rt"), binDirOf("/sys")], (path) => present.has(path));
		expect(found?.npm).toBe(join(binDirOf("/rt"), "npm-cli.js"));
	});

	it("运行时没有 npm 时退到下一个候选", () => {
		const present = new Set(filesIn("/sys"));
		const found = pickNpmCli([binDirOf("/rt"), binDirOf("/sys")], (path) => present.has(path));
		expect(found).toEqual({
			npm: join(binDirOf("/sys"), "npm-cli.js"),
			npx: join(binDirOf("/sys"), "npx-cli.js"),
		});
	});

	it("只有 npm 没有 npx 的候选不算可用", () => {
		const present = new Set([join(binDirOf("/half"), "npm-cli.js")]);
		expect(pickNpmCli([binDirOf("/half")], (path) => present.has(path))).toBeNull();
	});

	it("一个都没有时返回 null，由调用方清掉旧 shim", () => {
		expect(pickNpmCli(["/a", "/b"], () => false)).toBeNull();
	});

	it("空候选列表返回 null", () => {
		expect(pickNpmCli([], () => true)).toBeNull();
	});
});

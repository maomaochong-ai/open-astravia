import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * 官网是独立可部署的 Vite 应用：源码不得引用宿主 monorepo 的 apps / packages，
 * 也不得引入 @astravia-org / @astravia/plugin-* 宿主包，避免部署时被宿主依赖拖住。
 */
const ROOT = fileURLToPath(new URL("..", import.meta.url));
const SRC = join(ROOT, "src");

function walk(dir: string): string[] {
	return readdirSync(dir).flatMap((name) => {
		const path = join(dir, name);
		return statSync(path).isDirectory() ? walk(path) : [path];
	});
}

describe("官网独立性", () => {
	it("源码只引用站内模块和已声明依赖，不依赖宿主包或仓库其它目录", () => {
		const manifest = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as {
			dependencies?: Record<string, string>;
			devDependencies?: Record<string, string>;
		};
		const allowedPackages = new Set([
			...Object.keys(manifest.dependencies ?? {}),
			...Object.keys(manifest.devDependencies ?? {}),
		]);
		const sourceFiles = walk(SRC).filter((path) => /\.(?:ts|tsx)$/.test(path));
		const violations: string[] = [];
		for (const file of sourceFiles) {
			const text = readFileSync(file, "utf8");
			const importPattern = /(?:from\s+|import\s*\(\s*|import\s+)["']([^"']+)["']/g;
			for (const match of text.matchAll(importPattern)) {
				const specifier = match[1];
				const where = relative(ROOT, file);
				if (specifier.startsWith(".")) {
					const target = resolve(dirname(file), specifier);
					if (relative(ROOT, target).startsWith("..")) {
						violations.push(`${where} -> ${specifier} (escapes website)`);
					}
					continue;
				}
				if (specifier.startsWith("/")) continue;
				if (specifier.startsWith("@astravia-org/") || specifier.startsWith("@astravia/plugin-")) {
					violations.push(`${where} -> ${specifier} (host package)`);
					continue;
				}
				const packageName = specifier.startsWith("@")
					? specifier.split("/").slice(0, 2).join("/")
					: (specifier.split("/")[0] ?? specifier);
				if (!allowedPackages.has(packageName)) {
					violations.push(`${where} -> ${specifier} (undeclared package)`);
				}
			}
		}
		expect(violations).toEqual([]);
	});

	it("package.json 与构建配置不引用宿主 workspace 依赖", () => {
		const pkg = readFileSync(join(ROOT, "package.json"), "utf8");
		expect(pkg).not.toMatch(/workspace:/);
		expect(pkg).not.toMatch(/@astravia-org\//);
		for (const dep of ["dependencies", "devDependencies"] as const) {
			const manifest = JSON.parse(pkg) as Record<string, Record<string, string> | undefined>;
			for (const name of Object.keys(manifest[dep] ?? {})) {
				if (name === "@astravia/website") continue;
				expect(name.startsWith("@astravia/") && !name.startsWith("@astravia/website")).toBe(false);
				expect(name.startsWith("@astravia-org/")).toBe(false);
			}
		}
		const configs = ["vite.config.ts", "tsconfig.json", "vitest.config.ts"]
			.map((name) => readFileSync(join(ROOT, name), "utf8"))
			.join("\n");
		expect(configs).not.toMatch(/@astravia-org\//);
		expect(configs).not.toMatch(/packages\/plugins/);
		expect(configs).not.toMatch(/\.\.\/apps\//);
	});
});

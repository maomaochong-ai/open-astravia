import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
	type HostApiAccessTransformOptions,
	resolveDefaultHostApiTransformOptions,
	rewriteHostApiAccess,
	transformHostApiAccess,
} from "./host-api-access-transform";

const desktopRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const defaultOptions = resolveDefaultHostApiTransformOptions(desktopRoot);

function rewrite(code: string, fileName = "view.ts"): string {
	const result = rewriteHostApiAccess(code, fileName);
	expect(result, "expected source to be rewritten").not.toBeNull();
	return result ?? "";
}

describe("rewriteHostApiAccess", () => {
	const cases: ReadonlyArray<[string, string, string]> = [
		["direct property access", "window.astravia.shell.openExternal('x');", "__astraviaHostApi.shell.openExternal('x');"],
		["optional property access after window", "window?.astravia.shell.openExternal('x');", "__astraviaHostApi.shell.openExternal('x');"],
		["optional chaining on astravia", "window.astravia?.appLifecycle?.whenReady();", "__astraviaHostApi?.appLifecycle?.whenReady();"],
		["double-quoted element access", "window[\"astravia\"].shell;", "__astraviaHostApi.shell;"],
		["single-quoted element access", "window['astravia'].shell;", "__astraviaHostApi.shell;"],
		["template literal element access", "window[`astravia`].shell;", "__astraviaHostApi.shell;"],
		[
			"type assertion on window",
			"(window as unknown as { astravia: { shell: unknown } }).astravia.shell;",
			"__astraviaHostApi.shell;",
		],
		["non-null assertion on window", "window!.astravia.shell;", "__astraviaHostApi.shell;"],
		["globalThis property access", "globalThis.astravia.shell;", "__astraviaHostApi.shell;"],
		["globalThis element access", "globalThis['astravia'].shell;", "__astraviaHostApi.shell;"],
		["self property access", "self.astravia.shell;", "__astraviaHostApi.shell;"],
		["object destructuring", "const { astravia } = window;", "const { astravia } = __astraviaHostWindow;"],
		["renamed destructuring", "const { astravia: host } = globalThis;", "const { astravia: host } = __astraviaHostWindow;"],
		["string-key destructuring", "const { 'astravia': host } = window;", "const { 'astravia': host } = __astraviaHostWindow;"],
		["destructuring assignment", "({ astravia } = window);", "({ astravia } = __astraviaHostWindow);"],
	];

	it.each(cases)("rewrites %s", (_label, code, expected) => {
		const rewritten = rewrite(code);
		expect(rewritten).toContain(
			'import { hostApi as __astraviaHostApi, hostWindow as __astraviaHostWindow } from "@shared/host-api";',
		);
		expect(rewritten).toContain(expected);
		expect(rewritten).not.toMatch(/window\s*(?:\?\.|!\.|\.)\s*astravia|window\s*\[\s*["'`]astravia/);
	});

	it("rewrites TSX modules", () => {
		const rewritten = rewrite(
			"export const View = () => <div>{window.astravia?.appLifecycle ? 'ready' : 'waiting'}</div>;",
			"View.tsx",
		);
		expect(rewritten).toContain("<div>{__astraviaHostApi?.appLifecycle ? 'ready' : 'waiting'}</div>");
	});

	it("leaves unrelated look-alikes and writes untouched", () => {
		const unaffected = [
			"const api = other.astravia;",
			"const api = something.window.astravia;",
			"const text = 'window.astravia';",
			"// window.astravia is mentioned in a comment",
			"window.astravia = replacement;",
			"delete window.astravia;",
		];
		for (const code of unaffected) {
			expect(rewriteHostApiAccess(code, "view.ts")).toBeNull();
		}
	});
});

describe("transformHostApiAccess filtering", () => {
	const options: HostApiAccessTransformOptions = defaultOptions;
	const source = "export const value = window.astravia.shell;";

	it("covers renderer files, non-TSX modules and workspace packages", () => {
		const ids = [
			resolve(options.repoRoot, "apps/desktop/src/renderer/main.tsx"),
			resolve(options.repoRoot, "apps/desktop/src/renderer/remote-desktop-host.ts"),
			resolve(options.repoRoot, "apps/desktop/src/renderer/shared/lib/renderer-suspend-guard.ts"),
			resolve(options.repoRoot, "packages/theme-ui/src/overlays/SomeView.tsx"),
			resolve(options.repoRoot, "apps/desktop/src/renderer/legacy.js"),
		];
		for (const id of ids) {
			expect(transformHostApiAccess(source, id, options)).not.toBeNull();
		}
	});

	it("skips the host-api module itself, tests, declarations, node_modules and non-source files", () => {
		const ids = [
			options.hostApiModule,
			resolve(options.repoRoot, "apps/desktop/src/renderer/main.test.tsx"),
			resolve(options.repoRoot, "apps/desktop/src/renderer/global.d.ts"),
			resolve(options.repoRoot, "node_modules/pkg/index.js"),
			resolve(options.repoRoot, "apps/desktop/src/renderer/styles.css"),
			resolve(options.repoRoot, "../outside/file.ts"),
		];
		for (const id of ids) {
			expect(transformHostApiAccess(source, id, options)).toBeNull();
		}
	});

	it("ignores modules that do not touch astravia and runs identically in dev and build", () => {
		const id = resolve(options.repoRoot, "apps/desktop/src/renderer/main.tsx");
		expect(transformHostApiAccess("export const value = window.location.href;", id, options)).toBeNull();
		const first = transformHostApiAccess(source, id, options);
		const second = transformHostApiAccess(source, `${id}?t=123`, options);
		expect(second).toEqual(first);
	});

	it("leaves no unhandled direct astravia access in renderer or theme sources", () => {
		const roots = [
			resolve(options.repoRoot, "apps/desktop/src/renderer"),
			resolve(options.repoRoot, "packages/theme-ui/src"),
		];
		const leftovers: string[] = [];
		for (const file of roots.flatMap(listSourceFiles)) {
			const original = readFileSync(file, "utf8");
			const transformed = transformHostApiAccess(original, file, options);
			if (!transformed) continue;
			if (rewriteHostApiAccess(transformed.code, file) !== null) leftovers.push(file);
		}
		expect(leftovers).toEqual([]);
	});
});

function listSourceFiles(directory: string): string[] {
	const files: string[] = [];
	for (const entry of readdirSync(directory, { withFileTypes: true })) {
		const fullPath = join(directory, entry.name);
		if (entry.isDirectory()) {
			if (entry.name === "node_modules") continue;
			files.push(...listSourceFiles(fullPath));
			continue;
		}
		if (!/\.[cm]?[jt]sx?$/i.test(entry.name)) continue;
		if (/\.(?:test|spec)\.[cm]?[jt]sx?$/i.test(entry.name) || /\.d\.[cm]?ts$/i.test(entry.name)) continue;
		files.push(fullPath);
	}
	return files;
}

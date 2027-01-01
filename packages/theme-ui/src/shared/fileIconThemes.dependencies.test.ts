import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const sourceFiles = ["./fileIconThemes.ts", "./fileIcons.ts"];
const desktopPackageJsonUrl = new URL("../../../../apps/desktop/package.json", import.meta.url);

function collectIconCollections(): string[] {
	const collections = new Set<string>();
	for (const file of sourceFiles) {
		const source = readFileSync(new URL(file, import.meta.url), "utf8");
		for (const match of source.matchAll(/icon-\[([a-z0-9-]+)--/g)) {
			collections.add(match[1]);
		}
	}
	return [...collections].sort();
}

function readDesktopIconifyDependencies(): Set<string> {
	const manifest = JSON.parse(readFileSync(desktopPackageJsonUrl, "utf8")) as {
		dependencies?: Record<string, string>;
		devDependencies?: Record<string, string>;
	};
	const declared = new Set<string>();
	for (const section of [manifest.dependencies, manifest.devDependencies]) {
		for (const name of Object.keys(section ?? {})) {
			if (name.startsWith("@iconify-json/")) declared.add(name);
		}
	}
	return declared;
}

describe("file icon preset iconify dependencies", () => {
	it("declares every icon collection used by built-in presets in apps/desktop", () => {
		const collections = collectIconCollections();
		const declared = readDesktopIconifyDependencies();
		expect(collections).toContain("vscode-icons");
		const missing = collections
			.map((collection) => `@iconify-json/${collection}`)
			.filter((dependency) => !declared.has(dependency));
		expect(missing).toEqual([]);
	});
});

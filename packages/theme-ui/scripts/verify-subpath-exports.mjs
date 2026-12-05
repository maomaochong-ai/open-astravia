/**
 * Structural guard: every `@astravia-org/theme-ui/<sub>` import used in this repo must be
 * declared in `packages/theme-ui/package.json#exports`, and every declared target must exist.
 *
 * Deep subpath imports bypass the barrel, so a component that only exists on disk resolves
 * nowhere: the renderer fails to boot with `Missing "./x/Y" specifier`. Keep the two lists
 * mechanically in sync instead of relying on review.
 *
 * Run: bun packages/theme-ui/scripts/verify-subpath-exports.mjs
 */
import { readdir, readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = path.resolve(packageRoot, "../..");

const CONSUMER_ROOTS = [
	path.join(repoRoot, "apps/desktop/src"),
	path.join(repoRoot, "packages/theme-ui/src"),
	path.join(repoRoot, "packages/themes"),
];

const SKIP_DIRS = new Set(["node_modules", "dist", "release", "build", "coverage", ".turbo"]);
const SOURCE_FILE = /\.(?:ts|tsx|js|jsx|mjs)$/;
const IMPORT_SPECIFIER = /@astravia-org\/theme-ui\/([^"'`\s)]+)/g;

const manifest = JSON.parse(await readFile(path.join(packageRoot, "package.json"), "utf8"));
const exportKeys = Object.keys(manifest.exports ?? {});
const wildcardKeys = exportKeys.filter((key) => key.includes("*"));
const literalKeys = new Set(exportKeys.filter((key) => !key.includes("*")));

function isExported(subpath) {
	if (literalKeys.has(`./${subpath}`)) return true;
	return wildcardKeys.some((key) => {
		const pattern = new RegExp(`^${key.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replaceAll("*", ".+")}$`);
		return pattern.test(`./${subpath}`);
	});
}

async function walk(dir, files) {
	if (!existsSync(dir)) return;
	const entries = await readdir(dir, { withFileTypes: true });
	for (const entry of entries) {
		if (entry.isDirectory()) {
			if (SKIP_DIRS.has(entry.name)) continue;
			await walk(path.join(dir, entry.name), files);
		} else if (SOURCE_FILE.test(entry.name) && !entry.name.includes(".test.")) {
			files.push(path.join(dir, entry.name));
		}
	}
}

const files = [];
for (const root of CONSUMER_ROOTS) await walk(root, files);

const violations = [];
const usedSubpaths = new Set();
for (const file of files) {
	const text = await readFile(file, "utf8");
	for (const match of text.matchAll(IMPORT_SPECIFIER)) {
		const subpath = match[1];
		usedSubpaths.add(subpath);
		if (isExported(subpath)) continue;
		const line = text.slice(0, match.index).split("\n").length;
		violations.push(`${path.relative(repoRoot, file)}:${line}  ./${subpath}`);
	}
}

const missingTargets = [];
for (const key of exportKeys) {
	if (key.includes("*")) continue;
	const entry = manifest.exports[key];
	const targets = typeof entry === "string" ? [entry] : Object.values(entry ?? {});
	for (const target of targets) {
		if (!existsSync(path.resolve(packageRoot, target))) missingTargets.push(`${key} -> ${target}`);
	}
}

if (violations.length > 0 || missingTargets.length > 0) {
	console.error("theme-ui subpath exports verify FAILED");
	if (violations.length) console.error("imports without an exports entry:\n", violations.join("\n"));
	if (missingTargets.length) console.error("exports entries pointing at missing files:\n", missingTargets.join("\n"));
	process.exit(1);
}

console.log(
	`theme-ui subpath exports OK: ${usedSubpaths.size} subpaths in use, ${exportKeys.length} exports entries, ${files.length} files scanned`,
);

import { readFileSync } from "node:fs";
import { readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parsePluginManifest } from "@astravia-org/plugin-sdk/manifest";
import AdmZip from "adm-zip";
import { validatePluginPackageResources } from "./plugin-package.js";

/** Files the OS drops into folders; they are not part of the plugin. */
const IGNORED_FILES = new Set([".DS_Store", "Thumbs.db", "desktop.ini"]);

async function addDirectory(archive: AdmZip, sourceDir: string, archiveDir: string): Promise<void> {
	const entries = await readdir(sourceDir, { withFileTypes: true });
	for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
		// Symlinks may point outside the package; an installed package never contains one.
		if (IGNORED_FILES.has(entry.name) || entry.isSymbolicLink()) continue;
		const sourcePath = join(sourceDir, entry.name);
		const archivePath = `${archiveDir}${entry.name}`;
		if (entry.isDirectory()) await addDirectory(archive, sourcePath, `${archivePath}/`);
		else if (entry.isFile()) archive.addFile(archivePath, await readFile(sourcePath));
	}
}

/**
 * Packs an installed version back into the package it came from. Secrets, storage and granted
 * permissions live outside this directory, so none of the user's data travels with it.
 */
export async function writePluginPackage(input: {
	pluginId: string;
	sourceDir: string;
	targetPath: string;
}): Promise<void> {
	const manifest = parsePluginManifest(
		JSON.parse(readFileSync(join(input.sourceDir, "plugin.json"), "utf-8")) as unknown,
	);
	if (manifest.id !== input.pluginId) {
		throw new Error(`Plugin id mismatch: expected ${input.pluginId}, received ${manifest.id}`);
	}
	validatePluginPackageResources(input.sourceDir, manifest);
	const archive = new AdmZip();
	await addDirectory(archive, input.sourceDir, "");
	// Write beside the target first: a failed export must not destroy the file it was going to replace.
	const temporaryPath = `${input.targetPath}.${process.pid}.tmp`;
	try {
		await writeFile(temporaryPath, await archive.toBufferPromise());
		await rename(temporaryPath, input.targetPath);
	} catch (error) {
		await rm(temporaryPath, { force: true }).catch(() => {});
		throw error;
	}
}

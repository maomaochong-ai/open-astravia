import { createHash } from "node:crypto";
import { basename, extname } from "node:path";
import { isPluginApiCompatible, isPluginPassthroughIconRef } from "@astravia-org/plugin-sdk/manifest";
import AdmZip from "adm-zip";
import type {
	InstalledPlugin,
	PluginLocaleCatalog,
	PluginLocales,
	PluginPackagePreview,
} from "../../preload/api-types/plugins.js";
import { readPluginManifestFromArchive } from "./plugin-package.js";
import { effectivePluginCommands, effectivePluginPermissions } from "./plugin-permission-policy.js";

/** Decoration and names only: anything larger is skipped rather than inflated before the user agreed to install. */
const MAX_PREVIEW_ENTRY_BYTES = 512 * 1024;

const ICON_MIME_TYPES: Readonly<Record<string, string>> = {
	".gif": "image/gif",
	".jpeg": "image/jpeg",
	".jpg": "image/jpeg",
	".png": "image/png",
	".svg": "image/svg+xml",
	".webp": "image/webp",
};

function readSmallEntry(archive: AdmZip, name: string): Buffer | undefined {
	const entry = archive.getEntry(name);
	if (!entry || entry.isDirectory || entry.header.size > MAX_PREVIEW_ENTRY_BYTES) return undefined;
	return entry.getData();
}

/** Same layouts as `readPluginManifestFromArchive`: the archive root, or one top-level directory. */
function packageRoot(archive: AdmZip): string {
	if (archive.getEntry("plugin.json")) return "";
	const nested = archive.getEntries().find((entry) => /^[^/\\]+[/\\]plugin\.json$/u.test(entry.entryName));
	return nested ? nested.entryName.slice(0, -"plugin.json".length) : "";
}

function readLocales(archive: AdmZip, root: string): PluginLocales {
	const locales: PluginLocales = {};
	const prefix = `${root}locales/`;
	for (const { entryName } of archive.getEntries()) {
		if (!entryName.startsWith(prefix) || !entryName.endsWith(".json")) continue;
		const language = entryName.slice(prefix.length, -".json".length);
		if (!language || language.includes("/")) continue;
		try {
			const parsed: unknown = JSON.parse(readSmallEntry(archive, entryName)?.toString("utf-8") ?? "null");
			if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) continue;
			const catalog: PluginLocaleCatalog = {};
			for (const [key, value] of Object.entries(parsed)) if (typeof value === "string") catalog[key] = value;
			locales[language] = catalog;
		} catch {
			// A broken catalog only costs the localized name; installation reports real package errors.
		}
	}
	return locales;
}

function readIcon(archive: AdmZip, root: string, icon: string | undefined): string | undefined {
	if (!icon || isPluginPassthroughIconRef(icon)) return icon;
	const mimeType = ICON_MIME_TYPES[extname(icon).toLowerCase()];
	const data = mimeType ? readSmallEntry(archive, `${root}${icon.replace(/^\.\//u, "")}`) : undefined;
	return data ? `data:${mimeType};base64,${data.toString("base64")}` : undefined;
}

/**
 * What the authorization stage shows before anything is written to disk. `sha256` ties the later
 * install to these exact bytes, so a file swapped after the preview is rejected.
 */
export function createPluginPackagePreview(input: {
	filePath: string;
	buffer: Buffer;
	hostApiVersion: string;
	isSystemPlugin(id: string): boolean;
	findInstalled(id: string): InstalledPlugin | undefined;
}): PluginPackagePreview {
	const { buffer, filePath } = input;
	const manifest = readPluginManifestFromArchive(buffer);
	const archive = new AdmZip(buffer);
	const root = packageRoot(archive);
	const installed = input.findInstalled(manifest.id);
	return {
		path: filePath,
		fileName: basename(filePath),
		sha256: createHash("sha256").update(buffer).digest("hex"),
		id: manifest.id,
		name: manifest.name,
		version: manifest.version,
		description: manifest.description,
		author: manifest.author,
		iconUrl: readIcon(archive, root, manifest.icon),
		defaultLocale: manifest.defaultLocale ?? "zh",
		locales: readLocales(archive, root),
		permissions: effectivePluginPermissions(manifest.permissions ?? []),
		commands: effectivePluginCommands(manifest.commands ?? []),
		blocked: input.isSystemPlugin(manifest.id)
			? "system-plugin"
			: isPluginApiCompatible(input.hostApiVersion, manifest.pluginApiVersion)
				? undefined
				: "incompatible-api",
		installed: installed
			? {
					version: installed.activeVersion,
					enabled: installed.enabled,
					permissions: installed.permissions,
					grantedPermissions: installed.grantedPermissions,
					commands: installed.declaredCommands,
					grantedCommands: installed.grantedCommandNames,
				}
			: undefined,
	};
}

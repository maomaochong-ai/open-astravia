import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { open, readFile, realpath, stat } from "node:fs/promises";
import { extname, isAbsolute, join, posix, relative, resolve, sep } from "node:path";
import type {
	RemotePluginAssetChunk,
	RemotePluginBundle,
	RemotePluginView,
	RemotePluginViews,
} from "@astravia/remote-control";
import { REMOTE_FILE_CHUNK_BYTES } from "@astravia/remote-control";
import { parsePluginManifest } from "@astravia-org/plugin-sdk/manifest";
import type { InstalledPlugin } from "../../preload/api-types/plugins.js";
import type { PluginRemoteViewSlot } from "../../shared/plugin-remote-views-ipc.js";
import { getAppLogger } from "../logger.js";
import { RemoteOperationError } from "./remote-error-mapping.js";
import { remoteMimeType } from "./remote-files.js";
import type { RemotePluginCallBridge } from "./remote-plugin-call.js";

const log = getAppLogger("remote-plugin-views");
/** The renderer reloads a plugin a moment after the catalog changes; wait so one upgrade is one event. */
const CHANGE_DEBOUNCE_MS = 200;
const HOST_VERSION_UNAVAILABLE = "unavailable";
const HOST_INDEX = "index.html";

export interface RemotePluginViewsOptions {
	readonly listPlugins: () => readonly InstalledPlugin[];
	/** The hot-reload token of a dev-linked plugin; undefined for an installed one. */
	readonly devReloadToken: (pluginId: string) => string | undefined;
	/** Directory the plugin view host page was built into (`dist/plugin-view-host`). */
	readonly hostRoot: string;
	/** Fires when the plugin catalog changes (enable, disable, upgrade, dev reload). */
	readonly onPluginsChanged: (listener: () => void) => () => void;
	readonly calls: Pick<RemotePluginCallBridge, "call">;
	readonly debounceMs?: number;
}

interface HostVersion {
	readonly version: string;
	readonly stamp: string;
}

/**
 * What a phone needs to render plugin tool-call views: the list of views, the
 * files behind them, and a way to reach the plugin's storage. The renderer owns which tools
 * have a slot and pushes that list here; this class only caches it and joins it with the
 * installed plugin manifests, so nothing runs until a phone asks or has subscribed.
 */
export class RemotePluginViewsHost {
	private slots: readonly PluginRemoteViewSlot[] = [];
	private readonly listeners = new Set<() => void>();
	private stopCatalogWatch: (() => void) | undefined;
	private debounce: ReturnType<typeof setTimeout> | undefined;
	private lastNotifiedKey: string | undefined;
	private hostVersionCache: HostVersion | undefined;
	private hostMissingLogged = false;
	private readonly debounceMs: number;

	constructor(private readonly options: RemotePluginViewsOptions) {
		this.debounceMs = options.debounceMs ?? CHANGE_DEBOUNCE_MS;
	}

	/** The renderer's slot list; ignored when it did not change. */
	setSlots(slots: readonly PluginRemoteViewSlot[]): void {
		if (JSON.stringify(slots) === JSON.stringify(this.slots)) return;
		this.slots = slots;
		this.scheduleNotify();
	}

	/** Subscribe while a phone is connected; the catalog is watched only as long as someone listens. */
	onChanged(listener: () => void): () => void {
		this.listeners.add(listener);
		if (this.listeners.size === 1) {
			this.lastNotifiedKey = this.viewsKey(this.views());
			this.stopCatalogWatch = this.options.onPluginsChanged(() => this.scheduleNotify());
		}
		return () => {
			this.listeners.delete(listener);
			if (this.listeners.size > 0) return;
			this.stopCatalogWatch?.();
			this.stopCatalogWatch = undefined;
			if (this.debounce) clearTimeout(this.debounce);
			this.debounce = undefined;
		};
	}

	async snapshot(): Promise<RemotePluginViews> {
		return { hostVersion: await this.hostVersion(), views: this.views() };
	}

	async asset(payload: unknown): Promise<RemotePluginAssetChunk> {
		const request = readAssetRequest(payload);
		const source = request.pluginId
			? this.pluginSource(request.pluginId, request.revision)
			: { root: await this.hostRootFor(request.revision), allows: undefined };
		return await readChunk(source.root, request.path, request.offset, request.length, source.allows);
	}

	async call(payload: unknown): Promise<{ result: unknown }> {
		const pluginId =
			typeof payload === "object" && payload !== null ? (payload as { pluginId?: unknown }).pluginId : undefined;
		// A phone may only reach plugins whose view it was offered; a malformed payload is the bridge's to reject.
		if (typeof pluginId === "string" && !this.servedBundle(pluginId)) {
			throw new RemoteOperationError("not_found", "Plugin has no view for phones");
		}
		return await this.options.calls.call(payload);
	}

	private views(): RemotePluginView[] {
		// Without the host page a phone cannot render anything; it should show the plain tool card, not wait.
		if (!this.hostPageExists()) return [];
		const plugins = new Map(this.options.listPlugins().map((plugin) => [plugin.id, plugin]));
		const bundles = new Map<string, RemotePluginBundle | undefined>();
		const seen = new Set<string>();
		const views: RemotePluginView[] = [];
		for (const slot of this.slots) {
			// The first registered renderer wins, as in the desktop transcript.
			if (seen.has(slot.toolName)) continue;
			seen.add(slot.toolName);
			const plugin = plugins.get(slot.pluginId);
			if (!plugin?.enabled) continue;
			if (!bundles.has(plugin.id)) bundles.set(plugin.id, this.bundleOf(plugin));
			const bundle = bundles.get(plugin.id);
			if (bundle) views.push({ toolName: slot.toolName, plugin: bundle });
		}
		return views;
	}

	private bundleOf(plugin: InstalledPlugin): RemotePluginBundle | undefined {
		try {
			const manifest = parsePluginManifest(JSON.parse(readFileSync(join(plugin.rootPath, "plugin.json"), "utf-8")));
			if (!manifest.entry || !manifest.moduleFederation || !existsSync(join(plugin.rootPath, manifest.entry))) {
				return undefined;
			}
			const token = this.options.devReloadToken(plugin.id);
			return {
				id: plugin.id,
				version: manifest.version,
				revision: token ? `${manifest.version}-dev.${token}` : manifest.version,
				remoteName: manifest.moduleFederation.remoteName,
				expose: manifest.moduleFederation.expose,
				entry: manifest.entry,
				styles: (manifest.styles ?? []).filter((style) => existsSync(join(plugin.rootPath, style))),
				locales: localeFiles(plugin.rootPath),
				defaultLocale: plugin.defaultLocale || manifest.defaultLocale || "zh",
				permissions: plugin.permissions.filter((permission) => plugin.grantedPermissions.includes(permission)),
			};
		} catch (error) {
			log.debug("plugin has no view bundle for phones", {
				pluginId: plugin.id,
				error: error instanceof Error ? error.message : String(error),
			});
			return undefined;
		}
	}

	/** The plugin and bundle of a plugin that owns a view slot, as `views()` offers it; undefined for any other. */
	private servedBundle(pluginId: string): { plugin: InstalledPlugin; bundle: RemotePluginBundle } | undefined {
		if (!this.hostPageExists()) return undefined;
		const plugin = this.options.listPlugins().find((candidate) => candidate.id === pluginId);
		const owns = this.slots.some(
			(slot, index) =>
				slot.pluginId === pluginId && this.slots.findIndex((other) => other.toolName === slot.toolName) === index,
		);
		if (!plugin?.enabled || !owns) return undefined;
		const bundle = this.bundleOf(plugin);
		return bundle && { plugin, bundle };
	}

	/**
	 * The plugin root and which files below it a phone may read. A dev-linked plugin's root is
	 * the developer's project, so only what the view needs is served: the directory holding the
	 * entry and everything below it, the manifest's styles and the locale files.
	 */
	private pluginSource(
		pluginId: string,
		revision: string,
	): { root: string; allows: (relativePath: string) => boolean } {
		const served = this.servedBundle(pluginId);
		if (!served) throw new RemoteOperationError("not_found", "File was not found");
		if (served.bundle.revision !== revision) throw staleRevision();
		return { root: served.plugin.rootPath, allows: bundleFileFilter(served.bundle) };
	}

	private hostPageExists(): boolean {
		return existsSync(join(this.options.hostRoot, HOST_INDEX));
	}

	private async hostRootFor(revision: string): Promise<string> {
		if ((await this.hostVersion()) !== revision) throw staleRevision();
		return this.options.hostRoot;
	}

	/** A short hash of the host page's `index.html`, recomputed only when that file changes. */
	private async hostVersion(): Promise<string> {
		const index = join(this.options.hostRoot, HOST_INDEX);
		try {
			const stats = await stat(index);
			const stamp = `${stats.mtimeMs}:${stats.size}`;
			if (this.hostVersionCache?.stamp === stamp) return this.hostVersionCache.version;
			const html = await readFile(index);
			const version = createHash("sha256").update(html).digest("hex").slice(0, 16);
			this.hostVersionCache = { version, stamp };
			return version;
		} catch {
			if (!this.hostMissingLogged) {
				this.hostMissingLogged = true;
				log.warn("plugin view host page is missing; phones cannot render plugin views", {
					hostRoot: this.options.hostRoot,
				});
			}
			return HOST_VERSION_UNAVAILABLE;
		}
	}

	private scheduleNotify(): void {
		if (this.listeners.size === 0 || this.debounce) return;
		this.debounce = setTimeout(() => {
			this.debounce = undefined;
			void this.notify();
		}, this.debounceMs);
	}

	private async notify(): Promise<void> {
		if (this.listeners.size === 0) return;
		const snapshot = await this.snapshot();
		const key = this.viewsKey(snapshot.views);
		if (key === this.lastNotifiedKey) return;
		this.lastNotifiedKey = key;
		for (const listener of [...this.listeners]) listener();
	}

	private viewsKey(views: readonly RemotePluginView[]): string {
		return JSON.stringify(views);
	}
}

function staleRevision(): RemoteOperationError {
	return new RemoteOperationError("file_changed", "The plugin files changed; ask for the plugin views again", true);
}

/** Whether a file, as a path below the plugin root, is one the plugin's view loads. */
function bundleFileFilter(bundle: RemotePluginBundle): (relativePath: string) => boolean {
	const files = new Set([bundle.entry, ...bundle.styles, ...Object.values(bundle.locales)].map(toPosix));
	// An entry at the root has no directory of its own to serve; listing it alone beats exposing the project.
	const entryDir = posix.dirname(toPosix(bundle.entry));
	const directory = entryDir === "." ? undefined : `${entryDir}/`;
	return (relativePath) => {
		const path = toPosix(relativePath);
		return files.has(path) || (directory !== undefined && path.startsWith(directory));
	};
}

function toPosix(path: string): string {
	return posix.normalize(path.split(sep).join("/"));
}

function localeFiles(root: string): Record<string, string> {
	try {
		const locales: Record<string, string> = {};
		for (const file of readdirSync(join(root, "locales"))) {
			if (file.endsWith(".json")) locales[file.slice(0, -".json".length)] = `locales/${file}`;
		}
		return locales;
	} catch {
		return {};
	}
}

interface AssetRequest {
	readonly pluginId?: string;
	readonly revision: string;
	readonly path: string;
	readonly offset: number;
	readonly length: number;
}

function readAssetRequest(payload: unknown): AssetRequest {
	const record = (typeof payload === "object" && payload !== null ? payload : {}) as Record<string, unknown>;
	const { pluginId, revision, path, offset, length } = record;
	if (typeof revision !== "string" || !revision)
		throw new RemoteOperationError("invalid_frame", "revision is required");
	if (typeof path !== "string" || !path) throw new RemoteOperationError("invalid_frame", "path is required");
	if (pluginId !== undefined && (typeof pluginId !== "string" || !pluginId)) {
		throw new RemoteOperationError("invalid_frame", "pluginId must be a non-empty string");
	}
	if (offset !== undefined && (typeof offset !== "number" || !Number.isSafeInteger(offset) || offset < 0)) {
		throw new RemoteOperationError("invalid_frame", "offset must be a non-negative integer");
	}
	if (length !== undefined && (typeof length !== "number" || !Number.isSafeInteger(length) || length <= 0)) {
		throw new RemoteOperationError("invalid_frame", "length must be a positive integer");
	}
	return {
		pluginId,
		revision,
		path,
		offset: offset ?? 0,
		length: Math.min(length ?? REMOTE_FILE_CHUNK_BYTES, REMOTE_FILE_CHUNK_BYTES),
	};
}

/**
 * One chunk of a file below `root`. A path that climbs out, is absolute, leads out through
 * a symlink, or that `allows` refuses answers `not_found`, the same as a file that does not exist.
 */
async function readChunk(
	root: string,
	path: string,
	offset: number,
	chunkBytes: number,
	allows?: (relativePath: string) => boolean,
): Promise<RemotePluginAssetChunk> {
	const notFound = () => new RemoteOperationError("not_found", "File was not found");
	if (path.includes("\0") || isAbsolute(path) || /^[a-zA-Z]:/.test(path) || path.split(/[\\/]/).includes("..")) {
		throw notFound();
	}
	let real: string;
	try {
		const [realRoot, realTarget] = await Promise.all([realpath(root), realpath(resolve(root, path))]);
		const inside = relative(realRoot, realTarget);
		if (!inside || inside.startsWith("..") || isAbsolute(inside)) throw notFound();
		// Judged on where the file really is, so a symlink inside an allowed directory cannot lead out of it.
		if (allows && !allows(inside)) throw notFound();
		real = realTarget;
	} catch {
		throw notFound();
	}
	const stats = await stat(real).catch(() => undefined);
	if (!stats?.isFile()) throw notFound();
	if (offset > stats.size) throw new RemoteOperationError("invalid_frame", "offset is past the end");
	const length = Math.min(chunkBytes, stats.size - offset);
	const handle = await open(real, "r");
	try {
		const buffer = Buffer.alloc(length);
		const { bytesRead } = await handle.read(buffer, 0, length, offset);
		return {
			data: buffer.subarray(0, bytesRead).toString("base64"),
			offset,
			size: stats.size,
			mimeType: assetMimeType(real),
		};
	} finally {
		await handle.close();
	}
}

/** What the browser needs to run a plugin bundle; everything else falls back to the file preview's types. */
function assetMimeType(path: string): string {
	switch (extname(path).toLowerCase()) {
		case ".js":
		case ".mjs":
			return "text/javascript";
		case ".css":
			return "text/css";
		case ".wasm":
			return "application/wasm";
		case ".map":
			return "application/json";
		case ".woff":
			return "font/woff";
		case ".woff2":
			return "font/woff2";
		case ".ttf":
			return "font/ttf";
		case ".otf":
			return "font/otf";
		default:
			return remoteMimeType(path);
	}
}

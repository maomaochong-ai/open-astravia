import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import {
	isPluginApiCompatible,
	parsePluginCommandNames,
	parsePluginManifest,
	validatePluginRelativePath,
} from "@astravia-org/plugin-sdk/manifest";
import type {
	InstalledPlugin,
	InstalledPluginTheme,
	PluginLocales,
	PluginManifest,
} from "../../preload/api-types/plugins.js";
import { projectPluginDecor, readPluginLocales, readPluginThemes, resolvePluginIcon } from "./plugin-package.js";
import type { SystemPluginPreferenceStore } from "./plugin-registry-store.js";

interface SystemPluginCatalogLogger {
	warn(message: string, error?: unknown): void;
}

export interface SystemPluginCatalogDependencies {
	baseDir(): string;
	preferences: Pick<SystemPluginPreferenceStore, "read" | "write">;
	requiredPluginIds: ReadonlySet<string>;
	hostApiVersion: string;
	isPackaged: boolean;
	registerModeGate(pluginId: string): void;
	logger: SystemPluginCatalogLogger;
}

export class SystemPluginCatalog {
	private cache: InstalledPlugin[] | undefined;
	private cacheSignature = "";
	private readonly ids = new Set<string>();

	constructor(private readonly dependencies: SystemPluginCatalogDependencies) {}

	/**
	 * 系统插件目录的轻量指纹：目录条目与各插件清单的修改时间。
	 * 开发时重建某个内置插件会直接替换 staging 目录，能力页刷新时应立即看到新增或更新的内置插件，
	 * 而不是等到应用重启。
	 */
	private directorySignature(baseDir: string): string {
		if (!existsSync(baseDir)) return "";
		return readdirSync(baseDir)
			.sort()
			.map((entry) => {
				const dir = join(baseDir, entry);
				try {
					if (!statSync(dir).isDirectory()) return "";
					const manifestFile = join(dir, "plugin.json");
					if (!existsSync(manifestFile)) return "";
					// 解包后的文件修改时间可能被归档固定为同一值，因此用清单内容与 dist 文件清单做指纹。
					const manifest = readFileSync(manifestFile, "utf-8");
					const outputFiles = existsSync(join(dir, "dist")) ? readdirSync(join(dir, "dist")).sort().join(",") : "";
					return `${entry}:${manifest}:${outputFiles}`;
				} catch {
					return "";
				}
			})
			.filter(Boolean)
			.join("\n---\n");
	}

	list(force = false): InstalledPlugin[] {
		// 打包后系统插件目录随安装包固定，首次发现后直接复用缓存，不再读取目录/插件清单。
		if (this.dependencies.isPackaged && this.cache && !force) return this.cache;
		const baseDir = this.dependencies.baseDir();
		const signature = this.dependencies.isPackaged ? "" : this.directorySignature(baseDir);
		if (this.cache && !force && signature === this.cacheSignature) return this.cache;
		const result: InstalledPlugin[] = [];
		this.ids.clear();
		if (existsSync(baseDir)) {
			const preferences = this.dependencies.preferences.read();
			for (const entry of readdirSync(baseDir)) {
				const dir = join(baseDir, entry);
				try {
					if (!statSync(dir).isDirectory()) continue;
					const manifestFile = join(dir, "plugin.json");
					if (!existsSync(manifestFile)) continue;
					const manifest = parsePluginManifest(JSON.parse(readFileSync(manifestFile, "utf-8")));
					if (manifest.entry && !existsSync(join(dir, manifest.entry))) {
						this.dependencies.logger.warn(`discover: 跳过 ${manifest.id}：staging 缺少入口 (${manifest.entry})`);
						continue;
					}
					if (manifest.contributionMode?.hardIsolation) this.dependencies.registerModeGate(manifest.id);
					result.push(
						this.fromManifest(
							manifest,
							preferences[manifest.id]?.enabled ?? true,
							readPluginLocales(dir, this.dependencies.logger),
							readPluginThemes(dir, manifest, this.dependencies.logger),
							preferences[manifest.id]?.disabledCommands ?? [],
						),
					);
					this.ids.add(manifest.id);
				} catch (error) {
					this.dependencies.logger.warn(`discover: 跳过 ${entry}：`, error);
				}
			}
		}
		this.cache = result;
		this.cacheSignature = signature;
		return result;
	}

	has(id: string): boolean {
		if (!this.cache) this.list();
		return this.ids.has(id);
	}

	setEnabled(id: string, enabled: boolean): InstalledPlugin {
		this.requireCurrent(id);
		if (!enabled && this.dependencies.requiredPluginIds.has(id)) {
			throw new Error(`Required system plugin cannot be disabled: ${id}`);
		}
		const preferences = this.dependencies.preferences.read();
		preferences[id] = { ...preferences[id], enabled };
		this.dependencies.preferences.write(preferences);
		return this.requireRefreshed(id);
	}

	grantCommands(id: string, names: string[]): InstalledPlugin {
		const current = this.requireCurrent(id);
		const requested = parsePluginCommandNames(names);
		const declared = new Set(current.declaredCommands);
		const preferences = this.dependencies.preferences.read();
		const previous = preferences[id]?.disabledCommands ?? [];
		const disabledCommands = previous.filter((name) => !requested.includes(name) && declared.has(name));
		preferences[id] = {
			enabled: preferences[id]?.enabled ?? current.enabled,
			disabledCommands,
		};
		this.dependencies.preferences.write(preferences);
		return this.requireRefreshed(id);
	}

	revokeCommands(id: string, names: string[]): InstalledPlugin {
		const current = this.requireCurrent(id);
		const requested = parsePluginCommandNames(names);
		const declared = new Set(current.declaredCommands);
		const preferences = this.dependencies.preferences.read();
		const previous = preferences[id]?.disabledCommands ?? [];
		const disabledCommands = Array.from(new Set([...previous, ...requested.filter((name) => declared.has(name))]));
		preferences[id] = {
			enabled: preferences[id]?.enabled ?? current.enabled,
			disabledCommands,
		};
		this.dependencies.preferences.write(preferences);
		return this.requireRefreshed(id);
	}

	rootPath(pluginId: string): string {
		return join(this.dependencies.baseDir(), pluginId);
	}

	private requireCurrent(id: string): InstalledPlugin {
		const current = this.list().find((plugin) => plugin.id === id);
		if (!current) throw new Error(`Plugin not found: ${id}`);
		return current;
	}

	private requireRefreshed(id: string): InstalledPlugin {
		const refreshed = this.list(true).find((plugin) => plugin.id === id);
		if (!refreshed) throw new Error(`Plugin not found: ${id}`);
		return refreshed;
	}

	private fromManifest(
		manifest: PluginManifest,
		enabled: boolean,
		locales: PluginLocales,
		themes: InstalledPluginTheme[],
		disabledCommands: string[],
	): InstalledPlugin {
		if (!isPluginApiCompatible(this.dependencies.hostApiVersion, manifest.pluginApiVersion)) {
			throw new Error(`Unsupported plugin API version: ${manifest.pluginApiVersion}`);
		}
		const now = new Date().toISOString();
		const required = this.dependencies.requiredPluginIds.has(manifest.id);
		const declaredCommands = manifest.commands ?? [];
		return {
			id: manifest.id,
			name: manifest.name,
			version: manifest.version,
			activeVersion: manifest.version,
			pluginApiVersion: manifest.pluginApiVersion,
			entryUrl: manifest.entry ? this.toResourceUrl(manifest.id, manifest.entry, manifest.version) : undefined,
			moduleFederation: manifest.moduleFederation,
			themes,
			...projectPluginDecor(manifest, (path) => this.toResourceUrl(manifest.id, path, manifest.version)),
			agent: manifest.agent,
			cliProviders: manifest.providers?.cli ?? [],
			oauthProviders: manifest.providers?.oauth ?? [],
			serviceProviders: manifest.providers?.services ?? [],
			styleUrls: (manifest.styles ?? []).map((style) => this.toResourceUrl(manifest.id, style, manifest.version)),
			permissions: manifest.permissions ?? [],
			grantedPermissions: manifest.permissions ?? [],
			allowedNetworkHosts: manifest.network?.allowedHosts ?? [],
			allowedBrowserHosts: manifest.browser?.allowedHosts ?? [],
			declaredCommands,
			grantedCommandNames: declaredCommands.filter((name) => !disabledCommands.includes(name)),
			description: manifest.description,
			author: manifest.author,
			iconUrl: resolvePluginIcon(manifest.icon, (path) => this.toResourceUrl(manifest.id, path, manifest.version)),
			guidingWords: manifest.guidingWords,
			defaultLocale: manifest.defaultLocale ?? "zh",
			locales,
			enabled: required || enabled,
			required,
			installedAt: now,
			updatedAt: now,
			source: "system",
			trustLevel: "official",
			rootPath: this.rootPath(manifest.id),
		};
	}

	private toResourceUrl(pluginId: string, relativePath: string, version: string): string {
		const normalized = validatePluginRelativePath(relativePath, "path");
		const cacheVersion = this.dependencies.isPackaged
			? version
			: this.resourceCacheVersion(pluginId, normalized, version);
		return `astravia-plugin://${pluginId}/${normalized}?v=${encodeURIComponent(cacheVersion)}`;
	}

	private resourceCacheVersion(pluginId: string, relativePath: string, version: string): string {
		try {
			return `${version}-${Math.floor(statSync(join(this.rootPath(pluginId), relativePath)).mtimeMs)}`;
		} catch {
			return version;
		}
	}
}

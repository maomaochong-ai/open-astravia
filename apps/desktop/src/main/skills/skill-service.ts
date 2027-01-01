import { chmodSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, sep } from "node:path";
import { getAstraviaHomePath } from "@astravia/action-rpc";
import { resolvePluginText } from "@astravia-org/plugin-sdk";
import type { AppMonitorResourceOperation } from "../../preload/api-types/app-monitor.js";
import type { SkillPresentation, SkillProvenance } from "../../preload/api-types/skills.js";
import { resolveProvidedSkillPresentationIcon } from "../../shared/ability-presentation.js";
import { removeAbilityLedgerEntry } from "../abilities/ability-ledger.js";
import type { AbilityLifecycleLogContext } from "../abilities/ability-lifecycle-log.js";
import {
	installedPluginAssetUrl,
	resolveInstalledPluginPresentationIcon,
} from "../abilities/presentation/installed-plugin-presentation.js";
import { loadSkillPackagePresentationIcon } from "../abilities/presentation/skill-package-presentation.js";
import { createDesktopSkillResourceRuntime } from "../agent-runtime/resource-runtime.js";
import { recordAppMonitorEvent } from "../app-monitor/app-monitor-service.js";
import {
	builtinSkillText,
	getBuiltinSkillPaths,
	isBuiltinSkillFile,
	readBuiltinSkillsManifest,
} from "../builtin-skills.js";
import { readDesktopConfig } from "../config/desktop-config-store.js";
import { getAppLanguage } from "../i18n/index.js";
import { getAppLogger } from "../logger.js";
import { listPlugins, onPluginsChanged, pluginAgentContributionService } from "../plugins/plugin-catalog.js";
import { classifyListedSkill } from "./skill-list-policy.js";
import { buildPluginSkillSources, findPluginSkillSource, resolvePluginSkillPresentation } from "./skill-provenance.js";

const skillsLog = getAppLogger("skills");
const skillsBaseDir = join(getAstraviaHomePath(), "skills");
const manifestPath = join(getAstraviaHomePath(), "skills-manifest.json");

function isManagedSkillFile(filePath: string): boolean {
	const path = relative(skillsBaseDir, filePath);
	return path !== "" && path !== ".." && !path.startsWith(`..${sep}`) && !isAbsolute(path);
}

export type InstalledSkillType = "skill";

export interface InstalledMarketSkill {
	name: string;
	version: string;
	installedAt: string;
	source: "market";
	enabled: boolean;
	type?: InstalledSkillType;
	alias?: string;
	marketDescription?: string;
}

export interface InstalledCustomSkill {
	name: string;
	version: string;
	installedAt: string;
	source: "custom";
	enabled: boolean;
	type: InstalledSkillType;
	provenance?: SkillProvenance;
	alias?: string;
	description: string;
}

export type InstalledSkill = InstalledMarketSkill | InstalledCustomSkill;

export interface ListedSkill {
	name: string;
	alias?: string;
	description: string;
	source: string;
	/** 结构化来源；缺失时按旧 source 兼容推断。 */
	provenance?: SkillProvenance;
	/** 插件贡献的 skill 来源插件 ID；其它来源未定义。 */
	sourcePluginId?: string;
	/** 产品界面的展示策略；不影响运行时加载与调用。 */
	presentation?: SkillPresentation;
	type: InstalledSkillType;
	/** 插件贡献 skill 时带宿主插件 iconUrl，供命令区 / 能力页展示。 */
	icon?: string;
	/** 蜂巢技能的色板序号（0–15）；普通技能缺省。 */
	swarmColor?: number;
	/** 只能显式调用（蜂巢技能强制）。 */
	disableModelInvocation?: boolean;
}

export function getSkillBaseDir(): string {
	return skillsBaseDir;
}

export function recordSkillResourceEvent(input: {
	name: string;
	type: InstalledSkillType;
	source?: "market" | "custom";
	operation: AppMonitorResourceOperation;
	logContext?: AbilityLifecycleLogContext;
}): void {
	try {
		recordAppMonitorEvent(
			{
				type: "resource.lifecycle",
				resourceKind: input.type,
				operation: input.operation,
				resourceId: input.name,
				...(input.source ? { source: input.source } : {}),
			},
			input.logContext,
		);
	} catch {
		// Monitoring must not affect skill operations.
	}
}

export function readSkillsManifest(): Record<string, InstalledSkill> {
	if (!existsSync(manifestPath)) return {};
	try {
		const manifest = JSON.parse(readFileSync(manifestPath, "utf-8")) as Record<string, InstalledSkill>;
		for (const [name, entry] of Object.entries(manifest)) {
			// 场景功能已移除：旧清单里遗留的 scene 条目不再对应任何可加载资源。
			if ((entry as { type?: string }).type === "scene") {
				delete manifest[name];
				continue;
			}
			if (entry.enabled === undefined) entry.enabled = true;
		}
		return manifest;
	} catch {
		return {};
	}
}

export function writeSkillsManifest(manifest: Record<string, InstalledSkill>): void {
	const dir = dirname(manifestPath);
	if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
	writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), "utf-8");
}

export function ensureDirWritable(dir: string): void {
	if (!existsSync(dir)) return;
	try {
		const mode = statSync(dir).mode & 0o777;
		if ((mode & 0o200) === 0) chmodSync(dir, mode | 0o200);
	} catch {
		// Let the following write operation report the concrete error.
	}
}

interface CachedSkillRuntime {
	runtime: ReturnType<typeof createDesktopSkillResourceRuntime>;
	ready: Promise<void> | undefined;
}

/** 保留少量最近使用的运行时；cwd/插件路径变化会生成新键，旧实例按 LRU 淘汰。 */
const MAX_CACHED_SKILL_RUNTIMES = 8;

export class SkillService {
	private readonly skillRuntimes = new Map<string, CachedSkillRuntime>();

	constructor() {
		onPluginsChanged(() => this.invalidateSkillRuntimes());
	}

	async list(cwd?: string): Promise<ListedSkill[]> {
		const desktopConfig = await readDesktopConfig();
		const includeAgentSkills = desktopConfig.experimental?.agentSkills !== false;
		const pluginRuntime = pluginAgentContributionService.buildRuntimeConfig();
		const skillPathContributions = pluginRuntime?.skillPathContributions ?? [];
		const pluginSkillPaths = skillPathContributions.flatMap((contribution) => contribution.paths);
		const builtinSkillPaths = getBuiltinSkillPaths();
		const loader = await this.resolveSkillRuntime({
			cwd,
			includeAgentSkills,
			additionalSkillPaths: [...pluginSkillPaths, ...builtinSkillPaths],
		});
		const { skills } = loader.getSkills();
		const manifest = readSkillsManifest();
		const builtinManifest = readBuiltinSkillsManifest();
		// Provider 呈现由本地包解析：ability.json 优先，plugin.json 作为品牌回退。
		const plugins = listPlugins();
		const pluginById = new Map(plugins.map((plugin) => [plugin.id, plugin]));
		const pluginIconById = new Map(
			plugins.map((plugin) => {
				try {
					return [plugin.id, resolveInstalledPluginPresentationIcon(plugin)] as const;
				} catch (error) {
					skillsLog.warn(`plugin ${plugin.id} presentation ignored`, error);
					return [plugin.id, plugin.iconUrl] as const;
				}
			}),
		);
		const pluginSources = buildPluginSkillSources(skillPathContributions, pluginIconById);
		const language = getAppLanguage();
		const listed = skills
			.map((skill) => {
				const isBuiltin = isBuiltinSkillFile(skill.filePath);
				const pluginSource = isBuiltin ? undefined : findPluginSkillSource(skill.filePath, pluginSources);
				const builtinEntry = isBuiltin ? builtinManifest[skill.name] : undefined;
				const entry = !isBuiltin && isManagedSkillFile(skill.filePath) ? manifest[skill.name] : undefined;
				// 来源与启停只由 classifyListedSkill 判定：名字命中清单用清单，组合包成员按
				// 文件位置归到所属市场包（包停用 → 成员一并隐藏，来源也不落成「我的」）。
				const classified = classifyListedSkill({
					name: skill.name,
					filePath: skill.filePath,
					builtin: isBuiltin,
					...(builtinEntry ? { builtinEnabled: builtinEntry.enabled === true } : {}),
					manifest,
					managedBaseDir: skillsBaseDir,
					scannedSource: skill.source,
					...(skill.provenance ? { scannedProvenance: skill.provenance } : {}),
					...(pluginSource ? { pluginId: pluginSource.pluginId } : {}),
				});
				return { skill, isBuiltin, builtinEntry, entry, pluginSource, classified };
			})
			.filter(({ classified }) => classified.listed)
			.map(({ skill, isBuiltin, builtinEntry, entry, pluginSource, classified }): ListedSkill => {
				const sourcePlugin = pluginSource ? pluginById.get(pluginSource.pluginId) : undefined;
				const presentation =
					pluginSource && sourcePlugin
						? resolvePluginSkillPresentation(pluginSource, skill.name, (raw) => {
								const resolved = resolvePluginText(
									raw,
									sourcePlugin.locales,
									language,
									sourcePlugin.defaultLocale,
								);
								const placeholder = raw.match(/^%([^%]+)%$/);
								return placeholder && resolved === placeholder[1] ? undefined : resolved;
							})
						: undefined;
				let declaredIcon: string | undefined;
				try {
					declaredIcon = loadSkillPackagePresentationIcon({
						filePath: skill.filePath,
						baseDir: skill.baseDir,
						...(sourcePlugin
							? { assetUrlResolver: (absolutePath) => installedPluginAssetUrl(sourcePlugin, absolutePath) }
							: {}),
					});
				} catch (error) {
					skillsLog.warn(`skill ${skill.name} presentation ignored`, error);
				}
				const icon = resolveProvidedSkillPresentationIcon({
					skillIcon: declaredIcon,
					providerIcon: pluginSource?.icon,
				});
				return {
					name: skill.name,
					// 内置 Skill 的展示文案跟随宿主语言（catalog 缺译才回落清单里的中文）。
					alias: isBuiltin
						? builtinSkillText(skill.name, "name", builtinEntry?.alias || skill.alias)
						: skill.alias || entry?.alias,
					description: isBuiltin
						? (builtinSkillText(skill.name, "description", builtinEntry?.description) ?? skill.description)
						: (entry?.source === "market" ? entry.marketDescription : entry?.description) || skill.description,
					source: classified.origin.source,
					provenance: classified.origin.provenance,
					...(presentation ? { presentation } : {}),
					...(pluginSource ? { sourcePluginId: pluginSource.pluginId } : {}),
					type: "skill",
					...(icon ? { icon } : {}),
					...(skill.swarmColor !== undefined ? { swarmColor: skill.swarmColor } : {}),
					...(skill.disableModelInvocation ? { disableModelInvocation: true } : {}),
				};
			});

		const bySource: Record<string, number> = {};
		for (const item of listed) bySource[item.source] = (bySource[item.source] ?? 0) + 1;
		skillsLog.debug("skills listed", {
			scope: cwd ? "workspace" : "global",
			includeAgentSkills,
			total: listed.length,
			bySource,
		});
		return listed;
	}

	private async resolveSkillRuntime(input: {
		cwd?: string;
		includeAgentSkills: boolean;
		additionalSkillPaths: string[];
	}): Promise<CachedSkillRuntime["runtime"]> {
		const key = JSON.stringify([input.cwd ?? null, input.includeAgentSkills, input.additionalSkillPaths]);
		const existing = this.skillRuntimes.get(key);
		if (existing) {
			this.skillRuntimes.delete(key);
			this.skillRuntimes.set(key, existing);
			if (existing.ready) await existing.ready;
			else await existing.runtime.refreshSkillsIfChanged();
			return existing.runtime;
		}
		const runtime = createDesktopSkillResourceRuntime(input);
		const entry: CachedSkillRuntime = { runtime, ready: undefined };
		let ready: Promise<void>;
		ready = runtime
			.reload()
			.catch((error: unknown) => {
				if (this.skillRuntimes.get(key) === entry) this.skillRuntimes.delete(key);
				throw error;
			})
			.finally(() => {
				if (entry.ready === ready) entry.ready = undefined;
			});
		entry.ready = ready;
		this.skillRuntimes.set(key, entry);
		this.evictSkillRuntimes();
		await ready;
		return runtime;
	}

	private evictSkillRuntimes(): void {
		if (this.skillRuntimes.size <= MAX_CACHED_SKILL_RUNTIMES) return;
		for (const [key, entry] of this.skillRuntimes) {
			if (this.skillRuntimes.size <= MAX_CACHED_SKILL_RUNTIMES) break;
			if (entry.ready) continue;
			this.skillRuntimes.delete(key);
		}
	}

	private invalidateSkillRuntimes(): void {
		this.skillRuntimes.clear();
	}

	getManifest(): Record<string, InstalledSkill> {
		return readSkillsManifest();
	}

	setEnabled(name: string, enabled: boolean): { name: string; enabled: boolean } {
		const manifest = readSkillsManifest();
		const entry = manifest[name];
		if (!entry) throw new Error(`Skill "${name}" is not installed`);
		if (entry.enabled !== enabled) {
			entry.enabled = enabled;
			writeSkillsManifest(manifest);
			this.invalidateSkillRuntimes();
			recordSkillResourceEvent({
				name,
				type: "skill",
				source: entry.source,
				operation: enabled ? "enabled" : "disabled",
			});
		}
		return { name, enabled: entry.enabled };
	}

	toggle(name: string): { name: string; enabled: boolean } {
		const entry = readSkillsManifest()[name];
		if (!entry) throw new Error(`Skill "${name}" is not installed`);
		return this.setEnabled(name, !entry.enabled);
	}

	async uninstall(name: string): Promise<void> {
		const manifest = readSkillsManifest();
		const baseDir = getSkillBaseDir();
		ensureDirWritable(baseDir);
		const skillDir = join(baseDir, name);
		const previous = manifest[name];
		if (existsSync(skillDir)) {
			ensureDirWritable(skillDir);
			await rm(skillDir, { recursive: true, force: true });
		}
		delete manifest[name];
		writeSkillsManifest(manifest);
		this.invalidateSkillRuntimes();
		removeAbilityLedgerEntry("skill", name);
		recordSkillResourceEvent({
			name,
			type: "skill",
			source: previous?.source,
			operation: "uninstalled",
		});
	}
}

const desktopSkillService = new SkillService();

export function getDesktopSkillService(): SkillService {
	return desktopSkillService;
}

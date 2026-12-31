import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { getAstraviaHomePath } from "@astravia/action-rpc";
import { atomicWriteJSON } from "@astravia/toolkit/atomic-write";
import type {
	AbilityBlock,
	AbilityInstallMetadata,
	AbilityInstallOrigin,
	AbilityLedger,
	AbilityLedgerEntry,
	AbilityLedgerType,
} from "../../preload/api-types/abilities.js";
import { ABILITY_LEDGER_SCHEMA_VERSION, migrateAbilityLedgerConfig } from "./ability-ledger-migrations.js";
import { COMMUNITY_MARKETPLACE_SOURCE_ID } from "./open-marketplace/official-marketplace-source.js";

/**
 * 能力安装台账（ADR-0049）。
 *
 * 只记录「装了哪些能力、什么版本」，**不改变任何物理安装位置**：
 * skill → `~/.astravia/skills/<slug>`、
 * plugin → `~/.astravia/plugins/<slug>`、mcp → `~/.astravia/agent/mcp.json` 的一个 key。
 * bundle 不进台账（状态由成员派生）。
 *
 * 并发：所有读改写都在**一个同步 tick** 内完成（主进程 JS 单线程 → 不会与其它
 * 写入者交错），落盘走 atomicWriteJSON（临时文件 + rename），崩溃不会留下半截文件。
 *
 * 本模块刻意不依赖 getAppLogger：它被 mcp-settings-service 等带单测的模块引用，
 * 而 logger 会连带 electron-log/main（node 测试环境下加载不了 electron）。
 */
const ledgerPath = join(getAstraviaHomePath(), "abilities.json");
const skillsBaseDir = join(getAstraviaHomePath(), "skills");
const pluginsBaseDir = join(getAstraviaHomePath(), "plugins");
const mcpConfigPath = join(getAstraviaHomePath(), "agent", "mcp.json");

const LEDGER_TYPES = new Set<string>(["skill", "plugin", "mcp"]);

interface PersistedAbilityLedger {
	schemaVersion: typeof ABILITY_LEDGER_SCHEMA_VERSION;
	entries: AbilityLedger;
}

function buildAbilityLedgerKey(type: AbilityLedgerType, physicalName: string): string {
	return `${type}:${physicalName}`;
}

function parseAbilityLedgerKey(key: string): { type: AbilityLedgerType; slug: string } | null {
	const separator = key.indexOf(":");
	if (separator <= 0) return null;
	const type = key.slice(0, separator);
	const slug = key.slice(separator + 1);
	if (!slug || !LEDGER_TYPES.has(type)) return null;
	return { type: type as AbilityLedgerType, slug };
}

function parseEntry(value: unknown): AbilityLedgerEntry | null {
	if (value == null || typeof value !== "object" || Array.isArray(value)) return null;
	const entry = value as Record<string, unknown>;
	if (typeof entry.version !== "string" || typeof entry.installedAt !== "string") return null;
	let origin: AbilityInstallOrigin | undefined;
	if (entry.origin != null && typeof entry.origin === "object" && !Array.isArray(entry.origin)) {
		const candidate = entry.origin as Record<string, unknown>;
		if (candidate.kind === "server") {
			origin = { kind: "server" };
		} else if (
			candidate.kind === "github-marketplace" &&
			typeof candidate.marketplace === "string" &&
			typeof candidate.marketplaceVersion === "string" &&
			typeof candidate.repository === "string"
		) {
			origin = {
				kind: "github-marketplace",
				...(typeof candidate.sourceId === "string" ? { sourceId: candidate.sourceId } : {}),
				marketplace: candidate.marketplace,
				marketplaceVersion: candidate.marketplaceVersion,
				repository: candidate.repository,
				...(typeof candidate.ref === "string" ? { ref: candidate.ref } : {}),
			};
		} else if (
			candidate.kind === "github-repository" &&
			typeof candidate.repository === "string" &&
			typeof candidate.fingerprint === "string"
		) {
			origin = {
				kind: "github-repository",
				repository: candidate.repository,
				...(typeof candidate.repositoryId === "number" ? { repositoryId: candidate.repositoryId } : {}),
				...(typeof candidate.releaseTag === "string" ? { releaseTag: candidate.releaseTag } : {}),
				...(typeof candidate.ref === "string" ? { ref: candidate.ref } : {}),
				...(typeof candidate.directory === "string" ? { directory: candidate.directory } : {}),
				...(typeof candidate.commit === "string" ? { commit: candidate.commit } : {}),
				fingerprint: candidate.fingerprint,
			};
		}
	}
	const configVersion =
		typeof entry.configVersion === "number" && Number.isInteger(entry.configVersion) && entry.configVersion > 0
			? entry.configVersion
			: undefined;
	const catalogId = typeof entry.catalogId === "string" && entry.catalogId.trim() ? entry.catalogId : undefined;
	const slug = typeof entry.slug === "string" && entry.slug.trim() ? entry.slug : undefined;
	const runtimeName =
		typeof entry.runtimeName === "string" && entry.runtimeName.trim() ? entry.runtimeName : undefined;
	return {
		version: entry.version,
		installedAt: entry.installedAt,
		...(origin ? { origin } : {}),
		...(configVersion ? { configVersion } : {}),
		...(catalogId ? { catalogId } : {}),
		...(slug ? { slug } : {}),
		...(runtimeName ? { runtimeName } : {}),
		...(isRecord(entry.blocked) ? { blocked: parseBlock(entry.blocked) } : {}),
	};
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return value != null && typeof value === "object" && !Array.isArray(value);
}

/** A block with an unreadable reason is still a block. */
function parseBlock(value: Record<string, unknown>): AbilityBlock {
	if (!isRecord(value.reason)) return {};
	const reason = Object.fromEntries(
		Object.entries(value.reason).filter((item): item is [string, string] => typeof item[1] === "string"),
	);
	return Object.keys(reason).length > 0 ? { reason } : {};
}

function normalizeLedgerConfig(value: unknown): PersistedAbilityLedger {
	const record =
		value != null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
	const rawEntries =
		record.entries != null && typeof record.entries === "object" && !Array.isArray(record.entries)
			? (record.entries as Record<string, unknown>)
			: {};
	const entries: AbilityLedger = {};
	for (const [key, rawEntry] of Object.entries(rawEntries)) {
		if (!parseAbilityLedgerKey(key)) continue;
		const entry = parseEntry(rawEntry);
		if (entry) entries[key] = entry;
	}
	return { schemaVersion: ABILITY_LEDGER_SCHEMA_VERSION, entries };
}

/** 原样读盘（不做漂移剔除），并把旧版扁平台账迁移为带 schemaVersion 的配置。 */
function readLedgerFile(): AbilityLedger {
	if (!existsSync(ledgerPath)) return {};
	try {
		const parsed: unknown = JSON.parse(readFileSync(ledgerPath, "utf-8"));
		const migration = migrateAbilityLedgerConfig(parsed);
		const config = normalizeLedgerConfig(migration.config);
		if (migration.migrated) atomicWriteJSON(ledgerPath, config);
		return config.entries;
	} catch {
		// 台账损坏时按空台账处理：下一次安装会重新写出（与 skills-manifest / plugins-manifest 同惯例）。
		return {};
	}
}

function writeLedgerFile(ledger: AbilityLedger): void {
	atomicWriteJSON(ledgerPath, {
		schemaVersion: ABILITY_LEDGER_SCHEMA_VERSION,
		entries: ledger,
	} satisfies PersistedAbilityLedger);
}

/**
 * mcp.json 里当前存在的 server 名集合。
 * 返回 null 表示「读不出来」（文件损坏等）——此时不对 mcp 条目做漂移剔除，
 * 避免一次读取失败就把台账里的 mcp 记录全部清空。
 */
function readMcpServerNames(): Set<string> | null {
	if (!existsSync(mcpConfigPath)) return new Set();
	try {
		const parsed: unknown = JSON.parse(readFileSync(mcpConfigPath, "utf-8"));
		if (parsed == null || typeof parsed !== "object" || Array.isArray(parsed)) return null;
		const servers = (parsed as Record<string, unknown>).mcpServers;
		if (servers == null || typeof servers !== "object" || Array.isArray(servers)) return null;
		return new Set(Object.keys(servers as Record<string, unknown>));
	} catch {
		return null;
	}
}

/** 台账条目对应的产物/配置是否仍然存在（漂移判定）。 */
function isAbilityStillInstalled(type: AbilityLedgerType, slug: string, mcpServerNames: Set<string> | null): boolean {
	switch (type) {
		case "skill":
			return existsSync(join(skillsBaseDir, slug));
		case "plugin":
			return existsSync(join(pluginsBaseDir, slug));
		case "mcp":
			return mcpServerNames === null || mcpServerNames.has(slug);
	}
}

/**
 * 读取全量台账，并剔除「台账说装了、实际已不在」的漂移条目（有剔除则立即落盘）。
 */
export function readAbilityLedger(): AbilityLedger {
	const ledger = readLedgerFile();
	const mcpServerNames = readMcpServerNames();
	const alive: AbilityLedger = {};
	let dropped = false;
	for (const [key, entry] of Object.entries(ledger)) {
		const parsed = parseAbilityLedgerKey(key);
		if (parsed && isAbilityStillInstalled(parsed.type, parsed.slug, mcpServerNames)) {
			alive[key] = entry;
		} else {
			dropped = true;
		}
	}
	if (dropped) writeLedgerFile(alive);
	return alive;
}

/**
 * 记录一次安装/升级。已有条目保留原 installedAt；调用方未传 metadata 时也保留已有
 * origin / configVersion，避免插件 reload 等纯版本切换丢失 GitHub 来源。
 * 内置能力（skill-presets、系统插件）不进台账，调用方不应对其调用本函数。
 */
export function recordAbilityInstall(
	type: AbilityLedgerType,
	physicalName: string,
	version: string,
	metadata?: AbilityInstallMetadata,
): void {
	if (!physicalName.trim() || !version.trim()) {
		throw new Error(`Invalid ability ledger entry: ${type}:${physicalName}@${version}`);
	}
	const ledger = readLedgerFile();
	const key = buildAbilityLedgerKey(type, physicalName);
	const previous = ledger[key];
	// 目录标识属于原来的市场；改由仓库地址安装后不能再认作那个市场条目。
	const catalog = metadata?.origin?.kind === "github-repository" ? undefined : previous;
	const configVersion = metadata?.configVersion ?? previous?.configVersion;
	ledger[key] = {
		version,
		installedAt: previous?.installedAt ?? new Date().toISOString(),
		origin: metadata?.origin ?? previous?.origin ?? { kind: "server" },
		...(configVersion ? { configVersion } : {}),
		...((metadata?.catalogId ?? catalog?.catalogId) ? { catalogId: metadata?.catalogId ?? catalog?.catalogId } : {}),
		...((metadata?.slug ?? catalog?.slug) ? { slug: metadata?.slug ?? catalog?.slug } : {}),
		...(type === "mcp" ? { runtimeName: metadata?.runtimeName ?? previous?.runtimeName ?? physicalName } : {}),
		// 封禁针对来源里的具体版本：重装同一版本不能绕过，换了版本由下一次同步重新判断；
		// 换了来源就不再归原来的市场管，留着会永远解除不了。
		...(previous?.blocked && previous.version === version && keepsOrigin(previous.origin, metadata?.origin)
			? { blocked: previous.blocked }
			: {}),
	};
	writeLedgerFile(ledger);
}

function keepsOrigin(previous: AbilityLedgerEntry["origin"], next: AbilityLedgerEntry["origin"]): boolean {
	if (!next) return true;
	const sourceOf = (origin: AbilityLedgerEntry["origin"]) =>
		origin?.kind === "github-marketplace"
			? origin.sourceId
			: origin?.kind === "github-repository"
				? `repository:${origin.repository.toLowerCase()}`
				: undefined;
	if (sourceOf(previous) === sourceOf(next)) return true;
	// 社区索引也覆盖直接从仓库安装的插件（与 marketplace-blocklist 的 isCoveredBy 一致）；
	// 同一社区来源下换一种安装入口不应清掉封禁。
	const isCommunity = (origin: AbilityLedgerEntry["origin"]) =>
		origin?.kind === "github-marketplace" && origin.sourceId === COMMUNITY_MARKETPLACE_SOURCE_ID;
	const isRepository = (origin: AbilityLedgerEntry["origin"]) => origin?.kind === "github-repository";
	return (isCommunity(previous) && isRepository(next)) || (isRepository(previous) && isCommunity(next));
}

/** 记录或解除（`undefined`）市场对已装插件的封禁；不在台账里的插件忽略。 */
export function setPluginLedgerBlock(pluginId: string, block: AbilityBlock | undefined): void {
	const ledger = readLedgerFile();
	const key = buildAbilityLedgerKey("plugin", pluginId);
	const entry = ledger[key];
	if (!entry) return;
	const { blocked: _previous, ...rest } = entry;
	ledger[key] = block ? { ...rest, blocked: block } : rest;
	writeLedgerFile(ledger);
}

export function isPluginBlocked(pluginId: string): boolean {
	return readLedgerFile()[buildAbilityLedgerKey("plugin", pluginId)]?.blocked !== undefined;
}

/** 移除条目（卸载路径调用）。条目不存在时不落盘。 */
export function removeAbilityLedgerEntry(type: AbilityLedgerType, slug: string): void {
	const ledger = readLedgerFile();
	const key = buildAbilityLedgerKey(type, slug);
	if (!(key in ledger)) return;
	delete ledger[key];
	writeLedgerFile(ledger);
}

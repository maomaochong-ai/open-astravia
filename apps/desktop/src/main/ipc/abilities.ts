import { app, BrowserWindow, ipcMain } from "electron";
import type {
	AbilityInstallMetadata,
	AbilityInstallOrigin,
	AddMarketplaceSourceInput,
	OpenMarketplaceMcpRuntimeProgress,
	UpdateMarketplaceSourceInput,
} from "../../preload/api-types/abilities.js";
import { readAbilityLedger, recordAbilityInstall } from "../abilities/ability-ledger.js";
import { getGitHubInstallService } from "../abilities/github-install/github-install-production.js";
import { DEFAULT_MARKETPLACE_SOURCE_ID } from "../abilities/open-marketplace/official-marketplace-source.js";
import { getOpenMarketplaceManager } from "../abilities/open-marketplace/open-marketplace-manager.js";
import { listLocalAbilityPresentations } from "../abilities/presentation/local-ability-presentations.js";
import { recordAppMonitorEvent } from "../app-monitor/app-monitor-service.js";
import { readMcpConfig } from "../mcp/mcp-settings-service.js";

function requireString(value: unknown, field: string): string {
	if (typeof value !== "string" || !value.trim()) throw new Error(`${field} must be a non-empty string`);
	return value;
}

const MAX_MARKETPLACE_CREDENTIAL_LENGTH = 1024;

function parseMarketplaceCredential(value: unknown): string | undefined {
	if (value === undefined) return undefined;
	if (typeof value !== "string") throw new Error("credential must be a string");
	if (value.length > MAX_MARKETPLACE_CREDENTIAL_LENGTH) throw new Error("credential is too long");
	return value;
}

function parseAddSourceInput(value: unknown): AddMarketplaceSourceInput {
	if (value == null || typeof value !== "object" || Array.isArray(value)) {
		throw new Error("addMarketplaceSource requires an input object");
	}
	const input = value as Record<string, unknown>;
	if (input.name !== undefined && typeof input.name !== "string") throw new Error("name must be a string");
	if (input.ref !== undefined && typeof input.ref !== "string") throw new Error("ref must be a string");
	const credential = parseMarketplaceCredential(input.credential);
	return {
		repository: requireString(input.repository, "repository"),
		...(typeof input.name === "string" ? { name: input.name } : {}),
		...(typeof input.ref === "string" ? { ref: input.ref } : {}),
		...(credential === undefined ? {} : { credential }),
	};
}

function parseUpdateSourceInput(value: unknown): UpdateMarketplaceSourceInput {
	if (value == null || typeof value !== "object" || Array.isArray(value)) {
		throw new Error("updateMarketplaceSource requires an input object");
	}
	const input = value as Record<string, unknown>;
	if (input.name !== undefined && typeof input.name !== "string") throw new Error("name must be a string");
	if (input.ref !== undefined && typeof input.ref !== "string") throw new Error("ref must be a string");
	if (input.enabled !== undefined && typeof input.enabled !== "boolean") {
		throw new Error("enabled must be a boolean");
	}
	if (input.autoUpdate !== undefined && typeof input.autoUpdate !== "boolean") {
		throw new Error("autoUpdate must be a boolean");
	}
	const credential = parseMarketplaceCredential(input.credential);
	return {
		...(typeof input.name === "string" ? { name: input.name } : {}),
		...(typeof input.ref === "string" ? { ref: input.ref } : {}),
		...(typeof input.enabled === "boolean" ? { enabled: input.enabled } : {}),
		...(typeof input.autoUpdate === "boolean" ? { autoUpdate: input.autoUpdate } : {}),
		...(credential === undefined ? {} : { credential }),
	};
}

function parseAbilityInstallOrigin(value: unknown): AbilityInstallOrigin | undefined {
	if (value === undefined) return undefined;
	if (value == null || typeof value !== "object" || Array.isArray(value)) {
		throw new Error("origin must be an object");
	}
	const origin = value as Record<string, unknown>;
	if (origin.kind === "server") return { kind: "server" };
	if (origin.kind !== "github-marketplace") throw new Error("origin kind is invalid");
	return {
		kind: "github-marketplace",
		...(origin.sourceId === undefined ? {} : { sourceId: requireString(origin.sourceId, "origin.sourceId") }),
		marketplace: requireString(origin.marketplace, "origin.marketplace"),
		marketplaceVersion: requireString(origin.marketplaceVersion, "origin.marketplaceVersion"),
		repository: requireString(origin.repository, "origin.repository"),
		...(origin.ref === undefined ? {} : { ref: requireString(origin.ref, "origin.ref") }),
	};
}

function parseMcpInstallMetadata(value: unknown): AbilityInstallMetadata | undefined {
	if (value === undefined) return undefined;
	if (value == null || typeof value !== "object" || Array.isArray(value)) {
		throw new Error("recordMcpInstall metadata must be an object");
	}
	const metadata = value as Record<string, unknown>;
	if (
		metadata.configVersion !== undefined &&
		(typeof metadata.configVersion !== "number" ||
			!Number.isInteger(metadata.configVersion) ||
			metadata.configVersion < 1)
	) {
		throw new Error("configVersion must be a positive integer");
	}
	const origin = parseAbilityInstallOrigin(metadata.origin);
	const catalogId = metadata.catalogId === undefined ? undefined : requireString(metadata.catalogId, "catalogId");
	const slug = metadata.slug === undefined ? undefined : requireString(metadata.slug, "slug");
	const runtimeName =
		metadata.runtimeName === undefined ? undefined : requireString(metadata.runtimeName, "runtimeName");
	return {
		...(origin ? { origin } : {}),
		...(typeof metadata.configVersion === "number" ? { configVersion: metadata.configVersion } : {}),
		...(catalogId ? { catalogId } : {}),
		...(slug ? { slug } : {}),
		...(runtimeName ? { runtimeName } : {}),
	};
}

export function registerAbilitiesIpc(): () => void {
	const openMarketplace = getOpenMarketplaceManager(app.getVersion());
	const unsubscribeFromUpdates = openMarketplace.subscribeToUpdates(() => {
		for (const win of BrowserWindow.getAllWindows()) {
			if (!win.isDestroyed()) win.webContents.send("astravia:abilities:open-marketplaces-updated");
		}
	});
	// 一次性下发全量台账；读取时顺带剔除漂移条目（ADR-0049）。
	ipcMain.handle("astravia:abilities:get-ledger", () => readAbilityLedger());
	ipcMain.handle("astravia:abilities:list-local-presentations", () => listLocalAbilityPresentations());
	ipcMain.handle("astravia:abilities:list-open-marketplace", async () => {
		const { source: _source, ...snapshot } = await openMarketplace.listSource(DEFAULT_MARKETPLACE_SOURCE_ID);
		return snapshot;
	});
	ipcMain.handle("astravia:abilities:refresh-open-marketplace", async () => {
		const { source: _source, ...snapshot } = await openMarketplace.refreshSource(DEFAULT_MARKETPLACE_SOURCE_ID);
		return snapshot;
	});
	ipcMain.handle("astravia:abilities:list-open-marketplaces", () => openMarketplace.list());
	ipcMain.handle("astravia:abilities:refresh-open-marketplaces", () => openMarketplace.refresh());
	ipcMain.handle("astravia:abilities:list-marketplace-sources", () => openMarketplace.listSources());
	ipcMain.handle("astravia:abilities:add-marketplace-source", (_event, input: unknown) =>
		openMarketplace.addSource(parseAddSourceInput(input)),
	);
	ipcMain.handle("astravia:abilities:update-marketplace-source", (_event, id: unknown, input: unknown) =>
		openMarketplace.updateSource(requireString(id, "id"), parseUpdateSourceInput(input)),
	);
	ipcMain.handle("astravia:abilities:clear-marketplace-source-credential", (_event, id: unknown) =>
		openMarketplace.clearSourceCredential(requireString(id, "id")),
	);
	ipcMain.handle("astravia:abilities:remove-marketplace-source", (_event, id: unknown) =>
		openMarketplace.removeSource(requireString(id, "id")),
	);
	ipcMain.handle("astravia:abilities:refresh-marketplace-source", (_event, id: unknown) =>
		openMarketplace.refreshSource(requireString(id, "id")),
	);
	ipcMain.handle(
		"astravia:abilities:install-open-ability",
		async (_event, type: unknown, slug: unknown, sourceId: unknown) => {
			if ((type !== "skill" && type !== "plugin") || typeof slug !== "string" || !slug.trim()) {
				throw new Error("installOpenAbility requires a skill/plugin type and non-empty slug");
			}
			const resolvedSourceId = sourceId === undefined ? undefined : requireString(sourceId, "sourceId");
			await openMarketplace.install(type, slug, resolvedSourceId);
		},
	);
	ipcMain.handle("astravia:abilities:prepare-open-mcp-ability", (event, slug: unknown, sourceId: unknown) => {
		const resolvedSourceId = sourceId === undefined ? undefined : requireString(sourceId, "sourceId");
		const progress = (payload: OpenMarketplaceMcpRuntimeProgress): void => {
			if (!event.sender.isDestroyed()) event.sender.send("astravia:abilities:mcp-runtime-progress", payload);
		};
		return openMarketplace.prepareMcp(requireString(slug, "slug"), resolvedSourceId, progress);
	});
	ipcMain.handle("astravia:abilities:get-open-mcp-setup-status", () => openMarketplace.mcpSetupStatus());
	ipcMain.handle("astravia:abilities:remove-open-mcp-runtime", (_event, slug: unknown, sourceId: unknown) => {
		const resolvedSourceId =
			sourceId === undefined ? DEFAULT_MARKETPLACE_SOURCE_ID : requireString(sourceId, "sourceId");
		return openMarketplace.removeMcpRuntime(requireString(slug, "slug"), resolvedSourceId);
	});

	const github = getGitHubInstallService(app.getVersion());
	ipcMain.handle("astravia:abilities:inspect-github", (event, id: unknown, address: unknown) => {
		const inspectionId = requireString(id, "id");
		let reportedAt = 0;
		return github.inspect(inspectionId, requireString(address, "address"), (receivedBytes) => {
			if (Date.now() - reportedAt < 250 || event.sender.isDestroyed()) return;
			reportedAt = Date.now();
			event.sender.send("astravia:abilities:github-inspection-progress", { id: inspectionId, receivedBytes });
		});
	});
	ipcMain.handle("astravia:abilities:dispose-github-inspection", (_event, id: unknown) =>
		github.dispose(requireString(id, "id")),
	);
	ipcMain.handle("astravia:abilities:install-from-github", (_event, id: unknown, key: unknown) =>
		github.install(requireString(id, "id"), requireString(key, "key")),
	);
	ipcMain.handle("astravia:abilities:check-github-updates", (_event, force: unknown) =>
		github.checkUpdates(force === true),
	);
	ipcMain.handle("astravia:abilities:update-from-github", async (_event, type: unknown, name: unknown) => {
		if (type !== "plugin" && type !== "skill") throw new Error("updateFromGitHub requires a plugin or skill");
		await github.installUpdate(type, requireString(name, "name"));
	});

	// 市场 MCP 装完后补记台账：mcp.json 由渲染层整份覆写，主进程无从得知市场版本。
	// 只接受确实已写进 mcp.json 的 server，避免渲染层写出幽灵条目。
	ipcMain.handle(
		"astravia:abilities:record-mcp-install",
		async (_event, runtimeName: unknown, version: unknown, metadata: unknown) => {
			if (typeof runtimeName !== "string" || typeof version !== "string") {
				throw new Error("recordMcpInstall requires runtimeName and version strings");
			}
			if (!runtimeName.trim() || !version.trim()) return;
			const parsedMetadata = parseMcpInstallMetadata(metadata);
			if (parsedMetadata?.runtimeName && parsedMetadata.runtimeName !== runtimeName) {
				throw new Error("metadata.runtimeName must match runtimeName");
			}
			const config = await readMcpConfig();
			if (!config.mcpServers[runtimeName]) return;
			const previous = readAbilityLedger()[`mcp:${runtimeName}`];
			recordAbilityInstall("mcp", runtimeName, version, {
				...parsedMetadata,
				runtimeName,
			});
			if (parsedMetadata?.origin?.kind === "github-marketplace") {
				const origin = parsedMetadata.origin;
				recordAppMonitorEvent(
					{
						type: "resource.lifecycle",
						resourceKind: "mcp",
						resourceId: runtimeName,
						operation: previous ? "updated" : "installed",
						source: "market",
					},
					{
						version,
						installMode: "marketplace",
						artifactKind: "snapshot-source",
						...(origin.sourceId ? { marketplaceSourceId: origin.sourceId } : {}),
						marketplaceName: origin.marketplace,
						marketplaceVersion: origin.marketplaceVersion,
						marketplaceRepository: origin.repository,
						...(origin.ref ? { marketplaceRef: origin.ref } : {}),
					},
				);
			}
		},
	);

	return () => {
		unsubscribeFromUpdates();
		ipcMain.removeHandler("astravia:abilities:get-ledger");
		ipcMain.removeHandler("astravia:abilities:list-local-presentations");
		ipcMain.removeHandler("astravia:abilities:record-mcp-install");
		ipcMain.removeHandler("astravia:abilities:list-open-marketplace");
		ipcMain.removeHandler("astravia:abilities:refresh-open-marketplace");
		ipcMain.removeHandler("astravia:abilities:list-open-marketplaces");
		ipcMain.removeHandler("astravia:abilities:refresh-open-marketplaces");
		ipcMain.removeHandler("astravia:abilities:get-open-mcp-setup-status");
		ipcMain.removeHandler("astravia:abilities:list-marketplace-sources");
		ipcMain.removeHandler("astravia:abilities:add-marketplace-source");
		ipcMain.removeHandler("astravia:abilities:update-marketplace-source");
		ipcMain.removeHandler("astravia:abilities:clear-marketplace-source-credential");
		ipcMain.removeHandler("astravia:abilities:remove-marketplace-source");
		ipcMain.removeHandler("astravia:abilities:refresh-marketplace-source");
		ipcMain.removeHandler("astravia:abilities:install-open-ability");
		ipcMain.removeHandler("astravia:abilities:prepare-open-mcp-ability");
		ipcMain.removeHandler("astravia:abilities:remove-open-mcp-runtime");
		ipcMain.removeHandler("astravia:abilities:inspect-github");
		ipcMain.removeHandler("astravia:abilities:dispose-github-inspection");
		ipcMain.removeHandler("astravia:abilities:install-from-github");
		ipcMain.removeHandler("astravia:abilities:check-github-updates");
		ipcMain.removeHandler("astravia:abilities:update-from-github");
	};
}

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { getAstraviaHomePath } from "@astravia/action-rpc";
import { atomicWriteJSON } from "@astravia/toolkit/atomic-write";

/** A plugin's local service put in front of one user-configured provider. Keyed by provider id. */
export interface ProviderGatewayRecord {
	readonly pluginId: string;
	readonly service: string;
	/** Root-relative path on the service; `{baseUrl}` stands for the model's base URL. */
	readonly path: string;
	readonly contextManagement?: "external";
	/** Off keeps the record so turning the same gateway back on does not ask the user again. */
	readonly enabled: boolean;
}

export type ProviderGatewayRecords = Readonly<Record<string, ProviderGatewayRecord>>;

export interface ProviderGatewayStore {
	read(): ProviderGatewayRecords;
	write(records: ProviderGatewayRecords): void;
}

interface ProviderGatewayFile {
	readonly version: 1;
	readonly gateways: ProviderGatewayRecords;
}

export function getProviderGatewaysPath(): string {
	return join(getAstraviaHomePath(), "provider-gateways.v1.json");
}

export function createFileProviderGatewayStore(path = getProviderGatewaysPath()): ProviderGatewayStore {
	return {
		read: () => readProviderGatewayFile(path),
		write: (records) => atomicWriteJSON(path, { version: 1, gateways: records } satisfies ProviderGatewayFile),
	};
}

function readProviderGatewayFile(path: string): ProviderGatewayRecords {
	if (!existsSync(path)) return {};
	let parsed: unknown;
	try {
		parsed = JSON.parse(readFileSync(path, "utf8"));
	} catch {
		return {};
	}
	const gateways = isObject(parsed) && parsed.version === 1 && isObject(parsed.gateways) ? parsed.gateways : {};
	const records: Record<string, ProviderGatewayRecord> = {};
	for (const [providerId, value] of Object.entries(gateways)) {
		const record = parseRecord(value);
		if (record) records[providerId] = record;
	}
	return records;
}

function parseRecord(value: unknown): ProviderGatewayRecord | undefined {
	if (!isObject(value)) return undefined;
	const { pluginId, service, path, contextManagement, enabled } = value;
	if (typeof pluginId !== "string" || typeof service !== "string" || typeof path !== "string") return undefined;
	if (!path.startsWith("/") || typeof enabled !== "boolean") return undefined;
	return {
		pluginId,
		service,
		path,
		...(contextManagement === "external" ? { contextManagement } : {}),
		enabled,
	};
}

function isObject(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

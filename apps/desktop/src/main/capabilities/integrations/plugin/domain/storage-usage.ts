import {
	DOMAIN_STORAGE_USAGE_CAPABILITIES,
	type StorageUsageCleanResult,
	type StorageUsageScan,
} from "@astravia-org/capability-sdk";
import type { PluginCapabilitySessionAccess } from "../types.js";

export const pluginStorageUsageMethods = {
	scanStorageUsage(this: PluginCapabilitySessionAccess, sessionId: string): Promise<StorageUsageScan> {
		return this.client(sessionId, { official: true }).invoke(DOMAIN_STORAGE_USAGE_CAPABILITIES.SCAN, {});
	},

	getLastStorageScan(this: PluginCapabilitySessionAccess, sessionId: string): Promise<StorageUsageScan | null> {
		return this.client(sessionId, { official: true }).invoke(DOMAIN_STORAGE_USAGE_CAPABILITIES.GET_LAST_SCAN, {});
	},

	cleanStorageUsage(
		this: PluginCapabilitySessionAccess,
		sessionId: string,
		ids: string[],
	): Promise<StorageUsageCleanResult> {
		return this.client(sessionId, { official: true }).invoke(DOMAIN_STORAGE_USAGE_CAPABILITIES.CLEAN, { ids });
	},
};

export type PluginStorageUsageMethods = typeof pluginStorageUsageMethods;

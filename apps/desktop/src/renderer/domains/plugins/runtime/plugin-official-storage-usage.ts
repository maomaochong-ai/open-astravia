import type { PluginOfficialApi } from "@astravia-org/plugin-sdk";

export function createOfficialStorageUsageApi(
	assertOfficial: () => void,
	capabilitySessionId: string,
): PluginOfficialApi["storageUsage"] {
	const storageUsage = window.astravia.plugins.internalCapabilities.storageUsage;
	return {
		scan: async () => {
			assertOfficial();
			return storageUsage.scan(capabilitySessionId);
		},
		getLastScan: async () => {
			assertOfficial();
			return storageUsage.getLastScan(capabilitySessionId);
		},
		clean: async (ids) => {
			assertOfficial();
			return storageUsage.clean(capabilitySessionId, ids);
		},
	};
}

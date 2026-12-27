import type { ConfigRecord, VersionedConfigMigration } from "@astravia/toolkit/versioned-config";

export const migrateDesktopConfigV2ToV3: VersionedConfigMigration = {
	fromVersion: 2,
	toVersion: 3,
	migrate(config: ConfigRecord): ConfigRecord {
		const raw = config.defaultExecutionMode;
		if (raw === "sandbox") return { ...config, executionModeDefaultSource: "user" };
		if (raw === "full-access") return { ...config, executionModeDefaultSource: "legacy-unconfirmed" };
		// v2 把缺失或非法值当作完全访问，所以已有的会话继续按完全访问打开。
		return {
			...config,
			defaultExecutionMode: "sandbox",
			executionModeDefaultSource: "factory",
			fullAccessForSessionsBefore: Date.now(),
		};
	},
};

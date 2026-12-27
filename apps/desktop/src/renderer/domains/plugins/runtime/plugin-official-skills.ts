import type { PluginOfficialApi } from "@astravia-org/plugin-sdk";

export function createOfficialSkillsApi(
	assertOfficial: () => void,
	capabilitySessionId: string,
): PluginOfficialApi["skills"] {
	const skills = window.astravia.plugins.internalCapabilities.skills;
	return {
		list: async (cwd) => {
			assertOfficial();
			return skills.list(capabilitySessionId, cwd);
		},
		getManifest: async () => {
			assertOfficial();
			return skills.listInstalled(capabilitySessionId);
		},
		setEnabled: async (name, enabled) => {
			assertOfficial();
			return skills.setEnabled(capabilitySessionId, name, enabled);
		},
		uninstall: async (name, type) => {
			assertOfficial();
			await skills.uninstall(capabilitySessionId, name, type);
		},
		readSwarm: async (name) => {
			assertOfficial();
			return skills.readSwarm(capabilitySessionId, name);
		},
		createSwarm: async (input) => {
			assertOfficial();
			return skills.createSwarm(capabilitySessionId, input);
		},
		updateSwarm: async (input) => {
			assertOfficial();
			return skills.updateSwarm(capabilitySessionId, input);
		},
		deleteSwarm: async (name) => {
			assertOfficial();
			return skills.deleteSwarm(capabilitySessionId, name);
		},
		installFromMarket: async (type, slug) => {
			assertOfficial();
			// 市场下载走主进程鉴权/匿名通道，不经 capability session。
			return window.astravia.skills.installFromMarketSlug(type, slug);
		},
	};
}

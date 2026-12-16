import type { PluginOfficialApi } from "@astravia-org/plugin-sdk";

export function createOfficialAgentApi(
	assertOfficial: () => void,
	capabilitySessionId: string,
): PluginOfficialApi["agent"] {
	const agentSettings = window.astravia.plugins.internalCapabilities.agentSettings;
	return {
		getExperimental: async () => {
			assertOfficial();
			return agentSettings.getExperimental(capabilitySessionId);
		},
		setExperimental: async (input) => {
			assertOfficial();
			return agentSettings.setExperimental(capabilitySessionId, input);
		},
		getImageGeneration: async () => {
			assertOfficial();
			return agentSettings.getImageGeneration(capabilitySessionId);
		},
		setImageGeneration: async (input) => {
			assertOfficial();
			return agentSettings.setImageGeneration(capabilitySessionId, input);
		},
		getVideoGeneration: async () => {
			assertOfficial();
			return agentSettings.getVideoGeneration(capabilitySessionId);
		},
		setVideoGeneration: async (input) => {
			assertOfficial();
			return agentSettings.setVideoGeneration(capabilitySessionId, input);
		},
	};
}

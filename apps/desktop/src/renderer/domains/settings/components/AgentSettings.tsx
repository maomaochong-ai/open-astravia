import { AgentSettingsView } from "./AgentSettingsView";
import { useImageGenerationSettingsModel } from "./useImageGenerationSettingsModel";
import { useAgentSettingsModel } from "./useAgentSettingsModel";
import { useRuntimeConfigurationModel } from "./useRuntimeConfigurationModel";
import { useSessionAssistanceSettingsModel } from "./useSessionAssistanceSettingsModel";

export function AgentSettings(): JSX.Element {
	return (
		<AgentSettingsView
			model={useAgentSettingsModel()}
			imageGeneration={useImageGenerationSettingsModel()}
			runtimeConfiguration={useRuntimeConfigurationModel()}
			sessionAssistance={useSessionAssistanceSettingsModel()}
		/>
	);
}

export type {
	CodingAgentModelCatalogView,
	CodingAgentModelRuntime,
	CodingAgentProviderConfig,
	CodingAgentProviderModel,
	LocalModelConfigIssue,
	ModelCredential,
	ModelCredentialStore,
} from "./model-contracts.js";
export {
	type CreateCodingAgentModelRuntimeOptions,
	createCodingAgentModelRuntime,
} from "./model-runtime.js";
export { type ParsedModelResult, parseModelPattern } from "./selection/model-pattern.js";
export { resolveModelScope, type ScopedModel } from "./selection/model-scope.js";
export {
	findInitialModel,
	type InitialModelResult,
	type ResolveCliModelResult,
	resolveCliModel,
	restoreModelFromSession,
} from "./selection/model-selection.js";
export {
	DEFAULT_MODEL_PER_PROVIDER,
	DEFAULT_THINKING_LEVEL,
	isValidThinkingLevel,
	VALID_THINKING_LEVELS,
} from "./selection/model-selection-defaults.js";

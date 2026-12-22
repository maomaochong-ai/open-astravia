import { RUNTIME_UNLIMITED_RETRIES } from "@astravia/runtime-core";
import type {
	RuntimeConfigurationDefinition,
	RuntimeConfigurationJsonObject,
} from "@astravia/runtime-core/configuration";

export const CODING_AGENT_RETRY_CONFIGURATION_ID = "coding.retry";
export const DEFAULT_CODING_AGENT_MAX_RETRIES = 3;

export interface CodingAgentRetryConfiguration extends RuntimeConfigurationJsonObject {
	/** `RUNTIME_UNLIMITED_RETRIES` keeps retrying until recovery or cancellation. */
	readonly maxRetries: number;
}

export const CODING_AGENT_RETRY_CONFIGURATION = Object.freeze({
	id: CODING_AGENT_RETRY_CONFIGURATION_ID,
	schemaVersion: 1,
	descriptor: {
		title: "Automatic retry",
		description: "Retry failed model requests automatically when the provider is rate limited or unavailable.",
		schema: {
			type: "object",
			additionalProperties: false,
			required: ["maxRetries"],
			properties: {
				maxRetries: { type: "integer", minimum: RUNTIME_UNLIMITED_RETRIES },
			},
		},
		presentation: {
			group: "runtime",
			order: ["maxRetries"],
		},
	},
	codec: { decode: decodeCodingAgentRetryConfiguration },
	defaultValue: { maxRetries: DEFAULT_CODING_AGENT_MAX_RETRIES },
	apply: "next-turn",
} satisfies RuntimeConfigurationDefinition<CodingAgentRetryConfiguration>);

function decodeCodingAgentRetryConfiguration(value: unknown): CodingAgentRetryConfiguration {
	if (!isRecord(value)) throw new TypeError("Invalid automatic retry configuration");
	const maxRetries = value.maxRetries;
	if (
		typeof maxRetries !== "number" ||
		!Number.isSafeInteger(maxRetries) ||
		(maxRetries < 0 && maxRetries !== RUNTIME_UNLIMITED_RETRIES)
	) {
		throw new RangeError("Invalid automatic retry configuration field: maxRetries");
	}
	return { maxRetries };
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

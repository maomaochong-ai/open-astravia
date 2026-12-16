import type {
	RuntimeConfigurationDefinition,
	RuntimeConfigurationJsonObject,
} from "@astravia/runtime-core/configuration";
import { CODEMODE_LEVELS, type CodemodeLevel } from "../../features/codemode/contracts.js";

export { CODEMODE_LEVELS, type CodemodeLevel };

export const CODING_AGENT_EXPERIMENTAL_CONFIGURATION_ID = "coding.experimental";

export interface CodingAgentExperimentalConfiguration extends RuntimeConfigurationJsonObject {
	readonly codemode: CodemodeLevel;
}

export const CODING_AGENT_EXPERIMENTAL_CONFIGURATION = Object.freeze({
	id: CODING_AGENT_EXPERIMENTAL_CONFIGURATION_ID,
	schemaVersion: 1,
	descriptor: {
		title: "Experimental features",
		description: "Features that are still being tuned and may change or be removed.",
		schema: {
			type: "object",
			additionalProperties: false,
			required: ["codemode"],
			properties: {
				codemode: { type: "enum", enum: [...CODEMODE_LEVELS] },
			},
		},
		presentation: {
			group: "experimental",
			order: ["codemode"],
		},
	},
	codec: { decode: decodeCodingAgentExperimentalConfiguration },
	defaultValue: { codemode: "off" },
	apply: "next-turn",
} satisfies RuntimeConfigurationDefinition<CodingAgentExperimentalConfiguration>);

function decodeCodingAgentExperimentalConfiguration(value: unknown): CodingAgentExperimentalConfiguration {
	if (typeof value !== "object" || value === null || Array.isArray(value)) {
		throw new TypeError("Invalid experimental features configuration");
	}
	return { codemode: decodeCodemodeLevel((value as Record<string, unknown>).codemode) };
}

/** Settings saved before the levels existed hold a boolean: on became `auto`, the neutral description. */
function decodeCodemodeLevel(value: unknown): CodemodeLevel {
	if (value === true) return "auto";
	if (value === false) return "off";
	if (typeof value === "string" && (CODEMODE_LEVELS as readonly string[]).includes(value)) {
		return value as CodemodeLevel;
	}
	throw new TypeError("Invalid experimental features configuration field: codemode");
}

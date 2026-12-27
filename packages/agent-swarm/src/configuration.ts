import type {
	RuntimeConfigurationDefinition,
	RuntimeConfigurationJsonObject,
} from "@astravia/runtime-core/configuration";

export const AGENT_SWARM_CONFIGURATION_ID = "astravia.swarm";

/** 蜂巢配置的边界与默认值：主进程 schema、设置页与校验共用一份事实源。 */
export const SWARM_LIMITS = Object.freeze({
	maxActiveWorkers: Object.freeze({ min: 1, max: 8, defaultValue: 5 }),
	maxWorkersPerSwarm: Object.freeze({ min: 1, max: 1_000_000, defaultValue: 16 }),
	workerDefaultModelMaxLength: 256,
	dangerousCommandFlagsMaxLength: 4_096,
	sandboxReadOnlyPathsMaxLength: 4_096,
	dangerousCommandFlags: Object.freeze(["--dangerously-skip-permissions", "--yolo"]),
});

/** 运行时配置里的逗号/换行分隔列表 → 去空白后的数组。 */
export function parseSwarmListSetting(value: string): string[] {
	return value
		.split(/[,\n]/)
		.map((item) => item.trim())
		.filter((item) => item.length > 0);
}

export interface AgentSwarmConfiguration extends RuntimeConfigurationJsonObject {
	/** 是否启用蜂巢模式；关闭后不再创建或开巢新的蜂群。 */
	readonly enabled: boolean;
	/** 同一时刻在跑模型的工蜂上限（待命与排队不计）。 */
	readonly maxActiveWorkers: number;
	/** 单个蜂巢累计派出的工蜂上限。 */
	readonly maxWorkersPerSwarm: number;
	/** 工蜂默认模型（`provider/id`）；空字符串表示跟随蜂后会话模型。 */
	readonly workerDefaultModel: string;
	/** 完全访问模式下拒绝的危险参数，逗号分隔。 */
	readonly dangerousCommandFlags: string;
	/** 沙箱模式下额外允许读取的路径，逗号分隔。 */
	readonly sandboxReadOnlyPaths: string;
}

export const AGENT_SWARM_CONFIGURATION = Object.freeze({
	id: AGENT_SWARM_CONFIGURATION_ID,
	schemaVersion: 1,
	descriptor: {
		title: "Swarm mode",
		description:
			"Controls the concurrent worker count, the total worker limit per swarm, the default worker model and command safety settings.",
		schema: {
			type: "object",
			additionalProperties: false,
			required: [
				"enabled",
				"maxActiveWorkers",
				"maxWorkersPerSwarm",
				"workerDefaultModel",
				"dangerousCommandFlags",
				"sandboxReadOnlyPaths",
			],
			properties: {
				enabled: { type: "boolean" },
				maxActiveWorkers: {
					type: "integer",
					minimum: SWARM_LIMITS.maxActiveWorkers.min,
					maximum: SWARM_LIMITS.maxActiveWorkers.max,
				},
				maxWorkersPerSwarm: {
					type: "integer",
					minimum: SWARM_LIMITS.maxWorkersPerSwarm.min,
					maximum: SWARM_LIMITS.maxWorkersPerSwarm.max,
				},
				workerDefaultModel: { type: "string", maxLength: SWARM_LIMITS.workerDefaultModelMaxLength },
				dangerousCommandFlags: { type: "string", maxLength: SWARM_LIMITS.dangerousCommandFlagsMaxLength },
				sandboxReadOnlyPaths: { type: "string", maxLength: SWARM_LIMITS.sandboxReadOnlyPathsMaxLength },
			},
		},
		presentation: {
			group: "swarm",
			order: [
				"enabled",
				"maxActiveWorkers",
				"maxWorkersPerSwarm",
				"workerDefaultModel",
				"dangerousCommandFlags",
				"sandboxReadOnlyPaths",
			],
		},
	},
	codec: { decode: decodeAgentSwarmConfiguration },
	defaultValue: {
		enabled: true,
		maxActiveWorkers: SWARM_LIMITS.maxActiveWorkers.defaultValue,
		maxWorkersPerSwarm: SWARM_LIMITS.maxWorkersPerSwarm.defaultValue,
		workerDefaultModel: "",
		dangerousCommandFlags: SWARM_LIMITS.dangerousCommandFlags.join(","),
		sandboxReadOnlyPaths: "",
	},
	apply: "next-turn",
} satisfies RuntimeConfigurationDefinition<AgentSwarmConfiguration>);

function decodeAgentSwarmConfiguration(value: unknown): AgentSwarmConfiguration {
	if (!isRecord(value)) throw new TypeError("Invalid swarm configuration");
	if (typeof value.enabled !== "boolean") {
		throw new TypeError("Invalid swarm configuration field: enabled");
	}
	const enabled = value.enabled;
	const maxActiveWorkers = integerInRange(
		value.maxActiveWorkers,
		"maxActiveWorkers",
		SWARM_LIMITS.maxActiveWorkers.min,
		SWARM_LIMITS.maxActiveWorkers.max,
	);
	const maxWorkersPerSwarm = integerInRange(
		value.maxWorkersPerSwarm,
		"maxWorkersPerSwarm",
		SWARM_LIMITS.maxWorkersPerSwarm.min,
		SWARM_LIMITS.maxWorkersPerSwarm.max,
	);
	const workerDefaultModel = boundedString(
		value.workerDefaultModel,
		"workerDefaultModel",
		SWARM_LIMITS.workerDefaultModelMaxLength,
	).trim();
	const dangerousCommandFlags = boundedString(
		value.dangerousCommandFlags,
		"dangerousCommandFlags",
		SWARM_LIMITS.dangerousCommandFlagsMaxLength,
	);
	const sandboxReadOnlyPaths = boundedString(
		value.sandboxReadOnlyPaths,
		"sandboxReadOnlyPaths",
		SWARM_LIMITS.sandboxReadOnlyPathsMaxLength,
	);
	return {
		enabled,
		maxActiveWorkers,
		maxWorkersPerSwarm,
		workerDefaultModel,
		dangerousCommandFlags,
		sandboxReadOnlyPaths,
	};
}

function integerInRange(value: unknown, field: string, min: number, max: number): number {
	if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) {
		throw new TypeError(`Invalid swarm configuration field: ${field}`);
	}
	return value;
}

function boundedString(value: unknown, field: string, maxLength: number): string {
	if (typeof value !== "string" || value.length > maxLength) {
		throw new TypeError(`Invalid swarm configuration field: ${field}`);
	}
	return value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

import { type Static, Type } from "@sinclair/typebox";
import { createCapabilityCatalog } from "../catalog.js";
import { CAPABILITY_LAYERS, defineCapability } from "../contracts.js";
import { defineCapabilityInputSchema, defineCapabilityOutputSchema } from "../schema.js";

/** 宿主数据目录的占用与清理；插件自己的键值存储见 foundation/storage。 */

const disposalType = Type.Union([Type.Literal("delete"), Type.Literal("trash")]);

const candidateType = Type.Object({
	id: Type.String(),
	kind: Type.String(),
	group: Type.String(),
	path: Type.String(),
	owner: Type.Optional(Type.String()),
	bytes: Type.Number(),
	lastActiveAt: Type.Union([Type.Number(), Type.Null()]),
	tier: Type.Union([Type.Literal("manual"), Type.Literal("review")]),
	disposal: disposalType,
	restoreCommand: Type.Union([Type.String(), Type.Null()]),
	evidence: Type.Array(Type.String()),
	blocked: Type.Optional(Type.String()),
});

const scanType = Type.Object({
	scannedAt: Type.Number(),
	home: Type.String(),
	totalBytes: Type.Number(),
	groups: Type.Array(Type.Object({ id: Type.String(), bytes: Type.Number() })),
	candidates: Type.Array(candidateType),
	largest: Type.Array(
		Type.Object({
			path: Type.String(),
			group: Type.String(),
			bytes: Type.Number(),
			lastActiveAt: Type.Union([Type.Number(), Type.Null()]),
			sessionPath: Type.Optional(Type.String()),
		}),
	),
});

const cleanInputType = Type.Object({
	ids: Type.Array(Type.String({ pattern: "\\S" }), { minItems: 1, maxItems: 100 }),
});

const cleanResultType = Type.Object({
	freedBytes: Type.Number(),
	trashedBytes: Type.Number(),
	items: Type.Array(
		Type.Object({
			id: Type.String(),
			path: Type.String(),
			bytes: Type.Number(),
			disposal: disposalType,
			ok: Type.Boolean(),
			reason: Type.Optional(Type.String()),
		}),
	),
});

export type StorageUsageScan = Static<typeof scanType>;
export type StorageUsageCleanInput = Readonly<Static<typeof cleanInputType>>;
export type StorageUsageCleanResult = Static<typeof cleanResultType>;

const emptyInputSchema = defineCapabilityInputSchema(Type.Object({}, { additionalProperties: false }));

export const DOMAIN_STORAGE_USAGE_CAPABILITIES = {
	SCAN: defineCapability<Record<string, never>, StorageUsageScan>({
		id: "cap.domain.astravia.storage-usage.scan",
		kind: "query",
		layer: CAPABILITY_LAYERS.DOMAIN,
		version: 1,
		input: emptyInputSchema,
		output: defineCapabilityOutputSchema(scanType, { clean: true }),
	}),
	GET_LAST_SCAN: defineCapability<Record<string, never>, StorageUsageScan | null>({
		id: "cap.domain.astravia.storage-usage.last-scan.get",
		kind: "query",
		layer: CAPABILITY_LAYERS.DOMAIN,
		version: 1,
		input: emptyInputSchema,
		output: defineCapabilityOutputSchema(Type.Union([scanType, Type.Null()]), { clean: true }),
	}),
	/** 只接受最近一次扫描给出的条目 id，不接受路径。 */
	CLEAN: defineCapability<StorageUsageCleanInput, StorageUsageCleanResult>({
		id: "cap.domain.astravia.storage-usage.clean",
		kind: "command",
		layer: CAPABILITY_LAYERS.DOMAIN,
		version: 1,
		input: defineCapabilityInputSchema(cleanInputType, { clean: true }),
		output: defineCapabilityOutputSchema(cleanResultType, { clean: true }),
	}),
} as const;

export const DOMAIN_STORAGE_USAGE_CAPABILITY_CATALOG = createCapabilityCatalog(
	Object.values(DOMAIN_STORAGE_USAGE_CAPABILITIES),
);

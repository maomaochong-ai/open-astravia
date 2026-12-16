import type { PluginAppActionExample, PluginContext, PluginJsonSchema } from "@astravia-org/plugin-sdk";
import { throwEntityNotFound, throwInvalidInput } from "../action-errors";
import { createAstraviaActionRegistrar } from "../action-usage";

type StorageQueryInput = { operation: "help" } | { operation: "scan" };
type StorageManageInput = { operation: "clean"; items: { id: string; reason: string }[] };

/** 候选可能有几百条；只给最大的一批，其余报数量与体积。 */
const MAX_CANDIDATES = 100;

const querySchema: PluginJsonSchema = {
	type: "object",
	oneOf: [
		{ properties: { operation: { const: "help" } }, required: ["operation"], additionalProperties: false },
		{ properties: { operation: { const: "scan" } }, required: ["operation"], additionalProperties: false },
	],
};
const manageSchema: PluginJsonSchema = {
	type: "object",
	properties: {
		operation: { const: "clean" },
		items: {
			type: "array",
			minItems: 1,
			maxItems: MAX_CANDIDATES,
			items: {
				type: "object",
				properties: {
					id: { type: "string", minLength: 1 },
					reason: { type: "string", minLength: 1, maxLength: 200 },
				},
				required: ["id", "reason"],
				additionalProperties: false,
			},
		},
	},
	required: ["operation", "items"],
	additionalProperties: false,
};

const queryExamples: PluginAppActionExample<StorageQueryInput>[] = [
	{ description: "Scan the disk usage of the Astravia data directory", input: { operation: "scan" } },
];
const manageExamples: PluginAppActionExample<StorageManageInput>[] = [
	{
		description: "Submit a cleanup list for the user to select and confirm in the app",
		input: { operation: "clean", items: [{ id: "...", reason: "Unused for 40 days; has a lockfile, so it can be reinstalled" }] },
	},
];

export function registerStorageActions(ctx: PluginContext): void {
	const register = createAstraviaActionRegistrar(ctx, "storage");
	register<StorageQueryInput>({
		id: "storage.query",
		publicId: "storage.query",
		title: "%action.storage.query.title%",
		summary: "%action.storage.query.summary%",
		description:
			'Object argument; operation is "help" or "scan". A scan usually takes a few seconds. Entries in candidates with a blocked value cannot be cleaned up right now; entries whose disposal is trash are only moved to the Trash.',
		keywords: ["存储", "磁盘", "空间", "占用", "清理", "缓存", "storage", "disk", "cleanup", "cache"],
		effect: "read",
		timeoutMs: 120_000,
		inputSchema: querySchema,
		examples: queryExamples,
		handler: async ({ input }) => {
			if (input.operation === "help") {
				return {
					guidance: "Run scan first, then submit the ids and reasons of the entries to clean up to storage.manage clean in one call; the user confirms each item in the app.",
					actions: [
						{ id: "storage.query", inputSchema: querySchema, examples: queryExamples },
						{ id: "storage.manage", inputSchema: manageSchema, examples: manageExamples },
					],
				};
			}
			const scan = await ctx.official.storageUsage.scan();
			const sorted = [...scan.candidates].sort((a, b) => b.bytes - a.bytes);
			const omitted = sorted.slice(MAX_CANDIDATES);
			return {
				...scan,
				candidates: sorted.slice(0, MAX_CANDIDATES),
				omittedCandidates: {
					count: omitted.length,
					bytes: omitted.reduce((sum, item) => sum + item.bytes, 0),
				},
			};
		},
	});
	register<StorageManageInput>({
		id: "storage.manage",
		publicId: "storage.manage",
		title: "%action.storage.manage.title%",
		summary: "%action.storage.manage.summary%",
		description:
			'Object argument; operation is "clean". items[].id must come from a storage.query scan within the last hour; reason is written for the user to read. The user may select only some items; the returned items are authoritative.',
		keywords: ["清理", "释放空间", "删除缓存", "cleanup", "free space"],
		effect: "write",
		timeoutMs: 120_000,
		// 宿主只给已知的呈现 id 提供界面；未注册的 id 会让整次注册回滚。
		// 这里用通用确认框，逐项勾选在返回结果里交代。
		approval: {
			defaultPresentation: "storage.clean",
			presentations: [{ id: "storage.clean", title: "Confirm cleanup", description: "Show each item and let the user select what to clean up." }],
			presentationByOperation: { clean: "storage.clean" },

		},
		inputSchema: manageSchema,
		examples: manageExamples,
		assertReady: async ({ input }) => {
			const scan = await ctx.official.storageUsage.getLastScan();
			if (!scan) {
				throwInvalidInput('No recent scan. Call storage.query with {"operation":"scan"} first.', {
					queryAction: "storage.query",
				});
			}
			const known = new Map(scan.candidates.map((item) => [item.id, item]));
			for (const { id } of input.items) {
				const candidate = known.get(id);
				if (!candidate) {
					throwEntityNotFound({
						operation: input.operation,
						entity: "storage candidate",
						idField: "items[].id",
						id,
						queryAction: "storage.query",
						queryExample: { operation: "scan" },
						resultIdPath: "candidates[].id",
						availableIds: [...known.keys()].slice(0, MAX_CANDIDATES),
						extra: "Paths are not accepted.",
					});
				}
				if (candidate.blocked) {
					throwInvalidInput(`${id} cannot be cleaned now: ${candidate.blocked}. Leave it out.`, {
						id,
						blocked: candidate.blocked,
					});
				}
			}
		},
		handler: async ({ input }) => {
			const result = await ctx.official.storageUsage.clean(input.items.map((item) => item.id));
			return { operation: input.operation, ...result };
		},
	});
}

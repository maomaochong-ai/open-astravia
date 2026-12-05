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
	{ description: "扫描 Astravia 数据目录的占用", input: { operation: "scan" } },
];
const manageExamples: PluginAppActionExample<StorageManageInput>[] = [
	{
		description: "提交一份清理清单，由用户在应用里勾选确认",
		input: { operation: "clean", items: [{ id: "...", reason: "40 天没用过，有锁文件可以重新安装" }] },
	},
];

export function registerStorageActions(ctx: PluginContext): void {
	const register = createAstraviaActionRegistrar(ctx, "storage");
	register<StorageQueryInput>({
		id: "storage.query",
		publicId: "storage.query",
		title: "查询 Astravia 存储占用",
		summary: "扫描 Astravia 数据目录的占用构成与可以清理的条目，只读。",
		description:
			'对象参数；operation 为 "help" 或 "scan"。扫描通常几秒。candidates 中 blocked 有值的条目现在不能清理；disposal 为 trash 的条目只会移到废纸篓。',
		keywords: ["存储", "磁盘", "空间", "占用", "清理", "缓存", "storage", "disk", "cleanup", "cache"],
		effect: "read",
		timeoutMs: 120_000,
		inputSchema: querySchema,
		examples: queryExamples,
		handler: async ({ input }) => {
			if (input.operation === "help") {
				return {
					guidance: "先 scan，再把要清理的条目 id 和理由一次提交给 storage.manage clean；用户会在应用里逐项确认。",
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
		title: "清理 Astravia 存储",
		summary: "清理扫描列出的条目，由用户在应用里勾选确认后执行。",
		description:
			'对象参数；operation 为 "clean"。items[].id 必须来自一小时内的 storage.query scan；reason 写给用户看。用户可能只勾选一部分，以返回的 items 为准。',
		keywords: ["清理", "释放空间", "删除缓存", "cleanup", "free space"],
		effect: "write",
		timeoutMs: 120_000,
		// 宿主只给已知的呈现 id 提供界面；未注册的 id 会让整次注册回滚。
		// 这里用通用确认框，逐项勾选在返回结果里交代。
		approval: {
			defaultPresentation: "generic",
			presentations: [
				{ id: "generic", title: "清理 Astravia 存储", description: "确认后按勾选的条目清理，可还原的会给出还原命令。" },
			],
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

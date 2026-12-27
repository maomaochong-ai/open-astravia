import type {
	PluginContext,
	PluginDynamicSystemPromptOperation,
	PluginMediaGenerationMode,
	PluginMediaProviderDescriptor,
	PluginOfficialImageGenerationSettings,
} from "@astravia-org/plugin-sdk";

/** 注入给模型的系统提示块 id；与其它插件不冲突（插件 block id 由宿主按插件隔离前缀使用）。 */
export const MODEL_CHOICE_BLOCK_ID = "plugin.image-gen.model-choice";
/** 每次最多列出的候选数：自定义服务可能一次拉回很多模型，不能把系统提示撑爆。 */
export const MAX_LISTED_MODEL_CHOICES = 60;

/** 选择器 id 内部分隔服务与模型：`providerId::modelId`（两段各自 URI 编码）。 */
const SELECTION_SEPARATOR = "::";

/** 生图的两个模式；模型选择只覆盖图片生成/编辑。 */
export type ImageMode = "text-to-image" | "image-to-image";

/** 文生图 / 图生图在系统提示里的说法，以及各自使用的工具名。 */
const MODE_COPY: Record<ImageMode, { label: string; toolName: string }> = {
	"text-to-image": { label: "text-to-image", toolName: "generate_image" },
	"image-to-image": { label: "image-to-image", toolName: "edit_image" },
};

export interface ImageModelChoice {
	/** 传给工具 `model` 参数的稳定选择 id。 */
	readonly selectionId: string;
	readonly providerId: string;
	readonly providerLabel: string;
	readonly modelId?: string;
	readonly modelLabel?: string;
	readonly modes: readonly PluginMediaGenerationMode[];
}

export interface ResolvedImageModelSelection {
	readonly providerId: string;
	/**
	 * 选中的模型 id；只有「服务提供模型目录」的条目才有值。旧式无模型目录的服务返回 undefined，
	 * 由调用方沿用服务默认模型。
	 */
	readonly modelId?: string;
}

export function supportsImageMode(
	provider: PluginMediaProviderDescriptor,
	mode: PluginMediaGenerationMode,
): boolean {
	return provider.capabilities.some(
		(capability) =>
			capability.operation === "generate" && capability.kind === "image" && capability.modes.includes(mode),
	);
}

/** 该服务在当前模式下声明的模型目录（只留下支持当前模式的模型）。 */
export function modelsForMode(
	provider: PluginMediaProviderDescriptor,
	mode: PluginMediaGenerationMode,
): readonly { id: string; displayName?: string; sourceDisplayName?: string; modes: readonly PluginMediaGenerationMode[] }[] {
	return provider.capabilities.flatMap((capability) =>
		capability.operation === "generate" && capability.kind === "image"
			? (capability.models ?? []).filter((model) => model.modes.includes(mode))
			: [],
	);
}

/** 服务在当前模式下的图片生成能力所支持的全部模式，用于展示该服务没给模型目录时覆盖的形态。 */
function providerModesForImage(provider: PluginMediaProviderDescriptor): PluginMediaGenerationMode[] {
	const modes = new Set<PluginMediaGenerationMode>();
	for (const capability of provider.capabilities) {
		if (capability.operation !== "generate" || capability.kind !== "image") continue;
		for (const mode of capability.modes) modes.add(mode);
	}
	return [...modes];
}

export function encodeImageModelSelection(providerId: string, modelId?: string): string {
	const provider = encodeURIComponent(providerId);
	return modelId === undefined ? provider : `${provider}${SELECTION_SEPARATOR}${encodeURIComponent(modelId)}`;
}

export function parseImageModelSelection(value: string): { providerId: string; modelId?: string } | undefined {
	const separator = value.indexOf(SELECTION_SEPARATOR);
	const rawProvider = separator < 0 ? value : value.slice(0, separator);
	const rawModel = separator < 0 ? undefined : value.slice(separator + SELECTION_SEPARATOR.length);
	try {
		const providerId = decodeURIComponent(rawProvider);
		if (providerId.length === 0) return undefined;
		if (rawModel === undefined) return { providerId };
		const modelId = decodeURIComponent(rawModel);
		if (modelId.length === 0) return undefined;
		return { providerId, modelId };
	} catch {
		// 非法百分号编码：来自模型幻觉的 id，按未命中处理而不是抛错阻断出图。
		return undefined;
	}
}

export function isModelChoiceEnabled(
	settings: PluginOfficialImageGenerationSettings,
	mode: ImageMode,
): boolean {
	return mode === "text-to-image"
		? settings.textToImageModelChoice === true
		: settings.imageToImageModelChoice === true;
}

/**
 * 列出当前模式下可供模型选择的生图模型。
 *
 * 服务没有模型目录（旧式 Provider 或只有服务级能力）时只列服务本身；有模型目录时按模型逐个列，
 * 与设置页下拉的选项保持同一粒度。
 */
export function listImageModelChoices(
	providers: readonly PluginMediaProviderDescriptor[],
	mode: ImageMode,
): ImageModelChoice[] {
	const choices: ImageModelChoice[] = [];
	for (const provider of providers) {
		if (!supportsImageMode(provider, mode)) continue;
		const providerId = provider.id;
		const providerLabel = provider.displayName ?? providerId;
		const models = modelsForMode(provider, mode);
		if (models.length === 0) {
			choices.push({
				selectionId: encodeImageModelSelection(providerId),
				providerId,
				providerLabel,
				modes: providerModesForImage(provider),
			});
			continue;
		}
		for (const model of models) {
			choices.push({
				selectionId: encodeImageModelSelection(providerId, model.id),
				providerId,
				providerLabel,
				modelId: model.id,
				modelLabel: model.displayName ?? model.id,
				modes: model.modes,
			});
		}
	}
	return choices;
}

/**
 * 校验模型选出的选择 id 并解析成真实路由。只接受 {@link listImageModelChoices} 会列出的条目：
 * 未知服务、不支持当前模式的模型、或对带模型目录的服务只给服务 id，一律返回 undefined 由调用方回退。
 */
export function resolveImageModelChoice(
	providers: readonly PluginMediaProviderDescriptor[],
	mode: ImageMode,
	selection: string,
): ResolvedImageModelSelection | undefined {
	const parsed = parseImageModelSelection(selection);
	if (!parsed) return undefined;
	const provider = providers.find((candidate) => candidate.id === parsed.providerId);
	if (!provider || !supportsImageMode(provider, mode)) return undefined;
	const models = modelsForMode(provider, mode);
	if (parsed.modelId === undefined) {
		// 只有没有模型目录的服务才允许整服务级的条目。
		if (models.length > 0) return undefined;
		return { providerId: provider.id };
	}
	if (!models.some((model) => model.id === parsed.modelId)) return undefined;
	return { providerId: provider.id, modelId: parsed.modelId };
}

export interface ModelChoicePromptSection {
	readonly mode: ImageMode;
	readonly choices: readonly ImageModelChoice[];
}

function formatChoiceModes(modes: readonly PluginMediaGenerationMode[]): string {
	return modes.length > 0 ? ` [${modes.join(", ")}]` : "";
}

function renderSection(section: ModelChoicePromptSection): string {
	const copy = MODE_COPY[section.mode];
	const listed = section.choices.slice(0, MAX_LISTED_MODEL_CHOICES);
	const rows = listed.map((choice) => {
		const target = choice.modelLabel
			? `${choice.providerLabel} / ${choice.modelLabel}`
			: choice.providerLabel;
		return `- \`${choice.selectionId}\`: ${target}${formatChoiceModes(choice.modes)}`;
	});
	if (section.choices.length > listed.length) {
		rows.push(`- ...and ${section.choices.length - listed.length} more (not shown).`);
	}
	return [
		`### ${copy.label}`,
		`The image model setting for ${copy.label} is "model selection": you pick which available image model to use.`,
		"Available selections:",
		...rows,
		`When calling ${copy.toolName}, set \`model\` to one of the selection ids above. Choose the best fit for this request each time: keep the model used for an earlier image in this conversation, or switch to another when the request calls for it better. The choice applies to that call only; omission or an unknown id falls back to the default automatic selection.`,
	].join("\n");
}

export function buildModelChoicePrompt(sections: readonly ModelChoicePromptSection[]): string {
	return [
		"# Image model selection",
		...sections.filter((section) => section.choices.length > 0).map(renderSection),
	].join("\n\n");
}

/**
 * 每个 Agent Turn 开始时按当前设置注入可用生图模型清单。
 *
 * 只在对应模式开启「模型选择」时才注入，自动/指定模式不增加任何上下文；每次现读 Provider 列表，
 * 新增或删除自定义服务后下一轮清单就是最新的。工具 handler 仍会在调用时复核设置，所以即使设置
 * 在 Turn 中途改变，也不会把已关闭的模型选择当成有效。
 */
export function registerModelChoicePrompt(ctx: PluginContext): void {
	ctx.agent.registerSystemPromptProvider({
		id: "image-model-choice",
		handler: async (): Promise<PluginDynamicSystemPromptOperation[]> => {
			const settings = await ctx.official.agent.getImageGeneration();
			const modes: ImageMode[] = (["text-to-image", "image-to-image"] as const).filter((mode) =>
				isModelChoiceEnabled(settings, mode),
			);
			if (modes.length === 0) return [];
			const providers = await ctx.media.listProviders();
			const sections = modes.map((mode) => ({
				mode,
				choices: listImageModelChoices(providers, mode),
			}));
			if (sections.every((section) => section.choices.length === 0)) return [];
			return [
				{
					type: "addBlock",
					block: { id: MODEL_CHOICE_BLOCK_ID, content: buildModelChoicePrompt(sections) },
				},
			];
		},
	});
}

import { type Static, Type } from "@sinclair/typebox";
import { createCapabilityCatalog } from "../catalog.js";
import { CAPABILITY_LAYERS, defineCapability } from "../contracts.js";
import { defineCapabilityInputSchema, defineCapabilityOutputSchema } from "../schema.js";

const agentSettingsEmptyInputType = Type.Object({}, { additionalProperties: false });

const agentExperimentalSettingsType = Type.Object(
	{
		astraviaCli: Type.Boolean(),
		promptPrediction: Type.Boolean(),
		agentSkills: Type.Boolean(),
	},
	{ additionalProperties: false },
);

const agentExperimentalSettingsUpdateType = Type.Object(
	{
		astraviaCli: Type.Optional(Type.Boolean()),
		promptPrediction: Type.Optional(Type.Boolean()),
		agentSkills: Type.Optional(Type.Boolean()),
	},
	{ additionalProperties: false, minProperties: 1 },
);

const imageGenerationSettingsType = Type.Object(
	{
		textToImageProviderId: Type.Optional(Type.String({ minLength: 1, maxLength: 129 })),
		textToImageModelId: Type.Optional(Type.String({ minLength: 1, maxLength: 256 })),
		/** 文生图由模型在每次调用时自选可用模型；为 true 时 Provider/Model 固定偏好不生效。 */
		textToImageModelChoice: Type.Optional(Type.Boolean()),
		imageToImageProviderId: Type.Optional(Type.String({ minLength: 1, maxLength: 129 })),
		imageToImageModelId: Type.Optional(Type.String({ minLength: 1, maxLength: 256 })),
		/** 图生图由模型在每次调用时自选可用模型；为 true 时 Provider/Model 固定偏好不生效。 */
		imageToImageModelChoice: Type.Optional(Type.Boolean()),
	},
	{ additionalProperties: false },
);

const imageGenerationSettingsUpdateType = Type.Object(
	{
		textToImageProviderId: Type.Optional(Type.Union([Type.String({ minLength: 1, maxLength: 129 }), Type.Null()])),
		textToImageModelId: Type.Optional(Type.Union([Type.String({ minLength: 1, maxLength: 256 }), Type.Null()])),
		textToImageModelChoice: Type.Optional(Type.Union([Type.Boolean(), Type.Null()])),
		imageToImageProviderId: Type.Optional(Type.Union([Type.String({ minLength: 1, maxLength: 129 }), Type.Null()])),
		imageToImageModelId: Type.Optional(Type.Union([Type.String({ minLength: 1, maxLength: 256 }), Type.Null()])),
		imageToImageModelChoice: Type.Optional(Type.Union([Type.Boolean(), Type.Null()])),
	},
	{ additionalProperties: false, minProperties: 1 },
);

const videoGenerationSettingsType = Type.Object(
	{
		textToVideoProviderId: Type.Optional(Type.String({ minLength: 1, maxLength: 129 })),
		textToVideoModelId: Type.Optional(Type.String({ minLength: 1, maxLength: 256 })),
		imageToVideoProviderId: Type.Optional(Type.String({ minLength: 1, maxLength: 129 })),
		imageToVideoModelId: Type.Optional(Type.String({ minLength: 1, maxLength: 256 })),
		referenceToVideoProviderId: Type.Optional(Type.String({ minLength: 1, maxLength: 129 })),
		referenceToVideoModelId: Type.Optional(Type.String({ minLength: 1, maxLength: 256 })),
		videoToVideoProviderId: Type.Optional(Type.String({ minLength: 1, maxLength: 129 })),
		videoToVideoModelId: Type.Optional(Type.String({ minLength: 1, maxLength: 256 })),
	},
	{ additionalProperties: false },
);

const nullableRouteString = (maxLength: number) =>
	Type.Optional(Type.Union([Type.String({ minLength: 1, maxLength }), Type.Null()]));

const videoGenerationSettingsUpdateType = Type.Object(
	{
		textToVideoProviderId: nullableRouteString(129),
		textToVideoModelId: nullableRouteString(256),
		imageToVideoProviderId: nullableRouteString(129),
		imageToVideoModelId: nullableRouteString(256),
		referenceToVideoProviderId: nullableRouteString(129),
		referenceToVideoModelId: nullableRouteString(256),
		videoToVideoProviderId: nullableRouteString(129),
		videoToVideoModelId: nullableRouteString(256),
	},
	{ additionalProperties: false, minProperties: 1 },
);

export type AgentExperimentalSettings = Readonly<Static<typeof agentExperimentalSettingsType>>;
export type AgentExperimentalSettingsUpdate = Readonly<Static<typeof agentExperimentalSettingsUpdateType>>;
export type ImageGenerationSettings = Readonly<Static<typeof imageGenerationSettingsType>>;
export type ImageGenerationSettingsUpdate = Readonly<Static<typeof imageGenerationSettingsUpdateType>>;
export type VideoGenerationSettings = Readonly<Static<typeof videoGenerationSettingsType>>;
export type VideoGenerationSettingsUpdate = Readonly<Static<typeof videoGenerationSettingsUpdateType>>;

const agentSettingsEmptyInputSchema = defineCapabilityInputSchema(agentSettingsEmptyInputType);
const agentExperimentalSettingsSchema = defineCapabilityOutputSchema(agentExperimentalSettingsType, { clean: true });
const agentExperimentalSettingsUpdateSchema = defineCapabilityInputSchema(agentExperimentalSettingsUpdateType);

export const DOMAIN_AGENT_SETTINGS_CAPABILITIES = {
	GET_EXPERIMENTAL: defineCapability<Record<string, never>, AgentExperimentalSettings>({
		id: "cap.domain.astravia.agent-settings.experimental.get",
		kind: "query",
		layer: CAPABILITY_LAYERS.DOMAIN,
		version: 1,
		input: agentSettingsEmptyInputSchema,
		output: agentExperimentalSettingsSchema,
	}),
	SET_EXPERIMENTAL: defineCapability<AgentExperimentalSettingsUpdate, AgentExperimentalSettings>({
		id: "cap.domain.astravia.agent-settings.experimental.set",
		kind: "command",
		layer: CAPABILITY_LAYERS.DOMAIN,
		version: 1,
		input: agentExperimentalSettingsUpdateSchema,
		output: agentExperimentalSettingsSchema,
	}),
	GET_IMAGE_GENERATION: defineCapability<Record<string, never>, ImageGenerationSettings>({
		id: "cap.domain.astravia.agent-settings.image-generation.get",
		kind: "query",
		layer: CAPABILITY_LAYERS.DOMAIN,
		version: 1,
		input: agentSettingsEmptyInputSchema,
		output: defineCapabilityOutputSchema(imageGenerationSettingsType, { clean: true }),
	}),
	SET_IMAGE_GENERATION: defineCapability<ImageGenerationSettingsUpdate, ImageGenerationSettings>({
		id: "cap.domain.astravia.agent-settings.image-generation.set",
		kind: "command",
		layer: CAPABILITY_LAYERS.DOMAIN,
		version: 1,
		input: defineCapabilityInputSchema(imageGenerationSettingsUpdateType),
		output: defineCapabilityOutputSchema(imageGenerationSettingsType, { clean: true }),
	}),
	GET_VIDEO_GENERATION: defineCapability<Record<string, never>, VideoGenerationSettings>({
		id: "cap.domain.astravia.agent-settings.video-generation.get",
		kind: "query",
		layer: CAPABILITY_LAYERS.DOMAIN,
		version: 1,
		input: agentSettingsEmptyInputSchema,
		output: defineCapabilityOutputSchema(videoGenerationSettingsType, { clean: true }),
	}),
	SET_VIDEO_GENERATION: defineCapability<VideoGenerationSettingsUpdate, VideoGenerationSettings>({
		id: "cap.domain.astravia.agent-settings.video-generation.set",
		kind: "command",
		layer: CAPABILITY_LAYERS.DOMAIN,
		version: 1,
		input: defineCapabilityInputSchema(videoGenerationSettingsUpdateType),
		output: defineCapabilityOutputSchema(videoGenerationSettingsType, { clean: true }),
	}),
} as const;

export const DOMAIN_AGENT_SETTINGS_CAPABILITY_CATALOG = createCapabilityCatalog(
	Object.values(DOMAIN_AGENT_SETTINGS_CAPABILITIES),
);

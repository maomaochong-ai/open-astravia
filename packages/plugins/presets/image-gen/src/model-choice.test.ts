import type { PluginContext, PluginMediaProviderDescriptor } from "@astravia-org/plugin-sdk";
import { describe, expect, it, vi } from "vitest";
import {
	buildModelChoicePrompt,
	encodeImageModelSelection,
	isModelChoiceEnabled,
	listImageModelChoices,
	MAX_LISTED_MODEL_CHOICES,
	MODEL_CHOICE_BLOCK_ID,
	parseImageModelSelection,
	registerModelChoicePrompt,
	resolveImageModelChoice,
} from "./model-choice";

const providers: PluginMediaProviderDescriptor[] = [
	{
		id: "desktop-app:astravia",
		ownerId: "desktop-app",
		protocolVersion: 2,
		capabilities: [
			{ operation: "generate", kind: "image", modes: ["text-to-image", "image-to-image"] },
		],
	},
	{
		id: "remote:all",
		displayName: "Remote Images",
		ownerId: "remote",
		protocolVersion: 2,
		capabilities: [
			{
				operation: "generate",
				kind: "image",
				modes: ["text-to-image", "image-to-image"],
				models: [
					{ id: "gpt-image-1", displayName: "GPT Image 1", modes: ["text-to-image", "image-to-image"] },
					{ id: "gpt-image-2", displayName: "GPT Image 2", modes: ["text-to-image"] },
					{ id: "edit-only", displayName: "Edit Only", modes: ["image-to-image"] },
				],
				defaultModelId: "gpt-image-1",
			},
		],
	},
];

describe("image model selection ids", () => {
	it("round-trips provider and model ids including reserved characters", () => {
		const selection = encodeImageModelSelection("remote:all", "openai/gpt-image-2::x");
		expect(selection).toBe("remote%3Aall::openai%2Fgpt-image-2%3A%3Ax");
		expect(parseImageModelSelection(selection)).toEqual({
			providerId: "remote:all",
			modelId: "openai/gpt-image-2::x",
		});
		expect(parseImageModelSelection(encodeImageModelSelection("custom-openai:1"))).toEqual({
			providerId: "custom-openai:1",
		});
	});

	it("rejects empty or malformed ids instead of throwing", () => {
		expect(parseImageModelSelection("")).toBeUndefined();
		expect(parseImageModelSelection("%E0%A4%A")).toBeUndefined();
		expect(parseImageModelSelection("remote%3Aall::")).toBeUndefined();
		expect(parseImageModelSelection("::model")).toBeUndefined();
	});
});

describe("image model choices", () => {
	it("lists per-model entries when the provider exposes a catalog and provider entries otherwise", () => {
		const textChoices = listImageModelChoices(providers, "text-to-image");
		expect(textChoices.map((choice) => choice.selectionId)).toEqual([
			"desktop-app%3Aastravia",
			"remote%3Aall::gpt-image-1",
			"remote%3Aall::gpt-image-2",
		]);
		expect(textChoices[0]).toMatchObject({
			providerLabel: "desktop-app:astravia",
			modes: ["text-to-image", "image-to-image"],
		});
		expect(textChoices[2]).toMatchObject({ providerLabel: "Remote Images", modelLabel: "GPT Image 2" });

		const imageChoices = listImageModelChoices(providers, "image-to-image");
		expect(imageChoices.map((choice) => choice.modelId)).toEqual([undefined, "gpt-image-1", "edit-only"]);
	});

	it("resolves a listed model for its supported mode and rejects everything else", () => {
		expect(
			resolveImageModelChoice(providers, "text-to-image", encodeImageModelSelection("remote:all", "gpt-image-2")),
		).toEqual({ providerId: "remote:all", modelId: "gpt-image-2" });
		// 模型不支持当前模式。
		expect(
			resolveImageModelChoice(providers, "text-to-image", encodeImageModelSelection("remote:all", "edit-only")),
		).toBeUndefined();
		// 有模型目录的服务不接受整服务级选择。
		expect(resolveImageModelChoice(providers, "text-to-image", encodeImageModelSelection("remote:all"))).toBeUndefined();
		// 没有模型目录的服务按服务选择，并由调用方取默认模型。
		expect(resolveImageModelChoice(providers, "text-to-image", encodeImageModelSelection("desktop-app:astravia"))).toEqual({
			providerId: "desktop-app:astravia",
		});
		expect(resolveImageModelChoice(providers, "text-to-image", "unknown")).toBeUndefined();
	});

	it("reads the matching per-mode flag from settings", () => {
		expect(isModelChoiceEnabled({ textToImageModelChoice: true }, "text-to-image")).toBe(true);
		expect(isModelChoiceEnabled({ textToImageModelChoice: true }, "image-to-image")).toBe(false);
		expect(isModelChoiceEnabled({ imageToImageModelChoice: true }, "image-to-image")).toBe(true);
		expect(isModelChoiceEnabled({}, "text-to-image")).toBe(false);
	});
});

describe("model-choice system prompt", () => {
	it("lists selection ids and the tool to call for each enabled mode", () => {
		const content = buildModelChoicePrompt([
			{ mode: "text-to-image", choices: listImageModelChoices(providers, "text-to-image") },
		]);
		expect(content).toContain("# Image model selection");
		expect(content).toContain("`remote%3Aall::gpt-image-2`");
		expect(content).toContain("Remote Images / GPT Image 2");
		expect(content).toContain("generate_image");
		expect(content).not.toContain("edit_image");
	});

	it("truncates very large catalogs to protect the prompt budget", () => {
		const choices = Array.from({ length: MAX_LISTED_MODEL_CHOICES + 5 }, (_, index) => ({
			selectionId: `p::m${index}`,
			providerId: "p",
			providerLabel: "P",
			modelId: `m${index}`,
			modelLabel: `M${index}`,
			modes: ["text-to-image"] as const,
		}));
		const content = buildModelChoicePrompt([{ mode: "text-to-image", choices }]);
		expect(content).toContain("- ...and 5 more (not shown).");
	});

	function createPromptHarness(settings: Record<string, unknown>, listProviders = vi.fn(async () => providers)) {
		let handler: ((context: unknown) => unknown) | undefined;
		const ctx = {
			agent: {
				registerSystemPromptProvider: (registration: { handler: (context: unknown) => unknown }) => {
					handler = registration.handler;
					return { dispose() {} };
				},
			},
			media: { listProviders },
			official: { agent: { getImageGeneration: vi.fn(async () => settings) } },
		} as unknown as PluginContext;
		registerModelChoicePrompt(ctx);
		if (!handler) throw new Error("system prompt provider was not registered");
		return { handler, listProviders };
	}

	it("injects nothing while both modes keep automatic or pinned selection", async () => {
		// Provider 列表会抛错：只要没注入，就证明关闭时根本没去读 Provider。
		const { handler } = createPromptHarness(
			{ textToImageProviderId: "remote:all" },
			vi.fn(async () => {
				throw new Error("should not list providers while model choice is off");
			}),
		);
		await expect(handler({})).resolves.toEqual([]);
	});

	it("injects the available selections for the mode that enabled model choice", async () => {
		const { handler } = createPromptHarness({ imageToImageModelChoice: true });
		const operations = (await handler({})) as Array<{
			type: string;
			block: { id: string; content: string };
		}>;
		expect(operations).toHaveLength(1);
		expect(operations[0]).toMatchObject({ type: "addBlock", block: { id: MODEL_CHOICE_BLOCK_ID } });
		expect(operations[0]?.block.content).toContain("edit_image");
		expect(operations[0]?.block.content).toContain("`remote%3Aall::edit-only`");
	});

	it("skips the block when no provider offers the enabled mode", async () => {
		const { handler } = createPromptHarness({ textToImageModelChoice: true }, vi.fn(async () => []));
		await expect(handler({})).resolves.toEqual([]);
	});
});

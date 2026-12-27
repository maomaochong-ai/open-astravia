import { describe, expect, it } from "vitest";
import { CAPABILITY_ERROR_CODES, CAPABILITY_PREFIXES } from "../../src/contracts.js";
import { DOMAIN_AGENT_SETTINGS_CAPABILITIES, DOMAIN_AGENT_SETTINGS_CAPABILITY_CATALOG } from "../../src/domain.js";

describe("agent settings domain capabilities", () => {
	it("uses one stable id per agent settings operation", () => {
		expect(Object.values(DOMAIN_AGENT_SETTINGS_CAPABILITIES).map((capability) => capability.id)).toEqual([
			`${CAPABILITY_PREFIXES.ASTRAVIA_DOMAIN}agent-settings.experimental.get`,
			`${CAPABILITY_PREFIXES.ASTRAVIA_DOMAIN}agent-settings.experimental.set`,
			`${CAPABILITY_PREFIXES.ASTRAVIA_DOMAIN}agent-settings.image-generation.get`,
			`${CAPABILITY_PREFIXES.ASTRAVIA_DOMAIN}agent-settings.image-generation.set`,
			`${CAPABILITY_PREFIXES.ASTRAVIA_DOMAIN}agent-settings.video-generation.get`,
			`${CAPABILITY_PREFIXES.ASTRAVIA_DOMAIN}agent-settings.video-generation.set`,
		]);
	});

	it("validates complete snapshots and non-empty partial updates", () => {
		expect(
			DOMAIN_AGENT_SETTINGS_CAPABILITIES.GET_EXPERIMENTAL.parseOutput({
				astraviaCli: true,
				promptPrediction: false,
				agentSkills: true,
				ignored: true,
			}),
		).toEqual({ astraviaCli: true, promptPrediction: false, agentSkills: true });
		expect(DOMAIN_AGENT_SETTINGS_CAPABILITIES.SET_EXPERIMENTAL.parseInput({ promptPrediction: true })).toEqual({
			promptPrediction: true,
		});
		expect(() => DOMAIN_AGENT_SETTINGS_CAPABILITIES.SET_EXPERIMENTAL.parseInput({})).toThrowError(
			expect.objectContaining({ code: CAPABILITY_ERROR_CODES.INVALID_INPUT }),
		);
		expect(() =>
			DOMAIN_AGENT_SETTINGS_CAPABILITIES.SET_EXPERIMENTAL.parseInput({ promptPrediction: "yes" }),
		).toThrowError(expect.objectContaining({ code: CAPABILITY_ERROR_CODES.INVALID_INPUT }));
		expect(
			DOMAIN_AGENT_SETTINGS_CAPABILITIES.GET_IMAGE_GENERATION.parseOutput({
				textToImageProviderId: "remote:images",
				textToImageModelId: "google/gemini-image",
				ignored: true,
			}),
		).toEqual({
			textToImageProviderId: "remote:images",
			textToImageModelId: "google/gemini-image",
		});
		expect(
			DOMAIN_AGENT_SETTINGS_CAPABILITIES.SET_IMAGE_GENERATION.parseInput({
				textToImageProviderId: null,
			}),
		).toEqual({ textToImageProviderId: null });
		expect(
			DOMAIN_AGENT_SETTINGS_CAPABILITIES.GET_IMAGE_GENERATION.parseOutput({
				textToImageModelChoice: true,
				imageToImageModelChoice: false,
			}),
		).toEqual({ textToImageModelChoice: true, imageToImageModelChoice: false });
		expect(
			DOMAIN_AGENT_SETTINGS_CAPABILITIES.SET_IMAGE_GENERATION.parseInput({
				textToImageModelChoice: true,
				textToImageProviderId: null,
				textToImageModelId: null,
			}),
		).toEqual({ textToImageModelChoice: true, textToImageProviderId: null, textToImageModelId: null });
		expect(
			DOMAIN_AGENT_SETTINGS_CAPABILITIES.SET_IMAGE_GENERATION.parseInput({
				imageToImageModelChoice: null,
			}),
		).toEqual({ imageToImageModelChoice: null });
		expect(() =>
			DOMAIN_AGENT_SETTINGS_CAPABILITIES.SET_IMAGE_GENERATION.parseInput({ textToImageModelChoice: "yes" }),
		).toThrowError(expect.objectContaining({ code: CAPABILITY_ERROR_CODES.INVALID_INPUT }));
		expect(() => DOMAIN_AGENT_SETTINGS_CAPABILITIES.SET_IMAGE_GENERATION.parseInput({})).toThrowError(
			expect.objectContaining({ code: CAPABILITY_ERROR_CODES.INVALID_INPUT }),
		);
		expect(() =>
			DOMAIN_AGENT_SETTINGS_CAPABILITIES.SET_EXPERIMENTAL.parseInput({
				promptPrediction: true,
				unsupported: false,
			}),
		).toThrowError(expect.objectContaining({ code: CAPABILITY_ERROR_CODES.INVALID_INPUT }));
		expect(
			DOMAIN_AGENT_SETTINGS_CAPABILITIES.GET_VIDEO_GENERATION.parseOutput({
				textToVideoProviderId: "custom-video:one",
				textToVideoModelId: "seedance",
				ignored: true,
			}),
		).toEqual({ textToVideoProviderId: "custom-video:one", textToVideoModelId: "seedance" });
		expect(
			DOMAIN_AGENT_SETTINGS_CAPABILITIES.SET_VIDEO_GENERATION.parseInput({
				textToVideoProviderId: null,
				imageToVideoModelId: null,
			}),
		).toEqual({ textToVideoProviderId: null, imageToVideoModelId: null });
		expect(() => DOMAIN_AGENT_SETTINGS_CAPABILITIES.SET_VIDEO_GENERATION.parseInput({})).toThrowError(
			expect.objectContaining({ code: CAPABILITY_ERROR_CODES.INVALID_INPUT }),
		);
	});

	it("publishes schemas for agent settings discovery", () => {
		expect(DOMAIN_AGENT_SETTINGS_CAPABILITY_CATALOG).toHaveLength(6);
		expect(DOMAIN_AGENT_SETTINGS_CAPABILITY_CATALOG[0]?.inputSchema).toEqual({
			type: "object",
			properties: {},
			additionalProperties: false,
		});
		expect(DOMAIN_AGENT_SETTINGS_CAPABILITY_CATALOG[0]?.outputSchema).toMatchObject({
			type: "object",
			additionalProperties: false,
			required: ["astraviaCli", "promptPrediction", "agentSkills"],
		});
		expect(DOMAIN_AGENT_SETTINGS_CAPABILITY_CATALOG[1]?.inputSchema).toMatchObject({
			type: "object",
			additionalProperties: false,
			minProperties: 1,
		});
		expect(DOMAIN_AGENT_SETTINGS_CAPABILITY_CATALOG[2]?.outputSchema).toMatchObject({
			type: "object",
			additionalProperties: false,
			properties: {
				textToImageModelChoice: { type: "boolean" },
				imageToImageModelChoice: { type: "boolean" },
			},
		});
		expect(() => JSON.stringify(DOMAIN_AGENT_SETTINGS_CAPABILITY_CATALOG)).not.toThrow();
	});
});

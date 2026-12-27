import type { MediaInput } from "./document-schema";

export type ContentVideoImageRole = "firstFrame" | "referenceImages";

/**
 * Role stored for roleless image edges on a video generator. A single image is
 * the first frame; several images can only be reference images because every
 * first-frame mode accepts at most one.
 */
export function defaultVideoImageRole(imageEdgeCount: number): ContentVideoImageRole {
	return imageEdgeCount > 1 ? "referenceImages" : "firstFrame";
}

/**
 * Older documents stored every connected video image as `firstFrame`, which no
 * model mode accepts once more than one image is connected. Rewrite those
 * inputs to `referenceImages` on load so existing canvases become usable again.
 */
export function normalizeVideoMediaInputRoles(
	inputs: readonly MediaInput[],
): readonly MediaInput[] {
	let firstFrameCount = 0;
	for (const input of inputs) {
		if (input.role === "firstFrame") firstFrameCount += 1;
	}
	if (firstFrameCount <= 1) return inputs;
	return inputs.map((input) => (input.role === "firstFrame" ? { ...input, role: "referenceImages" } : input));
}

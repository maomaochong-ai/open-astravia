import type { Api, Model } from "@astravia/ai";

/**
 * True when something on the model's request path keeps the conversation inside the context window.
 * The host then neither compacts on pressure nor truncates old tool results; overflow recovery and
 * manual compaction are unaffected.
 */
export function isContextManagedExternally(model: Pick<Model<Api>, "contextManagement"> | undefined): boolean {
	return model?.contextManagement === "external";
}

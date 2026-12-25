import type { createLocalInteractiveApi } from "./local-api";

/**
 * Runtime-bound instance of the local interactive API, set by the workspace container before
 * rendering Hub/Studio. Components import `interactiveApi` from here so call sites stay
 */
export type LocalInteractiveApiInstance = ReturnType<typeof createLocalInteractiveApi>;
export let interactiveApi: LocalInteractiveApiInstance;
export function setInteractiveApi(api: LocalInteractiveApiInstance): void {
	interactiveApi = api;
}
export { InteractiveExportBlockedError } from "./local-api";

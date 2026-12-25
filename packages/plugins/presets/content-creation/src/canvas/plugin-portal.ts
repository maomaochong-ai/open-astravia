/**
 * Portal target inside the plugin's own `@scope ([data-astravia-plugin-root])` subtree.
 * Portalling to `document.body` escapes the scoped CSS; portalling inside a React Flow node
 * breaks overlay positioning. If the root is not mounted yet callers render inline instead.
 */
export function getPluginPortalTarget(): HTMLElement | null {
	return document.querySelector<HTMLElement>('[data-astravia-plugin-root="content-creation"]');
}

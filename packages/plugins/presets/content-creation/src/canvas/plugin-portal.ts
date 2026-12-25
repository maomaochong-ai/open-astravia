/**
 * Portal target inside the plugin's own `@scope ([data-astravia-plugin-root])` subtree.
 * Portalling to `document.body` escapes the scoped CSS; portalling inside a React Flow node
 */
export function getPluginPortalTarget(): HTMLElement {
	const pluginRoot = document.querySelector<HTMLElement>('[data-astravia-plugin-root="content-creation"]');
	return pluginRoot ?? document.body;
}

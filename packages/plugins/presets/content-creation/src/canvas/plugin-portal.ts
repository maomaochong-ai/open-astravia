const PLUGIN_ROOT_ATTRIBUTE = "data-astravia-plugin-root";
const PLUGIN_ID = "content-creation";
const PORTAL_HOST_ID = "content-creation-portal-root";
const PORTAL_LAYER_CLASS = "cc-portal-root";

/**
 * Portal target at the top of `document.body`. The scoping root (`#content-creation-portal-root`)
 * carries the plugin root attribute so plugin CSS/tokens match; the actual mount point is an inner
 * `.cc-portal-root` element, because `@scope` rules never apply to the scoping root itself and the
 * fixed full-viewport box must be a descendant of the scope root. Inline geometry is set as a
 * fallback so the layer is still viewport-sized before styles arrive.
 */
export function getPluginPortalTarget(): HTMLElement | null {
	if (typeof document === "undefined") return null;
	const root = document.querySelector<HTMLElement>(
		`[${PLUGIN_ROOT_ATTRIBUTE}="${PLUGIN_ID}"]:not(#${PORTAL_HOST_ID})`,
	);
	if (!root) return null;
	let host = document.getElementById(PORTAL_HOST_ID);
	if (!host) {
		host = document.createElement("div");
		host.id = PORTAL_HOST_ID;
		host.setAttribute(PLUGIN_ROOT_ATTRIBUTE, PLUGIN_ID);
		document.body.appendChild(host);
	}
	let layer = host.querySelector<HTMLElement>(`.${PORTAL_LAYER_CLASS}`);
	if (!layer) {
		layer = document.createElement("div");
		layer.className = PORTAL_LAYER_CLASS;
		layer.style.position = "fixed";
		layer.style.top = "0";
		layer.style.right = "0";
		layer.style.bottom = "0";
		layer.style.left = "0";
		layer.style.zIndex = "1000";
		layer.style.overflow = "hidden";
		layer.style.overscrollBehavior = "contain";
		layer.style.pointerEvents = "none";
		host.appendChild(layer);
	}
	return layer;
}

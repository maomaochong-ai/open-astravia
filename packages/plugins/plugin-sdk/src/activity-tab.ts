import { createContext, useContext } from "react";

/**
 * Where the activity panel currently puts this tab:
 * - `docked`: in the panel beside the conversation (split layout), usually narrow.
 * - `standalone`: the session page is in standalone mode. There is no side panel;
 *   the tab sits next to the conversation in the title bar and fills the page.
 * - `floating`: dragged out into its own floating window.
 */
export type ActivityTabLayout = "docked" | "standalone" | "floating";

export interface ActivityTabContextValue {
	/**
	 * The cwd scope of the activity panel this tab is rendered in — the same
	 * key the attach record uses. Do NOT substitute useActiveConversation().cwd:
	 * on the project detail page the panel cwd is the project's, while the
	 * active conversation may belong to another project (or be null).
	 */
	cwd: string | null;
	/** Whether this tab is the selected docked tab or a visible floating tab. */
	active: boolean;
	/**
	 * Current layout; the component re-renders in place when it changes. Use it
	 * for what the layout *means* (e.g. show a sidebar only in standalone mode).
	 * For plain sizing, measure the container: a docked panel can be wide and a
	 * standalone page narrow. Needs Plugin API `^2.26.0`; undefined on older hosts.
	 */
	layout: ActivityTabLayout;
	/**
	 * Hide or show the conversation this tab declared with `conversationDock`,
	 * e.g. while the panel is in a mode where the input would be in the way.
	 * Shown by default and again whenever the panel mounts; the host still brings
	 * it up while the agent waits for the user's answer or approval. No effect on
	 * tabs without a dock. Needs Plugin API `^2.27.0`; undefined on older hosts.
	 */
	setConversationDockVisible: (visible: boolean) => void;
}

/**
 * Internal: the host wraps attached activity-tab components in this context's
 * Provider. Module Federation shares this single SDK instance, so the value
 * the host provides is visible to plugin components.
 */
export const __ActivityTabContext = createContext<ActivityTabContextValue>({
	cwd: null,
	active: false,
	layout: "docked",
	setConversationDockVisible: () => {},
});

/** The panel scope of the activity tab this component is rendered in. */
export function useActivityTab(): ActivityTabContextValue {
	return useContext(__ActivityTabContext);
}

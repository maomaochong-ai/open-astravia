import { withPluginTabVisibility } from "@domains/plugins/runtime/attached-tabs";
import { attachedPluginTabsAtom } from "@shared/store/atoms";
import { claimNewSessionLayoutAtom } from "@shared/store/standalone-activity-atoms";
import { getDefaultStore } from "jotai";

/**
 * 发送后，建出的会话接着用新会话页的布局和已打开的标签。
 * 插件标签的上栏记录按目录存，普通对话和 worktree 会话的目录与新会话页不同，要一起带过去，否则标签会不见。
 */
export function handOverNewSessionLayout(
	draftKey: string,
	session: { readonly path: string; readonly cwd: string },
	store = getDefaultStore(),
): void {
	if (!session.path) return;
	const state = store.set(claimNewSessionLayoutAtom, { from: draftKey, to: session.path });
	if (!state) return;
	let attached: ReadonlyMap<string, string[]> = store.get(attachedPluginTabsAtom);
	const before = attached;
	for (const key of state.keys) {
		if (!key.startsWith("plugin:")) continue;
		attached = withPluginTabVisibility(attached, session.cwd, key.slice("plugin:".length), true) ?? attached;
	}
	if (attached !== before) store.set(attachedPluginTabsAtom, new Map(attached));
}

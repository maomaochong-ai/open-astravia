import { atom } from "jotai";
import { atomWithStorage } from "jotai/utils";
import { activeSessionPathAtom } from "./chat-atoms";
import { pendingInteractionPathsAtom } from "./pending-interactions-atoms";
import { pluginActivityTabsAtom } from "./plugin-atoms";
import { standaloneActivityActiveAtom } from "./standalone-activity-atoms";

/**
 * 独立模式下会话被别的标签盖住时，浮在标签内容上的对话：
 * `composer` 只有输入框，`expanded` 连同消息流铺成一整块，`minimized` 收成一个小按钮。
 */
export type ChatDockMode = "composer" | "expanded" | "minimized";

/** 按标签卡记住：挡住内容的程度因面板而异。 */
const chatDockModeByTabAtom = atomWithStorage<Readonly<Record<string, ChatDockMode>>>(
	"astravia-chat-dock-mode",
	{},
	undefined,
	{ getOnInit: true },
);

/** 自己要求先别显示对话的标签卡（`useActivityTab().setConversationDockVisible(false)`）。 */
const chatDockHiddenTabsAtom = atom<ReadonlySet<string>>(new Set<string>());

export const setChatDockVisibleAtom = atom(null, (get, set, key: string, visible: boolean) => {
	const hidden = get(chatDockHiddenTabsAtom);
	if (hidden.has(key) === !visible) return;
	const next = new Set(hidden);
	if (visible) next.delete(key);
	else next.add(key);
	set(chatDockHiddenTabsAtom, next);
});

/** 前台标签卡及它声明的对话样子；没声明（`conversationDock`）或此刻不要的不打扰，为 null。 */
const dockTabAtom = atom((get) => {
	const active = get(standaloneActivityActiveAtom);
	if (active === null) return null;
	// agent 在等回答或授权时照样露出来，否则会一直卡着没人知道。
	if (get(chatDockHiddenTabsAtom).has(active) && !get(awaitingUserAtom)) return null;
	const tab = get(pluginActivityTabsAtom).find((item) => `plugin:${item.pluginId}:${item.tabId}` === active);
	return tab?.conversationDock ? { key: active, options: tab.conversationDock } : null;
});

/** 当前标签为对话声明的位置与外观。 */
export const chatDockOptionsAtom = atom((get) => get(dockTabAtom)?.options ?? null);

/** 会话有提问、审批在等用户。 */
const awaitingUserAtom = atom((get) => {
	const path = get(activeSessionPathAtom);
	return path !== null && (get(pendingInteractionPathsAtom).get(path) ?? 0) > 0;
});

/** 当前标签上对话的样子；会话自己在前台、或标签没要对话时为 null。写入只影响当前标签。 */
export const chatDockModeAtom = atom(
	(get): ChatDockMode | null => {
		const tab = get(dockTabAtom);
		if (tab === null) return null;
		const mode = get(chatDockModeByTabAtom)[tab.key] ?? tab.options.defaultMode ?? "composer";
		// 提问和审批的面板长在输入框上，收起时也要露出来，否则 agent 会一直卡着没人知道。
		return mode === "minimized" && get(awaitingUserAtom) ? "composer" : mode;
	},
	(get, set, mode: ChatDockMode) => {
		const tab = get(dockTabAtom);
		if (tab !== null) set(chatDockModeByTabAtom, { ...get(chatDockModeByTabAtom), [tab.key]: mode });
	},
);

import type { SwarmMemberId, SwarmPanelMode } from "@astravia-org/theme-ui/swarm";
import { atom } from "jotai";
import { atomWithStorage } from "jotai/utils";

/** 概览为默认；面板记住用户上次选的视图。 */
export const swarmPanelModeAtom = atomWithStorage<SwarmPanelMode>("astravia-swarm-panel-mode", "overview", undefined, {
	getOnInit: true,
});

/** 活动栏「蜂巢」标签当前查看的入口（null 表示跟随最新蜂巢）。 */
export const swarmPickedIdAtom = atom<string | null>(null);

/** 从对话页蜂巢卡片点某个工蜂时，活动面板打开后要定位到的工蜂。 */
export interface SwarmFocusRequest {
	readonly coordinatorSessionId: string;
	readonly swarmId: string;
	readonly memberId: SwarmMemberId;
}

/** 待消费的工蜂定位请求；面板读到后切到概览并选中该工蜂，再清空。 */
export const swarmFocusRequestAtom = atom<SwarmFocusRequest | null>(null);

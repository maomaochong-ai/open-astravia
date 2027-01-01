import type { AtPanelItem } from "@domains/conversation/components/AtPanel";
import {
	focusInputEditor,
	insertMemberToken,
	replaceInputSegments,
} from "@domains/conversation/components/input-bar/editor/inputEditorHandle";
import { inputSegmentsAtom } from "@shared/store/chat-atoms";
import { showToast } from "@shared/store/toast-atoms";
import { useStore } from "jotai";
import { useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { swarmActionErrorMessage } from "./swarm-action-error";
import { readSwarmDirective, SWARM_MENTION_KIND, swarmMentionItems } from "./swarm-mentions";
import { loadSwarmByCoordinator, useLiveSwarmSessions } from "./useLiveSwarmSessions";

export interface SwarmComposer {
	/** 输入框 @ 面板顶部的在职工蜂；蜂巢结束后为空，暂停时仍可点名。 */
	readonly atItems: readonly AtPanelItem[];
	/** 把选中的工蜂插入草稿；不是工蜂的条目返回 false 交回文件面板处理。 */
	readonly selectAtItem: (item: AtPanelItem) => boolean;
	/**
	 * 草稿点名了工蜂时直接发给该工蜂并清空草稿，返回 true；
	 * 没有点名工蜂返回 false，照常发给蜂后；被拒绝的消息留在草稿里。
	 */
	readonly sendDirective: () => Promise<boolean>;
}

/** 蜂后会话的输入框：蜂巢未结束时 @ 一只工蜂，就可以绕过蜂后直接给它下指示。 */
export function useSwarmComposer(runtimeId: string | null | undefined): SwarmComposer {
	const { t } = useTranslation("agent-swarm");
	const store = useStore();
	const load = useCallback(() => (runtimeId ? loadSwarmByCoordinator(runtimeId) : Promise.resolve([])), [runtimeId]);
	const coordinatorIds = useMemo(() => (runtimeId ? [runtimeId] : []), [runtimeId]);
	const { sessions } = useLiveSwarmSessions(load, runtimeId ?? "", coordinatorIds);
	const session =
		sessions.find(
			(candidate) =>
				candidate.status !== "completed" && candidate.status !== "failed" && candidate.status !== "cancelled",
		) ?? null;
	const atItems = useMemo(() => swarmMentionItems(session), [session]);

	const selectAtItem = useCallback((item: AtPanelItem) => {
		if (item.kind !== SWARM_MENTION_KIND) return false;
		const name = item.name.replace(/^@+/, "");
		insertMemberToken(item.id, name, name, item.avatar, item.meta, { replaceTrigger: true });
		return true;
	}, []);

	const sendDirective = useCallback(async () => {
		const directive = readSwarmDirective(store.get(inputSegmentsAtom));
		if (!directive) return false;
		if (!directive.text) {
			showToast({
				variant: "info",
				title: t("direct.emptyTitle"),
				message: t("direct.empty", { worker: directive.worker }),
			});
			focusInputEditor();
			return true;
		}
		if (!session) {
			showToast({
				variant: "error",
				title: t("errors.actionFailed"),
				message: t("errors.unavailable"),
			});
			return true;
		}
		try {
			await window.astravia.agentSwarm.messageWorker(session.id, directive.worker, directive.text);
			replaceInputSegments([]);
		} catch (error) {
			showToast({
				variant: "error",
				title: t("errors.directMessageFailed", { worker: directive.worker }),
				message: swarmActionErrorMessage(error, t),
			});
		}
		focusInputEditor();
		return true;
	}, [session, store, t]);

	return { atItems, selectAtItem, sendDirective };
}

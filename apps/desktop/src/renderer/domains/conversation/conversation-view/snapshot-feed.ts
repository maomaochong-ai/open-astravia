import type { ConversationParticipantViewModel } from "@shared/conversation";
import type { ChatConversationItem } from "@shared/store/chat-atoms";
import type { ActivityWorkspace } from "@shared/workspace/activity-workspace";
import { atom, useStore } from "jotai";
import { useLayoutEffect, useMemo } from "react";
import { type ConversationCapabilities, type ConversationFeed, createConversationFeed } from "./feed";

export interface SnapshotConversationFeedInput {
	/** Scope of view state and the list identity, e.g. a transcript path or a Team feed key. */
	readonly key: string | null;
	readonly messages: readonly ChatConversationItem[];
	readonly isStreaming?: boolean;
	readonly workspace: ActivityWorkspace;
	readonly participants?: readonly ConversationParticipantViewModel[];
	readonly pendingLabel?: string;
	readonly openTeamMember?: (memberId: string) => void;
	/** 团队会话也有自己的用户消息命令（编辑/删除/分叉），不是只读快照。 */
	readonly capabilities?: ConversationCapabilities;
}

/**
 * A feed over messages the caller already holds (a transcript read from disk, a
 * Team timeline). It offers no session commands; a new message array replaces
 * the feed's items while the feed object itself stays the same.
 */
export function useSnapshotConversationFeed({
	key,
	messages,
	isStreaming = false,
	workspace,
	participants,
	pendingLabel,
	openTeamMember,
	capabilities,
}: SnapshotConversationFeedInput): ConversationFeed {
	const store = useStore();
	// 一次列表生命周期内只允许一个 feed：行从 context 读它，每个 token 都新建一份
	// 会让所有可见行重渲染。所以 atom 按列表身份建一次，值在下面写入。
	// biome-ignore lint/correctness/useExhaustiveDependencies: 每个 key 只初始化一次，之后由 layout effect 更新
	const items = useMemo(() => atom<readonly ChatConversationItem[]>(messages), [key]);
	// biome-ignore lint/correctness/useExhaustiveDependencies: 每个 key 只初始化一次，之后由 layout effect 更新
	const streaming = useMemo(() => atom(isStreaming), [key]);
	// 在绘制前写入，列表不会闪一帧旧消息。
	useLayoutEffect(() => {
		store.set(items, messages);
	}, [store, items, messages]);
	useLayoutEffect(() => {
		store.set(streaming, isStreaming);
	}, [store, streaming, isStreaming]);
	return useMemo(
		() =>
			createConversationFeed({
				key,
				items,
				streaming,
				workspace,
				...(participants ? { participants } : {}),
				...(pendingLabel ? { pendingLabel } : {}),
				capabilities: {
					...(openTeamMember ? { openTeamMember } : {}),
					...(capabilities ?? {}),
				},
			}),
		[key, items, streaming, workspace, participants, pendingLabel, openTeamMember, capabilities],
	);
}

import type { SwarmSessionDocument, SwarmWorker } from "@astravia/agent-swarm";
import { swarmWorkerColor } from "@astravia-org/theme-ui/swarm";
import type { AtPanelItem } from "@domains/conversation/components/AtPanel";
import { type InputSegment, segmentsToText } from "@shared/lib/input-tokens";
import { pixelBeeIconUrl } from "@shared/lib/pixel-bee-icon";

/** 蜂巢工蜂在 @ 面板里的成员标记前缀，与专家团成员区分。 */
export const SWARM_MENTION_PREFIX = "swarm:";
export const SWARM_MENTION_KIND = "swarm-worker";

/** 工蜂的静态像素蜂头像（按派工顺序取色），16px 显示在 @ 面板。 */
export function swarmBeeAvatar(dispatchIndex: number): string {
	return pixelBeeIconUrl("worker", swarmWorkerColor(dispatchIndex));
}

interface IndexedWorker {
	readonly worker: SwarmWorker;
	readonly dispatchIndex: number;
}

/**
 * 当前蜂巢里用户可以直接私信的工蜂：尚未退役，按派工顺序排列。
 * 暂停的蜂巢仍可点名工蜂（发送时会提示蜂巢未运行），只有终态蜂巢才没有可投递对象。
 */
export function swarmMentionItems(session: SwarmSessionDocument | null | undefined): AtPanelItem[] {
	if (!session || session.status === "completed" || session.status === "failed" || session.status === "cancelled") {
		return [];
	}
	return session.workers
		.map((worker, dispatchIndex): IndexedWorker => ({ worker, dispatchIndex }))
		.filter(({ worker }) => worker.state !== "retired")
		.sort((left, right) => left.dispatchIndex - right.dispatchIndex)
		.map(({ worker, dispatchIndex }) => ({
			kind: SWARM_MENTION_KIND,
			id: `${SWARM_MENTION_PREFIX}${worker.handle}`,
			name: `@${worker.handle}`,
			insertText: `@${worker.handle} `,
			avatar: swarmBeeAvatar(dispatchIndex),
			...(worker.title ? { meta: worker.title } : {}),
			keywords: [worker.handle, ...(worker.title ? [worker.title] : [])],
		}));
}

/**
 * 草稿里点名了某只工蜂时，把这条消息直接发给它而不是蜂后；消息正文是草稿中除该标记外的全部内容。
 * 第一个被点名的工蜂决定投递对象，其余内容原样带上。
 */
export function readSwarmDirective(
	segments: readonly InputSegment[],
): { readonly worker: string; readonly text: string } | null {
	const token = segments.find(
		(segment): segment is Extract<InputSegment, { kind: "member" }> =>
			segment.kind === "member" && segment.memberId.startsWith(SWARM_MENTION_PREFIX),
	);
	if (!token) return null;
	const text = segmentsToText(segments.filter((segment) => segment !== token)).trim();
	return { worker: token.memberId.slice(SWARM_MENTION_PREFIX.length), text };
}

// @vitest-environment happy-dom

import type { DesktopTeamSessionSnapshot } from "@preload/api-types/team-conversation-display";
import { describe, expect, it } from "vitest";
import { adoptTeamSessionSnapshot } from "./teamChatModel";

/**
 * 换模型后最怕的是「被旧快照改回去」：回合运行期间用户切了模型，随后到达的推送或发送返回
 * 带着**更旧的会话文档 + 更新的会话记录**。会话记录要拿（里面有新消息），会话文档不能后退，
 * 因为下一次发送读的就是它里面的 modelSettings。
 */

function snapshot(sessionRevision: number, conversationRevision: number, modelKey: string): DesktopTeamSessionSnapshot {
	return {
		session: { id: "s1", revision: sessionRevision, title: "t", modelSettings: { modelKey } },
		conversationRevision,
		messages: [],
		activities: [],
	} as unknown as DesktopTeamSessionSnapshot;
}

describe("团队会话快照采纳", () => {
	it("没有当前快照时直接采纳", () => {
		const incoming = snapshot(1, 1, "a/one");
		expect(adoptTeamSessionSnapshot(undefined, incoming)).toBe(incoming);
	});

	it("更新的文档与记录都前进时整份采纳", () => {
		const current = snapshot(1, 1, "a/one");
		const incoming = snapshot(2, 2, "b/two");
		expect(adoptTeamSessionSnapshot(current, incoming)).toBe(incoming);
	});

	it("会话文档更旧、记录更新时只取记录，模型保持当前那份", () => {
		const current = snapshot(5, 5, "b/two");
		const incoming = snapshot(4, 6, "a/one");

		const adopted = adoptTeamSessionSnapshot(current, incoming);

		expect(adopted?.conversationRevision).toBe(6);
		expect(adopted?.session.modelSettings).toEqual({ modelKey: "b/two" });
		expect(adopted?.session.revision).toBe(5);
	});

	it("文档与记录都落后时不采纳", () => {
		const current = snapshot(5, 5, "b/two");
		expect(adoptTeamSessionSnapshot(current, snapshot(4, 4, "a/one"))).toBeUndefined();
	});
});

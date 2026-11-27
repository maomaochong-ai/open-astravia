import { describe, expect, it } from "vitest";
import type { SidebarConversationInfo } from "./sidebar-conversation-projection";
import { flattenSidebarConversations } from "./sidebar-flat-conversations";

/**
 * 平铺合并只做两件事：去重、给来自项目的会话标上项目名。
 * 顺序交给侧栏统一的排序规则，这里不参与。
 */

const conversation = (path: string, overrides: Partial<SidebarConversationInfo> = {}): SidebarConversationInfo =>
	({
		kind: "conversation",
		id: path,
		path,
		cwd: "/p",
		firstMessage: path,
		modifiedAt: 1,
		...overrides,
	}) as SidebarConversationInfo;

describe("平铺侧栏会话", () => {
	it("默认区在前，项目会话追加在后并标注项目名", () => {
		const flat = flattenSidebarConversations(
			[conversation("/default/a.jsonl")],
			[
				{
					project: { cwd: "/repo/b", name: "B 项目" } as never,
					sessions: [conversation("/repo/b/x.jsonl")],
				},
			],
		);

		expect(flat.sessions.map((session) => session.path)).toEqual(["/default/a.jsonl", "/repo/b/x.jsonl"]);
		expect(flat.sessions[1]?.titleExtra).toBe("B 项目");
		expect(flat.sessions[0]?.titleExtra).toBeUndefined();
		expect(flat.projectOrigins.get("conversation:/repo/b/x.jsonl")).toEqual({
			cwd: "/repo/b",
			projectLabel: "B 项目",
		});
	});

	it("同一个会话出现在默认区与项目里时只留一份", () => {
		const shared = conversation("/repo/b/shared.jsonl");
		const flat = flattenSidebarConversations(
			[shared],
			[{ project: { cwd: "/repo/b", name: "B" } as never, sessions: [shared] }],
		);

		expect(flat.sessions).toHaveLength(1);
		// 默认区那份没有项目标注，也不会被后来的覆盖成有标注的版本。
		expect(flat.sessions[0]?.titleExtra).toBeUndefined();
		expect(flat.projectOrigins.size).toBe(0);
	});

	it("没填名字的项目用目录名当标注", () => {
		const flat = flattenSidebarConversations(
			[],
			[{ project: { cwd: "/work/alpha" } as never, sessions: [conversation("/work/alpha/a.jsonl")] }],
		);

		expect(flat.sessions[0]?.titleExtra).toBe("alpha");
	});

	it("项目会话自带的 titleExtra 不被覆盖", () => {
		const flat = flattenSidebarConversations(
			[],
			[
				{
					project: { cwd: "/repo/b", name: "B" } as never,
					sessions: [conversation("/repo/b/x.jsonl", { titleExtra: "已有标注" })],
				},
			],
		);

		expect(flat.sessions[0]?.titleExtra).toBe("已有标注");
	});
});

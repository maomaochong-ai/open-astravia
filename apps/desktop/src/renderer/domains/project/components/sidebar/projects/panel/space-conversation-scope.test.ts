// @vitest-environment jsdom

import { INITIAL_SPACES, MAIN_SPACE, type SpaceState, spaceOf } from "@shared/store/spaces";
import { describe, expect, it } from "vitest";

/**
 * 侧栏默认对话区的可见性契约：切到某个工作空间后，只应看到归在该空间的会话。
 *
 * 这里锁的是归属判定本身（`spaceOf` + `spaces.selected`）——面板模型就是拿它过滤
 * `projectSidebarConversations` 的结果。之前少了这一步，切空间后其它空间的会话仍留在列表里。
 */
describe("工作空间会话归属", () => {
	const state = {
		...INITIAL_SPACES,
		spaces: [{ id: "g1", name: "客户 A", icon: { kind: "solar", value: "rocket" } }] as SpaceState["spaces"],
		conversations: { "/c/a.jsonl": "g1" },
	};

	it("归到某个空间的会话不再属于主空间", () => {
		expect(spaceOf(state, { kind: "conversation", key: "/c/a.jsonl" })).toBe("g1");
		expect(spaceOf(state, { kind: "conversation", key: "/c/other.jsonl" })).toBe(MAIN_SPACE);
	});

	it("切到主空间时看不到别人的会话，切到该空间才看得到", () => {
		const inMain = ["/c/a.jsonl", "/c/other.jsonl"].filter(
			(path) => spaceOf(state, { kind: "conversation", key: path }) === MAIN_SPACE,
		);
		const inG1 = ["/c/a.jsonl", "/c/other.jsonl"].filter(
			(path) => spaceOf(state, { kind: "conversation", key: path }) === "g1",
		);

		expect(inMain).toEqual(["/c/other.jsonl"]);
		expect(inG1).toEqual(["/c/a.jsonl"]);
	});

	it("切换选中空间只改 selected，不动归属", () => {
		const switched = { ...state, selected: "g1" };
		expect(switched.selected).toBe("g1");
		expect(spaceOf(switched, { kind: "conversation", key: "/c/a.jsonl" })).toBe("g1");
	});
});

import { describe, expect, it } from "vitest";
import { reuseUnchangedSessionViews } from "./stableSessionViews";

/**
 * 侧栏行视图按 path 复用旧引用，比较漏掉任何一个会独立翻转的字段，界面上就看不出来——
 * waiting 就是这样一个字段：agent 提问期间 running 仍是 true，只有 waiting 翻身。
 */

interface Row {
	key: string;
	path: string;
	label: string;
	active: boolean;
	renaming: boolean;
	running: boolean;
	waiting?: boolean;
	scheduled: boolean;
	pinned: boolean;
	session: unknown;
}

const SESSION = {};

function row(overrides: Partial<Row> = {}): Row {
	return {
		key: "conversation:/p/a.jsonl",
		path: "/p/a.jsonl",
		label: "a",
		active: false,
		renaming: false,
		running: true,
		waiting: false,
		scheduled: false,
		pinned: false,
		session: SESSION,
		...overrides,
	};
}

describe("会话行视图复用", () => {
	it("完全相同的行还回旧引用", () => {
		const first = row();
		const views = reuseUnchangedSessionViews(new Map([[first.path, first]]), [row()]);
		expect(views[0]).toBe(first);
	});

	it("running 与 waiting 各自翻转都会产生新视图", () => {
		const first = row({ running: true, waiting: false });

		const nowRunning = reuseUnchangedSessionViews(new Map([[first.path, first]]), [
			row({ running: true, waiting: true }),
		]);
		expect(nowRunning[0]).not.toBe(first);

		const nowWaitingFirst = row({ running: true, waiting: true });
		const backToRunning = reuseUnchangedSessionViews(new Map([[first.path, nowWaitingFirst]]), [
			row({ running: true, waiting: false }),
		]);
		expect(backToRunning[0]).not.toBe(nowWaitingFirst);
	});

	it("其它字段变化也会产生新视图", () => {
		const first = row();
		for (const changed of [row({ label: "b" }), row({ active: true }), row({ pinned: true })]) {
			expect(reuseUnchangedSessionViews(new Map([[first.path, first]]), [changed])[0]).not.toBe(first);
		}
	});
});

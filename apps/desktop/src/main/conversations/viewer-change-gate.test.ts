/**
 * 只读查看器的推送闸门。
 *
 * 复现的问题：`fs.watch` 会为一次写入报多个事件，而每个事件都要把整份会话历史结构化
 * 克隆过 IPC。文件根本没变的那几次推送纯属浪费，10 MB 以上的会话一次就是十几毫秒主线程。
 */
import { describe, expect, it, vi } from "vitest";
import { createViewerChangeGate } from "./viewer-change-gate";

describe("createViewerChangeGate", () => {
	it("记账之后文件没变就不再放行，变了才放行", () => {
		let stamp = { size: 100, mtimeMs: 1_000 };
		const gate = createViewerChangeGate("/sessions/a.jsonl", () => stamp);

		// 还没推送过：放行。
		expect(gate.hasChanged()).toBe(true);
		gate.commit();
		expect(gate.hasChanged()).toBe(false);
		expect(gate.hasChanged()).toBe(false);

		// 追加写入：大小变了。
		stamp = { size: 140, mtimeMs: 1_500 };
		expect(gate.hasChanged()).toBe(true);
		gate.commit();
		expect(gate.hasChanged()).toBe(false);
	});

	it("大小没变但被改写（mtime 变了）也放行", () => {
		let stamp = { size: 100, mtimeMs: 1_000 };
		const gate = createViewerChangeGate("/sessions/a.jsonl", () => stamp);
		expect(gate.hasChanged()).toBe(true);
		gate.commit();

		stamp = { size: 100, mtimeMs: 2_000 };
		expect(gate.hasChanged()).toBe(true);
	});

	it("没提交的变更不会被记住：读取失败后下一次仍然放行", () => {
		const stamp = { size: 100, mtimeMs: 1_000 };
		const gate = createViewerChangeGate("/sessions/a.jsonl", () => stamp);
		expect(gate.hasChanged()).toBe(true);
		// 这次读取失败（文件刚被删除），没有 commit。
		expect(gate.hasChanged()).toBe(true);
		gate.commit();
		expect(gate.hasChanged()).toBe(false);
	});

	it("拿不到 stat 时一律放行，把判断交给读取方", () => {
		const readStamp = vi.fn<(path: string) => { size: number; mtimeMs: number }>(() => {
			throw new Error("ENOENT");
		});
		const gate = createViewerChangeGate("/sessions/a.jsonl", readStamp);

		expect(gate.hasChanged()).toBe(true);
		// 读不到就不能记账；后面能读到时会当成「变了」。
		gate.commit();
		readStamp.mockReturnValue({ size: 100, mtimeMs: 1_000 });
		expect(gate.hasChanged()).toBe(true);
	});
});

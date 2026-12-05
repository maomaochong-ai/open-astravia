/**
 * 撤销 / 重做栈（纯逻辑）。
 *
 * 只撤销用户自己的操作：每条记录带着「这一步之后」的状态，执行前核对 frame 现在是否还是
 * 那个状态，不是（agent 在中间改过）就放弃这一条——这里断言的就是这套记账规则本身。
 */
import { describe, expect, it } from "vitest";
import {
	entryKind,
	fieldsOf,
	sameFields,
	UndoHistory,
	UNDO_LIMIT,
	type UndoEntry,
} from "../src/astravia-design/undo-history";

const fields = (x: number) => ({ x, y: 0, width: 100, height: 100 });

describe("UndoHistory", () => {
	it("记一步就能撤销一步，撤销后进重做栈", () => {
		const history = new UndoHistory();
		history.record({ type: "patch", kind: "move", changes: [{ id: "a", before: fields(0), after: fields(10) }] });
		expect(history.canUndo).toBe(true);
		expect(history.canRedo).toBe(false);

		history.markUndone();
		expect(history.canUndo).toBe(false);
		expect(history.canRedo).toBe(true);
		expect(history.redoTop && entryKind(history.redoTop)).toBe("move");

		history.markRedone();
		expect(history.canUndo).toBe(true);
		expect(history.canRedo).toBe(false);
	});

	it("新的操作让重做栈作废：撤销后再动一下，就不能再往前重做了", () => {
		const history = new UndoHistory();
		history.record({ type: "patch", kind: "move", changes: [{ id: "a", before: fields(0), after: fields(10) }] });
		history.markUndone();
		expect(history.canRedo).toBe(true);

		history.record({ type: "patch", kind: "resize", changes: [{ id: "a", before: fields(0), after: fields(20) }] });
		expect(history.canRedo).toBe(false);
	});

	it("冲突时丢掉栈顶那一条，两个栈都不留它", () => {
		const history = new UndoHistory();
		const entry: UndoEntry = { type: "patch", kind: "move", changes: [{ id: "a", before: fields(0), after: fields(10) }] };
		history.record(entry);
		history.dropUndoTop();
		expect(history.canUndo).toBe(false);
		expect(history.canRedo).toBe(false);
	});

	it("栈深有上限：超出后丢最老的一条", () => {
		const history = new UndoHistory();
		for (let index = 0; index < UNDO_LIMIT + 5; index += 1) {
			history.record({ type: "patch", kind: "move", changes: [{ id: `f${index}`, before: fields(0), after: fields(1) }] });
		}
		let count = 0;
		while (history.canUndo) {
			history.markUndone();
			count += 1;
		}
		expect(count).toBe(UNDO_LIMIT);
	});

	it("清空后两边都空", () => {
		const history = new UndoHistory();
		history.record({ type: "patch", kind: "move", changes: [{ id: "a", before: fields(0), after: fields(10) }] });
		history.markUndone();
		history.clear();
		expect(history.canUndo).toBe(false);
		expect(history.canRedo).toBe(false);
	});

	it("entryKind 区分「哪一类操作」，界面据此显示「撤销 xxx」", () => {
		expect(entryKind({ type: "patch", kind: "radius", changes: [] })).toBe("radius");
		expect(
			entryKind({ type: "create", id: "a", source: "", fields: fields(0) }),
		).toBe("create");
		expect(entryKind({ type: "delete", id: "a", source: "", fields: fields(0) })).toBe("delete");
		expect(entryKind({ type: "rename", id: "a", before: "旧", after: "新" })).toBe("rename");
	});

	it("字段快照：缺省的圆角 / 展开态写回去也是缺省，不会被写成 0", () => {
		const frame = { x: 1, y: 2, width: 3, height: 4 };
		const snapshot = fieldsOf(frame);
		expect(snapshot).toEqual({ x: 1, y: 2, width: 3, height: 4 });
		expect(sameFields(snapshot, fieldsOf({ ...frame, radius: 12 }))).toBe(false);
		expect(sameFields(fieldsOf({ ...frame, expanded: true }), fieldsOf(frame))).toBe(false);
	});
});

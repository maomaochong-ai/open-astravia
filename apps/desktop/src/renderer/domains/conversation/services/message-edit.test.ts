import type { PendingMessageEdit } from "@shared/store/atoms";
import { describe, expect, it, vi } from "vitest";
import { canEditUserMessage, isEditingUserMessage, messageEditMode, rewindForMessageEdit } from "./message-edit";

/**
 * 编辑一条用户消息有两种结局：最后一条就地替换，更早的一条必须分支。
 * 这条界线是硬约束——在更早的位置就地替换会静默删掉它之后的所有轮次。
 */
describe("消息编辑模式", () => {
	it("最后一条就地替换，更早的一条分支", () => {
		expect(messageEditMode(true)).toBe("replace");
		expect(messageEditMode(false)).toBe("branch");
	});

	it("更早的消息必须有 entryId 才能编辑，最后一条可以还没有", () => {
		expect(canEditUserMessage({ enabled: true, isLastUserMessage: false, entryId: "e1" })).toBe(true);
		expect(canEditUserMessage({ enabled: true, isLastUserMessage: false, entryId: undefined })).toBe(false);
		expect(canEditUserMessage({ enabled: true, isLastUserMessage: true, entryId: undefined })).toBe(true);
		expect(canEditUserMessage({ enabled: false, isLastUserMessage: true, entryId: "e1" })).toBe(false);
	});

	it("只有被编辑的那条显示为编辑中", () => {
		const branch: PendingMessageEdit = { entryId: "e1", mode: "branch" };
		expect(isEditingUserMessage(branch, "e1", false)).toBe(true);
		expect(isEditingUserMessage(branch, "e2", false)).toBe(false);
		// 乐观插入的最后一条还没有 entryId：按「替换最后一条」认。
		expect(isEditingUserMessage({ entryId: "e9", mode: "replace" }, undefined, true)).toBe(true);
		expect(isEditingUserMessage({ entryId: "e9", mode: "branch" }, undefined, true)).toBe(false);
		expect(isEditingUserMessage(null, "e1", true)).toBe(false);
	});

	it("分支模式调用 navigateForEdit，替换模式调用 replaceLastUserMessage", async () => {
		const api = { replaceLastUserMessage: vi.fn(), navigateForEdit: vi.fn() };

		await rewindForMessageEdit(api, "rt-1", { entryId: "e1", mode: "branch" });
		expect(api.navigateForEdit).toHaveBeenCalledWith("rt-1", "e1");
		expect(api.replaceLastUserMessage).not.toHaveBeenCalled();

		await rewindForMessageEdit(api, "rt-1", { entryId: "e2", mode: "replace" });
		expect(api.replaceLastUserMessage).toHaveBeenCalledWith("rt-1", "e2");
	});
});

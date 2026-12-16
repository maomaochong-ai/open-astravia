import { describe, expect, it } from "vitest";
import {
	activationLedgerForSession,
	createToolActivationLedger,
} from "../../src/features/tool-disclosure/activation-ledger.js";

/**
 * 按需加载的「已加载工具」要活过会话重开。
 *
 * 以前账本随会话初始化创建：关掉再打开，模型得为同一批工具重新检索一遍——用户看到的就是
 * 「重开对话又得重新加载」。这里锁两件事：同一会话复用同一份账本，不同会话互不串。
 */
describe("activationLedgerForSession", () => {
	it("同一会话 id 返回同一份账本，激活记录不会丢", () => {
		const first = activationLedgerForSession("session-reopen");
		first.activate("mcp_memory_bm_read");

		const second = activationLedgerForSession("session-reopen");

		expect(second).toBe(first);
		expect(second.read()).toEqual(["mcp_memory_bm_read"]);
	});

	it("不同会话各有一份", () => {
		const a = activationLedgerForSession("session-a");
		const b = activationLedgerForSession("session-b");
		a.activate("mcp_a");

		expect(b.read()).toEqual([]);
		expect(a).not.toBe(b);
	});

	it("新建的裸账本仍是干净的", () => {
		activationLedgerForSession("session-clean").activate("mcp_x");
		expect(createToolActivationLedger().read()).toEqual([]);
	});
});

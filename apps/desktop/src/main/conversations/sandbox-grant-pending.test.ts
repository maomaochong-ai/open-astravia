import type {
	CodingAgentSandboxAuthorizationDecision,
	CodingAgentSandboxAuthorizationFunctionRequest,
} from "@astravia/coding-agent/function-extensions";
import { describe, expect, it } from "vitest";
import { SandboxGrantPendingRegistry } from "./sandbox-grant-pending.js";

function request(requestId: string, sessionId = "s"): CodingAgentSandboxAuthorizationFunctionRequest {
	return {
		requestId,
		sessionId,
		title: "Sandbox",
		message: requestId,
		toolName: "write",
		capability: "file.write",
		target: "../x.txt",
		resolvedTarget: "/x.txt",
		sensitive: false,
	};
}

function registryWithLog() {
	const registry = new SandboxGrantPendingRegistry();
	const decided: Array<[string, CodingAgentSandboxAuthorizationDecision]> = [];
	const add = (id: string, sessionId?: string) =>
		registry.add({
			request: request(id, sessionId),
			finish: (decision) => {
				decided.push([id, decision]);
				// 真实的收尾回调会再调用 remove；必须不重入、不重复收尾。
				registry.remove(id);
			},
		});
	return { registry, decided, add };
}

describe("SandboxGrantPendingRegistry", () => {
	it("按到达顺序列出待处理请求，答复后移出", () => {
		const { registry, decided, add } = registryWithLog();
		add("r1", "A");
		add("r2", "B");
		add("r3", "A");
		expect(registry.listRequests().map((item) => item.requestId)).toEqual(["r1", "r2", "r3"]);

		expect(registry.settle("r2", "allow_once")).toBe(true);
		expect(registry.listRequests().map((item) => item.requestId)).toEqual(["r1", "r3"]);
		expect(decided).toEqual([["r2", "allow_once"]]);
	});

	it("重复答复或答复不存在的请求不会再次收尾", () => {
		const { registry, decided, add } = registryWithLog();
		add("r1");
		registry.settle("r1", "deny");
		expect(registry.settle("r1", "allow_session")).toBe(false);
		expect(registry.settle("missing", "deny")).toBe(false);
		expect(decided).toEqual([["r1", "deny"]]);
	});

	it("窗口销毁时全部按拒绝收尾并清空", () => {
		const { registry, decided, add } = registryWithLog();
		add("r1");
		add("r2");
		registry.cancelAll("deny");
		expect(decided).toEqual([
			["r1", "deny"],
			["r2", "deny"],
		]);
		expect(registry.listRequests()).toEqual([]);
	});
});

import type {
	CodingAgentSandboxAuthorizationDecision,
	CodingAgentSandboxAuthorizationFunctionRequest,
} from "@astravia/coding-agent/function-extensions";
import type { SandboxPermissionDrawerState } from "@shared/store/atoms";
import { describe, expect, it } from "vitest";
import { type SandboxGrantResolvedEvent, syncSandboxPermissionDrawers } from "./sandbox-permission-drawers";

function request(
	requestId: string,
	sessionId: string,
	sensitive = false,
): CodingAgentSandboxAuthorizationFunctionRequest {
	return {
		requestId,
		sessionId,
		title: "Sandbox",
		message: requestId,
		toolName: "write",
		capability: "file.write",
		target: `../${requestId}.txt`,
		resolvedTarget: `/${requestId}.txt`,
		sensitive,
	};
}

/** 模拟主进程：推送新请求、推送已解决事件、按需返回待处理快照。 */
function harness(snapshot: Promise<readonly CodingAgentSandboxAuthorizationFunctionRequest[]> = Promise.resolve([])) {
	let pushRequest: (request: CodingAgentSandboxAuthorizationFunctionRequest) => void = () => undefined;
	let pushResolved: (event: SandboxGrantResolvedEvent) => void = () => undefined;
	let drawers: Record<string, SandboxPermissionDrawerState> = {};
	const responses: Array<[string, CodingAgentSandboxAuthorizationDecision]> = [];
	const errors: unknown[] = [];
	const stop = syncSandboxPermissionDrawers({
		source: {
			onRequest: (handler) => {
				pushRequest = handler;
				return () => {
					pushRequest = () => undefined;
				};
			},
			onResolved: (handler) => {
				pushResolved = handler;
				return () => {
					pushResolved = () => undefined;
				};
			},
			listPending: () => snapshot,
		},
		formatPrompt: (item) => ({ title: item.title, message: item.message }),
		respond: (requestId, decision) => responses.push([requestId, decision]),
		apply: (next) => {
			drawers = next;
		},
		onError: (error) => errors.push(error),
	});
	const shown = () =>
		Object.fromEntries(Object.entries(drawers).map(([session, drawer]) => [session, drawer.requestId]));
	return {
		push: (item: CodingAgentSandboxAuthorizationFunctionRequest) => pushRequest(item),
		resolve: (item: CodingAgentSandboxAuthorizationFunctionRequest) =>
			pushResolved({ requestId: item.requestId, sessionId: item.sessionId }),
		drawers: () => drawers,
		shown,
		responses,
		errors,
		stop,
	};
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("syncSandboxPermissionDrawers", () => {
	it("不同会话各自显示自己的抽屉，同一会话按到达顺序排队", async () => {
		const host = harness();
		await settle();
		host.push(request("a1", "A"));
		host.push(request("b1", "B"));
		host.push(request("a2", "A"));
		expect(host.shown()).toEqual({ A: "a1", B: "b1" });

		host.resolve(request("a1", "A"));
		expect(host.shown()).toEqual({ A: "a2", B: "b1" });
		host.resolve(request("a2", "A"));
		host.resolve(request("b1", "B"));
		expect(host.shown()).toEqual({});
	});

	it("抽屉的按钮把对应决定回给主进程；敏感请求没有「本会话允许」", async () => {
		const host = harness();
		await settle();
		host.push(request("plain", "A"));
		host.push(request("secret", "B", true));

		host.drawers().A?.onAllowSession?.();
		host.drawers().A?.onCancel();
		host.drawers().B?.onConfirm();
		expect(host.responses).toEqual([
			["plain", "allow_session"],
			["plain", "deny"],
			["secret", "allow_once"],
		]);
		expect(host.drawers().B?.onAllowSession).toBeUndefined();
	});

	it("窗口重载后用快照恢复待处理请求，快照返回前已解决的不会复活", async () => {
		let deliver: (items: readonly CodingAgentSandboxAuthorizationFunctionRequest[]) => void = () => undefined;
		const host = harness(
			new Promise((resolve) => {
				deliver = resolve;
			}),
		);
		host.push(request("live", "C"));
		host.resolve(request("old", "A"));

		deliver([request("old", "A"), request("waiting", "B")]);
		await settle();
		expect(host.shown()).toEqual({ B: "waiting", C: "live" });
	});

	it("快照读取失败时报错，已收到的请求照常显示", async () => {
		const host = harness(Promise.reject(new Error("ipc down")));
		host.push(request("a1", "A"));
		await settle();
		expect(host.errors.map(String)).toEqual(["Error: ipc down"]);
		expect(host.shown()).toEqual({ A: "a1" });
	});

	it("停止同步后不再更新抽屉", async () => {
		const host = harness();
		await settle();
		host.push(request("a1", "A"));
		host.stop();
		host.push(request("b1", "B"));
		expect(host.shown()).toEqual({ A: "a1" });
	});
});

import type {
	CodingAgentSandboxAuthorizationDecision,
	CodingAgentSandboxAuthorizationFunctionRequest,
} from "@astravia/coding-agent/function-extensions";

export interface PendingSandboxGrant {
	readonly request: CodingAgentSandboxAuthorizationFunctionRequest;
	/** 结束这次等待：resolve agent、清理界面与等待标记；重复调用由注册表挡住。 */
	readonly finish: (decision: CodingAgentSandboxAuthorizationDecision) => void;
}

/** 仍在等用户确认的沙箱权限请求；按到达顺序保存，供快照恢复与多会话同时展示。 */
export class SandboxGrantPendingRegistry {
	private readonly pending = new Map<string, PendingSandboxGrant>();

	add(entry: PendingSandboxGrant): void {
		this.pending.set(entry.request.requestId, entry);
	}

	/** 先摘掉条目再收尾，收尾回调里再调用 remove 不会重入。 */
	settle(requestId: string, decision: CodingAgentSandboxAuthorizationDecision): boolean {
		const entry = this.pending.get(requestId);
		if (!entry) return false;
		this.pending.delete(requestId);
		entry.finish(decision);
		return true;
	}

	remove(requestId: string): void {
		this.pending.delete(requestId);
	}

	listRequests(): CodingAgentSandboxAuthorizationFunctionRequest[] {
		return [...this.pending.values()].map((entry) => entry.request);
	}

	cancelAll(decision: CodingAgentSandboxAuthorizationDecision): void {
		for (const requestId of [...this.pending.keys()]) {
			this.settle(requestId, decision);
		}
	}
}

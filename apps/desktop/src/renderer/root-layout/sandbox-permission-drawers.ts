import type {
	CodingAgentSandboxAuthorizationDecision,
	CodingAgentSandboxAuthorizationFunctionRequest,
} from "@astravia/coding-agent/function-extensions";
import type { SandboxPermissionDrawerState } from "@shared/store/atoms";
import type { SandboxGrantPrompt } from "./sandbox-grant-prompt";

export interface SandboxGrantResolvedEvent {
	readonly requestId: string;
	readonly sessionId: string;
}

export interface SandboxGrantDrawerSource {
	onRequest(handler: (request: CodingAgentSandboxAuthorizationFunctionRequest) => void): () => void;
	onResolved(handler: (event: SandboxGrantResolvedEvent) => void): () => void;
	listPending(): Promise<readonly CodingAgentSandboxAuthorizationFunctionRequest[]>;
}

export interface SandboxGrantDrawerSyncOptions {
	readonly source: SandboxGrantDrawerSource;
	readonly formatPrompt: (request: CodingAgentSandboxAuthorizationFunctionRequest) => SandboxGrantPrompt;
	readonly respond: (requestId: string, decision: CodingAgentSandboxAuthorizationDecision) => void;
	readonly apply: (drawers: Record<string, SandboxPermissionDrawerState>) => void;
	readonly onError: (error: unknown) => void;
}

const createDrawer = (
	request: CodingAgentSandboxAuthorizationFunctionRequest,
	options: SandboxGrantDrawerSyncOptions,
): SandboxPermissionDrawerState => {
	const prompt = options.formatPrompt(request);
	return {
		requestId: request.requestId,
		runtimeId: request.sessionId,
		title: prompt.title,
		message: prompt.message,
		sensitive: request.sensitive,
		onConfirm: () => options.respond(request.requestId, "allow_once"),
		onCancel: () => options.respond(request.requestId, "deny"),
		onAllowSession: request.sensitive ? undefined : () => options.respond(request.requestId, "allow_session"),
	};
};

/**
 * 把主进程的待处理沙箱授权同步成「按会话独立」的审批抽屉状态。
 *
 * 主进程按请求到达顺序保存所有待确认请求；这里为每个会话只取最早一条展示，
 * 不同会话互不阻塞，同一会话内 FIFO 等待前一条处理完。请求结束（用户答复、
 * 中断或窗口重载后的快照收敛）都以主进程的已解决事件和快照为准，避免抽屉滞留。
 */
export function syncSandboxPermissionDrawers(options: SandboxGrantDrawerSyncOptions): () => void {
	const { source, apply, onError } = options;
	let active = true;
	const pending = new Map<string, CodingAgentSandboxAuthorizationFunctionRequest>();
	const drawers = new Map<string, SandboxPermissionDrawerState>();
	const resolvedRequestIds = new Set<string>();

	const emit = (): void => {
		const next: Record<string, SandboxPermissionDrawerState> = {};
		for (const request of pending.values()) {
			if (next[request.sessionId]) continue;
			let drawer = drawers.get(request.requestId);
			if (!drawer) {
				drawer = createDrawer(request, options);
				drawers.set(request.requestId, drawer);
			}
			next[request.sessionId] = drawer;
		}
		for (const requestId of [...drawers.keys()]) {
			if (!pending.has(requestId)) drawers.delete(requestId);
		}
		apply(next);
	};

	const unsubscribeRequest = source.onRequest((request) => {
		if (!active || pending.has(request.requestId)) return;
		pending.set(request.requestId, request);
		emit();
	});
	const unsubscribeResolved = source.onResolved((event) => {
		resolvedRequestIds.add(event.requestId);
		if (!pending.delete(event.requestId)) return;
		emit();
	});

	void source
		.listPending()
		.then((snapshot) => {
			if (!active) return;
			const merged = new Map<string, CodingAgentSandboxAuthorizationFunctionRequest>();
			for (const request of snapshot) {
				if (!resolvedRequestIds.has(request.requestId)) merged.set(request.requestId, request);
			}
			for (const [requestId, request] of pending) {
				if (!merged.has(requestId) && !resolvedRequestIds.has(requestId)) merged.set(requestId, request);
			}
			pending.clear();
			for (const [requestId, request] of merged) pending.set(requestId, request);
			emit();
		})
		.catch((error: unknown) => {
			if (active) onError(error);
		});

	return () => {
		active = false;
		unsubscribeRequest();
		unsubscribeResolved();
	};
}

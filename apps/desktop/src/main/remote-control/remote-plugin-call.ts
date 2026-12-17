import { randomUUID } from "node:crypto";
import type { RemotePluginCallRequest } from "@astravia/remote-control";
import {
	isPluginRemoteCallMethod,
	PLUGIN_REMOTE_VIEW_CHANNELS,
	type PluginRemoteCallRequest,
	type PluginRemoteCallResult,
} from "../../shared/plugin-remote-views-ipc.js";
import { RemoteOperationError } from "./remote-error-mapping.js";

/** Same budget a plugin App Action gets before the desktop gives up on the renderer. */
const CALL_TIMEOUT_MS = 30_000;
const MAX_ERROR_MESSAGE_CHARS = 500;
/** Thrown by the plugin context when a permission is missing (`createPluginPermissionApi`). */
const PERMISSION_DENIED_PREFIX = "Plugin permission denied";

interface PendingCall {
	readonly resolve: (result: PluginRemoteCallResult) => void;
	readonly timer: ReturnType<typeof setTimeout>;
}

export interface RemotePluginCallBridgeOptions {
	/** Sends a request to the renderer; throws when the window is gone. */
	readonly send: (channel: string, request: PluginRemoteCallRequest) => void;
	readonly timeoutMs?: number;
}

/**
 * Carries a phone's `plugin.call` to the renderer, which runs it on the plugin's live
 * context so permissions, storage and quotas behave exactly as for the plugin on the desktop.
 */
export class RemotePluginCallBridge {
	private readonly pending = new Map<string, PendingCall>();
	private readonly timeoutMs: number;

	constructor(private readonly options: RemotePluginCallBridgeOptions) {
		this.timeoutMs = options.timeoutMs ?? CALL_TIMEOUT_MS;
	}

	/** Validates a phone's payload, runs it, and turns a failure into the protocol error the phone sees. */
	async call(payload: unknown): Promise<{ result: unknown }> {
		const request = readCallRequest(payload);
		const outcome = await this.dispatch(request);
		if (outcome.ok) return { result: outcome.value };
		if (outcome.code === "inactive") {
			throw new RemoteOperationError("busy", "The plugin is not active on the desktop", true);
		}
		const message = outcome.message.slice(0, MAX_ERROR_MESSAGE_CHARS);
		throw new RemoteOperationError(
			outcome.message.startsWith(PERMISSION_DENIED_PREFIX) ? "forbidden" : "internal_error",
			message,
		);
	}

	/** The renderer's answer to a request sent through `send`. */
	respond(requestId: string, result: PluginRemoteCallResult): void {
		const pending = this.pending.get(requestId);
		if (!pending) return;
		this.pending.delete(requestId);
		clearTimeout(pending.timer);
		pending.resolve(result);
	}

	dispose(): void {
		for (const [requestId, pending] of this.pending) {
			this.pending.delete(requestId);
			clearTimeout(pending.timer);
			pending.resolve({ ok: false, code: "inactive", message: "Desktop is shutting down" });
		}
	}

	private dispatch(request: Omit<PluginRemoteCallRequest, "requestId">): Promise<PluginRemoteCallResult> {
		return new Promise((resolve, reject) => {
			const requestId = randomUUID();
			const timer = setTimeout(() => {
				this.pending.delete(requestId);
				reject(new RemoteOperationError("request_timeout", "The plugin did not answer in time", true));
			}, this.timeoutMs);
			this.pending.set(requestId, { resolve, timer });
			try {
				this.options.send(PLUGIN_REMOTE_VIEW_CHANNELS.CALL_REQUEST, { requestId, ...request });
			} catch {
				this.pending.delete(requestId);
				clearTimeout(timer);
				resolve({ ok: false, code: "inactive", message: "The desktop window is not available" });
			}
		});
	}
}

function readCallRequest(payload: unknown): Omit<PluginRemoteCallRequest, "requestId"> {
	const record: Partial<Record<keyof RemotePluginCallRequest, unknown>> =
		typeof payload === "object" && payload !== null && !Array.isArray(payload) ? payload : {};
	if (typeof record.pluginId !== "string" || !record.pluginId) {
		throw new RemoteOperationError("invalid_frame", "pluginId is required");
	}
	if (!isPluginRemoteCallMethod(record.method)) {
		throw new RemoteOperationError("invalid_frame", "Method is not available on the phone");
	}
	if (!Array.isArray(record.args)) throw new RemoteOperationError("invalid_frame", "args must be an array");
	return { pluginId: record.pluginId, method: record.method, args: record.args };
}

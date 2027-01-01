import type { SwarmSessionDocument } from "@astravia/agent-swarm";
import type { IpcRenderer } from "electron";
import type { DesktopApi } from "../api.js";

const SESSION_UPDATED_EVENT = "astravia:agent-swarm:session-updated";

type SessionUpdatedHandler = (session: SwarmSessionDocument) => void;

/**
 * 每个 ipcRenderer 只挂一个事件监听器，再按 subscriptionId 分发给订阅者。
 * 多个组件同时订阅同一事件时不会叠加 listener，也不会触发 MaxListenersExceededWarning。
 */
class SwarmSessionDispatcher {
	private readonly handlers = new Map<string, SessionUpdatedHandler>();
	private listening = false;
	private readonly listener = (_event: unknown, subId: unknown, session: unknown): void => {
		if (typeof subId !== "string" || typeof session !== "object" || session === null) return;
		this.handlers.get(subId)?.(session as SwarmSessionDocument);
	};

	constructor(private readonly ipc: IpcRenderer) {}

	add(subscriptionId: string, handler: SessionUpdatedHandler): () => void {
		this.handlers.set(subscriptionId, handler);
		if (!this.listening) {
			this.ipc.on(SESSION_UPDATED_EVENT, this.listener);
			this.listening = true;
		}
		let disposed = false;
		return () => {
			if (disposed) return;
			disposed = true;
			if (this.handlers.get(subscriptionId) === handler) this.handlers.delete(subscriptionId);
			if (this.handlers.size === 0 && this.listening) {
				this.ipc.removeListener(SESSION_UPDATED_EVENT, this.listener);
				this.listening = false;
			}
			void this.ipc.invoke("astravia:agent-swarm:unsubscribe", subscriptionId).catch(() => undefined);
		};
	}
}

const dispatchers = new WeakMap<IpcRenderer, SwarmSessionDispatcher>();

function dispatcherFor(ipc: IpcRenderer): SwarmSessionDispatcher {
	let dispatcher = dispatchers.get(ipc);
	if (!dispatcher) {
		dispatcher = new SwarmSessionDispatcher(ipc);
		dispatchers.set(ipc, dispatcher);
	}
	return dispatcher;
}

export function createAgentSwarmApi(ipc: IpcRenderer): Pick<DesktopApi, "agentSwarm"> {
	const dispatcher = dispatcherFor(ipc);
	return {
		agentSwarm: {
			create: (input) => ipc.invoke("astravia:agent-swarm:create", input),
			list: () => ipc.invoke("astravia:agent-swarm:list"),
			findByCoordinator: (sessionId) => ipc.invoke("astravia:agent-swarm:find-by-coordinator", sessionId),
			listSidebar: () => ipc.invoke("astravia:agent-swarm:list-sidebar"),
			get: (id) => ipc.invoke("astravia:agent-swarm:get", id),
			send: (id, input) => ipc.invoke("astravia:agent-swarm:send", id, input),
			subscribe: async (id, handler) => {
				const subscriptionId: unknown = await ipc.invoke("astravia:agent-swarm:subscribe", id);
				if (typeof subscriptionId !== "string") throw new Error("Invalid swarm subscription id");
				return dispatcher.add(subscriptionId, handler);
			},
			subscribeCoordinator: async (coordinatorSessionId, handler) => {
				const subscriptionId: unknown = await ipc.invoke(
					"astravia:agent-swarm:subscribe-coordinator",
					coordinatorSessionId,
				);
				if (typeof subscriptionId !== "string") throw new Error("Invalid swarm subscription id");
				return dispatcher.add(subscriptionId, handler);
			},
			delete: (id) => ipc.invoke("astravia:agent-swarm:delete", id),
			abort: (id) => ipc.invoke("astravia:agent-swarm:abort", id),
			pause: (id) => ipc.invoke("astravia:agent-swarm:pause", id),
			resume: (id) => ipc.invoke("astravia:agent-swarm:resume", id),
			land: (id, worker) => ipc.invoke("astravia:agent-swarm:land", id, worker),
			undoLand: (id, landingId) => ipc.invoke("astravia:agent-swarm:undo-land", id, landingId),
			restoreDiscard: (id, landingId) => ipc.invoke("astravia:agent-swarm:restore-discard", id, landingId),
			removeWorker: (id, worker, changes) => ipc.invoke("astravia:agent-swarm:remove-worker", id, worker, changes),
			messageWorker: (id, worker, text) => ipc.invoke("astravia:agent-swarm:message-worker", id, worker, text),
			end: (id, summary, choice) => ipc.invoke("astravia:agent-swarm:end", id, summary, choice),
			resumeAfterRestart: (id, decision) => ipc.invoke("astravia:agent-swarm:resume-after-restart", id, decision),
			listEarlier: (coordinatorSessionId, excludeSwarmId) =>
				ipc.invoke("astravia:agent-swarm:list-earlier", coordinatorSessionId, excludeSwarmId),
			available: (sessionId) => ipc.invoke("astravia:agent-swarm:available", sessionId),
			resolveWorkerRecordPath: (id, worker) => ipc.invoke("astravia:agent-swarm:resolve-worker-record", id, worker),
			postBoard: (id, input) => ipc.invoke("astravia:agent-swarm:post-board", id, input),
		},
	};
}

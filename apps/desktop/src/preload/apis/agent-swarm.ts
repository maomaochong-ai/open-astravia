import type { SwarmSessionDocument } from "@astravia/agent-swarm";
import type { IpcRenderer } from "electron";
import type { DesktopApi } from "../api.js";

const SESSION_UPDATED_EVENT = "astravia:agent-swarm:session-updated";

export function createAgentSwarmApi(ipc: IpcRenderer): Pick<DesktopApi, "agentSwarm"> {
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
				const listener = (_event: unknown, subId: unknown, session: unknown): void => {
					if (subId === subscriptionId && typeof session === "object" && session !== null) {
						handler(session as SwarmSessionDocument);
					}
				};
				ipc.on(SESSION_UPDATED_EVENT, listener);
				return () => {
					ipc.removeListener(SESSION_UPDATED_EVENT, listener);
					void ipc.invoke("astravia:agent-swarm:unsubscribe", subscriptionId);
				};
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

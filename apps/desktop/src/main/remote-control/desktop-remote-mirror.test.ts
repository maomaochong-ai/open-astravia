import type { Message } from "@astravia/ai";
import { CODING_AGENT_WORK_STOP_ALL } from "@astravia/coding-agent/session-extensions";
import type { RemoteEventName, RemoteRequest } from "@astravia/remote-control";
import type {
	HistoryEntry,
	PromptAttachmentRef,
	PromptRequest,
	SessionEvent,
	SessionStateSnapshot,
	SettingsPatch,
} from "@astravia/runtime-core";
import { describe, expect, it } from "vitest";
import type { DesktopSessionHistoryInfo } from "../../shared/session-access.js";
import type { SharedSpaceData } from "../../shared/spaces-ipc.js";
import type { DesktopConversationSession } from "../conversations/desktop-conversation-service.js";
import { DesktopUserQuestionBroker } from "../conversations/user-question-broker.js";
import { DesktopRemoteMirror, type RemoteMirrorRuntime } from "./desktop-remote-mirror.js";
import { RemoteOperationError } from "./remote-error-mapping.js";
import { createSwarmHost, swarmDocument, swarmPost, swarmTask, swarmWorker } from "./remote-swarm.testing.js";
import type { RemoteSwarmHost } from "./remote-swarm-requests.js";
import { keyForPath } from "./remote-transcript.js";

interface Emitted {
	readonly name: RemoteEventName;
	readonly payload?: unknown;
	readonly sessionId?: string;
}

interface EmittedTo extends Emitted {
	readonly deviceId: string;
}

const CONVERSATION_CWD = "/home/me/.astravia/conversation";
const PROJECT_CWD = "/home/me/project";
const CONVERSATION_PATH = `${CONVERSATION_CWD}/.astravia/sessions/chat.jsonl`;
const PROJECT_PATH = `${PROJECT_CWD}/.astravia/sessions/work.jsonl`;

class FakeRuntime implements RemoteMirrorRuntime {
	readonly handlers = new Map<string, Set<(event: SessionEvent) => void>>();
	readonly runningHandlers = new Set<(path: string, running: boolean, sessionId?: string) => void>();
	readonly messages = new Map<string, Message[]>();
	readonly paths = new Map<string, string>();
	readonly streaming = new Set<string>();
	readonly aborted: string[] = [];
	readonly extensionCalls: Array<{ sessionId: string; extensionId: unknown; input: unknown }> = [];
	readonly files = new Map<string, HistoryEntry[]>();
	readonly running = new Set<string>();
	readonly settings: Array<{ sessionId: string; patch: SettingsPatch }> = [];
	model = { provider: "anthropic", id: "claude-fable-5-1", name: "Claude Fable 5.1" };
	thinkingLevel = "off";

	getState(sessionId: string): SessionStateSnapshot {
		if (this.disposed.has(sessionId)) throw new Error(`Session not found: ${sessionId}`);
		return {
			sessionId,
			thinkingLevel: this.thinkingLevel,
			executionMode: "sandbox",
			isStreaming: this.streaming.has(sessionId),
			messageCount: this.messages.get(sessionId)?.length ?? 0,
			contextPercent: 12,
			contextWindow: 200_000,
			activeToolNames: [],
			model: this.model as unknown as SessionStateSnapshot["model"],
		};
	}
	subscribe(sessionId: string, handler: (event: SessionEvent) => void): () => void {
		const set = this.handlers.get(sessionId) ?? new Set();
		set.add(handler);
		this.handlers.set(sessionId, set);
		return () => set.delete(handler);
	}
	emit(sessionId: string, event: Partial<SessionEvent> & { type: string }): void {
		for (const handler of this.handlers.get(sessionId) ?? []) handler({ sessionId, ...event } as SessionEvent);
	}
	getMessages(sessionId: string): Message[] {
		return this.messages.get(sessionId) ?? [];
	}
	getFullHistory(sessionId: string): HistoryEntry[] {
		return this.getMessages(sessionId).map((message) => ({ type: "message", message }) as HistoryEntry);
	}
	readSessionHistoryFromFile(path: string): { history: HistoryEntry[] } {
		return { history: this.files.get(path) ?? [] };
	}
	async readSessionHistoryFromFileAsync(path: string): Promise<{ history: HistoryEntry[] }> {
		return { history: this.files.get(path) ?? [] };
	}
	getRunningSessionPaths(): string[] {
		return [...this.running];
	}
	onRunningChanged(handler: (path: string, running: boolean, sessionId?: string) => void): () => void {
		this.runningHandlers.add(handler);
		return () => this.runningHandlers.delete(handler);
	}
	readonly disposedHandlers = new Set<(sessionId: string) => void>();
	readonly disposed = new Set<string>();
	onSessionDisposed(handler: (sessionId: string) => void): () => void {
		this.disposedHandlers.add(handler);
		return () => this.disposedHandlers.delete(handler);
	}
	/** Closes a session the way the desktop's idle reclaim does: subscriptions end without an event. */
	dispose(sessionId: string): void {
		this.disposed.add(sessionId);
		this.handlers.delete(sessionId);
		for (const handler of this.disposedHandlers) handler(sessionId);
	}
	setRunning(path: string, sessionId: string, running: boolean): void {
		if (running) this.running.add(path);
		else this.running.delete(path);
		for (const handler of this.runningHandlers) handler(path, running, sessionId);
	}
	getSessionPath(sessionId: string): string | undefined {
		return this.paths.get(sessionId);
	}
	async abort(sessionId: string): Promise<void> {
		this.aborted.push(sessionId);
	}
	hasSessionExtension(_sessionId: string, extensionId: unknown): boolean {
		return extensionId === CODING_AGENT_WORK_STOP_ALL;
	}
	async invokeSessionExtension(sessionId: string, extensionId: unknown, input: unknown): Promise<void> {
		this.extensionCalls.push({ sessionId, extensionId, input });
	}
	readSessionAvailableModels() {
		return [
			{
				provider: "anthropic",
				id: "claude-fable-5-1",
				name: "Claude Fable 5.1",
				api: "anthropic-messages",
				reasoning: true,
				input: ["text", "image"],
			},
			{
				provider: "zai",
				id: "glm-5",
				name: "GLM 5",
				api: "zai-openai-completions",
				reasoning: true,
				input: ["text"],
			},
			{ provider: "local", id: "tiny", name: "", api: "openai-completions", reasoning: false, input: ["text"] },
		] as never;
	}
	async updateSettings(sessionId: string, patch: SettingsPatch): Promise<void> {
		this.settings.push({ sessionId, patch });
		if (patch.modelKey) {
			const [provider, id] = patch.modelKey.split("/");
			this.model = { provider: provider ?? "", id: id ?? "", name: id ?? "" };
		}
		if (patch.thinkingLevel) this.thinkingLevel = patch.thinkingLevel;
	}
}

function harness(initialSpaces?: SharedSpaceData, options: { failAssign?: boolean; swarm?: RemoteSwarmHost } = {}) {
	let spaceData = initialSpaces;
	const spaceListeners = new Set<() => void>();
	const runtime = new FakeRuntime();
	const broker = new DesktopUserQuestionBroker();
	const emitted: Emitted[] = [];
	const emittedTo: EmittedTo[] = [];
	const prompts: Array<{
		sessionId: string;
		text: string;
		attachments?: PromptAttachmentRef[];
		promptRef?: PromptRequest["promptRef"];
	}> = [];
	const uploads: Array<{ sessionKey: string; kind: string; name: string; bytes: number }> = [];
	const sessionIds = new Map<string, string>([
		[CONVERSATION_PATH, "rt-chat"],
		[PROJECT_PATH, "rt-work"],
	]);
	for (const [path, id] of sessionIds) runtime.paths.set(id, path);
	const names = new Map<string, string>();
	const deleted = new Set<string>();
	const pins = new Map<string, number>();
	const pinListeners = new Set<() => void>();
	const catalogListeners = new Set<() => void>();
	const entries = (cwd: string): DesktopSessionHistoryInfo[] =>
		listedEntries(cwd)
			.filter((entry) => !deleted.has(entry.path))
			.map((entry) => (names.has(entry.path) ? { ...entry, name: names.get(entry.path) } : entry));
	const listedEntries = (cwd: string): DesktopSessionHistoryInfo[] =>
		cwd === CONVERSATION_CWD
			? [
					{
						id: "chat",
						path: CONVERSATION_PATH,
						// Each conversation session runs in its own workspace under the root.
						cwd: `${CONVERSATION_CWD}/chat`,
						name: "整理周报",
						firstMessage: "帮我整理周报",
						modifiedAt: 200,
						lastMessagePreview: "已完成",
						access: { readHistory: true, resume: true, rename: true, delete: true },
					},
				]
			: cwd === PROJECT_CWD
				? [
						{
							id: "work",
							path: PROJECT_PATH,
							cwd: PROJECT_CWD,
							firstMessage: "修复登录页 bug",
							modifiedAt: 100,
							access: { readHistory: true, resume: true, rename: true, delete: true },
						},
					]
				: [];
	const open = async (path: string): Promise<DesktopConversationSession> => {
		const sessionId = sessionIds.get(path) ?? "rt-new";
		runtime.disposed.delete(sessionId);
		return {
			sessionId,
			sessionPath: path,
			cwd: path.startsWith(PROJECT_CWD) ? PROJECT_CWD : CONVERSATION_CWD,
			listCwd: path.startsWith(PROJECT_CWD) ? PROJECT_CWD : CONVERSATION_CWD,
			source: "interactive",
		};
	};
	const createdProjects: Array<{ cwd: string; name: string }> = [];
	const assignedProjects: Array<{ path: string; spaceId: string }> = [];
	const skillScopes: Array<string | undefined> = [];
	const fileCalls: Array<{ method: string; cwd: string; payload: unknown }> = [];
	const mirror = new DesktopRemoteMirror({
		runtime,
		conversations: {
			listSessions: async (cwd) => entries(cwd),
			openSession: open,
			createSession: async (config) => {
				const path = `${config?.cwd ?? CONVERSATION_CWD}/.astravia/sessions/new.jsonl`;
				runtime.paths.set("rt-new", path);
				return open(path);
			},
			promptInteractiveSession: async (sessionId, prompt) => {
				prompts.push({
					sessionId,
					text: prompt.text,
					...(prompt.attachments ? { attachments: prompt.attachments } : {}),
					...(prompt.promptRef ? { promptRef: prompt.promptRef } : {}),
				});
				return { status: "completed" } as never;
			},
		},
		questions: broker,
		listProjects: async () => [{ cwd: PROJECT_CWD, name: "project" }, ...createdProjects],
		createProject: async (name) => {
			if (name === "project") return { status: "exists" };
			const path = `/code/${name}`;
			createdProjects.push({ cwd: path, name });
			return { status: "created", project: { path, name } };
		},
		listSkills: async (cwd) => {
			skillScopes.push(cwd);
			return [{ name: "pdf", description: "PDF", type: "skill", source: "builtin" }];
		},
		conversationCwd: CONVERSATION_CWD,
		conversationLabel: "对话",
		isConversationCwd: (cwd) => cwd.startsWith(CONVERSATION_CWD),
		emitTo: async (deviceId, name, payload, sessionId) => {
			emittedTo.push({ deviceId, name, payload, sessionId });
		},
		emit: async (name, payload, sessionId) => {
			emitted.push({ name, payload, sessionId });
		},
		deviceStatus: () => ({ deviceName: "MacBook", lanEndpoints: [], relayEnabled: true, runningSessionCount: 0 }),
		saveUpload: async (sessionKey, upload) => {
			uploads.push({ sessionKey, kind: upload.kind, name: upload.name, bytes: upload.bytes.byteLength });
			return `/uploads/${uploads.length}/${upload.name}`;
		},
		files: {
			list: async (cwd, payload) => {
				fileCalls.push({ method: "list", cwd, payload });
				return { path: "", entries: [] };
			},
			stat: async (cwd, payload) => {
				fileCalls.push({ method: "stat", cwd, payload });
				throw new RemoteOperationError("forbidden", "no");
			},
			read: async (cwd, payload) => {
				fileCalls.push({ method: "read", cwd, payload });
				return { data: "", offset: 0, totalSize: 0, modifiedAt: 1, mimeType: "text/plain" };
			},
		},
		sessionCommands: {
			rename: async (path, name) => void names.set(path, name),
			delete: async (path) => void deleted.add(path),
		},
		pins: {
			list: () => pins,
			set: (path, pinned) => {
				if (pinned) pins.set(path, pins.size + 1);
				else pins.delete(path);
				for (const listener of pinListeners) listener();
			},
			onChanged: (listener) => {
				pinListeners.add(listener);
				return () => pinListeners.delete(listener);
			},
		},
		onCatalogChanged: (listener) => {
			catalogListeners.add(listener);
			return () => catalogListeners.delete(listener);
		},
		...(initialSpaces
			? {
					spaces: {
						read: async () => spaceData ?? initialSpaces,
						assignConversation: async (path: string, spaceId: string) => {
							if (options.failAssign) throw new Error("disk full");
							const current = spaceData ?? initialSpaces;
							spaceData = { ...current, conversations: { ...current.conversations, [path]: spaceId } };
						},
						assignProject: async (path: string, spaceId: string) => {
							if (options.failAssign) throw new Error("disk full");
							assignedProjects.push({ path, spaceId });
							const current = spaceData ?? initialSpaces;
							spaceData = { ...current, projects: { ...current.projects, [path]: spaceId } };
						},
						onChanged: (listener: () => void) => {
							spaceListeners.add(listener);
							return () => spaceListeners.delete(listener);
						},
					},
				}
			: {}),
		...(options.swarm ? { swarm: options.swarm } : {}),
		coalesceMs: 5,
		swarmCoalesceMs: 5,
		listRefreshMs: 5,
	});
	const request = (method: RemoteRequest["method"], payload?: unknown, sessionId?: string, deviceId?: string) =>
		mirror.handleRequest({ type: "request", requestId: "r", method, payload, sessionId }, deviceId);
	const changeCatalog = () => {
		for (const listener of catalogListeners) listener();
	};
	return {
		runtime,
		broker,
		emitted,
		emittedTo,
		prompts,
		uploads,
		mirror,
		request,
		names,
		deleted,
		pins,
		changeCatalog,
		changeSpaces: (next: SharedSpaceData) => {
			spaceData = next;
			for (const listener of spaceListeners) listener();
		},
		assignedProjects,
		skillScopes,
		fileCalls,
	};
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 15));

describe("DesktopRemoteMirror", () => {
	it("lists sessions across the conversation root and every project with opaque ids", async () => {
		const { mirror, request, runtime } = harness();
		await mirror.start();
		runtime.running.add(PROJECT_PATH);
		const result = (await request("session.list")) as { sessions: Array<Record<string, unknown>> };
		expect(
			result.sessions.map((session) => [session.id, session.title, session.projectName, session.status]),
		).toEqual([
			[keyForPath(CONVERSATION_PATH), "整理周报", "对话", "idle"],
			[keyForPath(PROJECT_PATH), "修复登录页 bug", "project", "running"],
		]);
		expect(JSON.stringify(result)).not.toContain(".jsonl");
		const projects = (await request("project.list")) as { projects: Array<Record<string, unknown>> };
		expect(projects.projects.map((project) => [project.name, project.kind, project.sessionCount])).toEqual([
			["对话", "conversation", 1],
			["project", "project", 1],
		]);
		mirror.stop();
	});

	it("keeps skills as text and echoes what the phone typed", async () => {
		const { mirror, request, emitted, prompts } = harness();
		await mirror.start();
		await request("session.list");
		const key = keyForPath(CONVERSATION_PATH);
		await request("session.open", undefined, key);

		await request("session.prompt", { text: '@skill:"pdf tools" 写周报' }, key);
		expect(prompts).toEqual([{ sessionId: "rt-chat", text: '@skill:"pdf tools" 写周报' }]);
		expect(emitted.find((event) => event.name === "session.message")?.payload).toMatchObject({
			kind: "user",
			text: '@skill:"pdf tools" 写周报',
		});
		mirror.stop();
	});

	it("lists skills scoped to a known project only, without needing a session", async () => {
		const { request, skillScopes } = harness();
		const result = (await request("skill.list", { cwd: PROJECT_CWD })) as { skills: Array<{ name: string }> };
		expect(result.skills.map((skill) => skill.name)).toEqual(["pdf"]);
		await request("skill.list", { cwd: "/etc" });
		await request("skill.list", { cwd: CONVERSATION_CWD });
		await request("skill.list");
		expect(skillScopes).toEqual([PROJECT_CWD, undefined, undefined, undefined]);
	});

	it("sends the first piece of a reply at once and batches the rest of each window", async () => {
		const { mirror, request, runtime, emitted } = harness();
		await mirror.start();
		await request("session.list");
		await request("session.open", undefined, keyForPath(CONVERSATION_PATH));
		const deltas = () =>
			emitted
				.filter((event) => (event.payload as { kind?: string }).kind === "assistant_delta")
				.map((event) => (event.payload as { text: string }).text);
		const say = (delta: string) =>
			runtime.emit("rt-chat", { channel: "assistant", type: "text_delta", contentIndex: 0, delta } as never);

		say("A");
		await Promise.resolve();
		expect(deltas()).toEqual(["A"]);
		say("B");
		say("C");
		await Promise.resolve();
		expect(deltas()).toEqual(["A"]);
		await flush();
		expect(deltas()).toEqual(["A", "BC"]);

		// After a quiet window the next piece is immediate again.
		await flush();
		say("D");
		await Promise.resolve();
		expect(deltas()).toEqual(["A", "BC", "D"]);
		mirror.stop();
	});

	it("lets the phone carry on in a session the desktop closed while idle", async () => {
		const { mirror, request, runtime, emitted, prompts } = harness();
		await mirror.start();
		await request("session.list");
		const key = keyForPath(CONVERSATION_PATH);
		await request("session.open", undefined, key);

		runtime.dispose("rt-chat");
		await request("session.list");
		await request("session.prompt", { text: "继续" }, key);
		expect(prompts).toEqual([{ sessionId: "rt-chat", text: "继续" }]);

		// The reopened session has the same id, so the phone only hears it through a new subscription.
		emitted.length = 0;
		runtime.emit("rt-chat", { type: "session.lifecycle", phase: "agent_end" } as never);
		expect(runtime.handlers.get("rt-chat")?.size).toBe(1);
		mirror.stop();
	});

	it("runs a phone-originated turn: echoes the prompt, streams coalesced text and tool phases, ends the turn", async () => {
		const { mirror, request, runtime, emitted, prompts } = harness();
		await mirror.start();
		await request("session.list");
		const key = keyForPath(CONVERSATION_PATH);

		const opened = (await request("session.open", undefined, key)) as { state: { status: string; model?: string } };
		expect(opened.state).toMatchObject({ status: "idle", model: "Claude Fable 5.1" });

		await request("session.prompt", { text: "继续" }, key);
		expect(prompts).toEqual([{ sessionId: "rt-chat", text: "继续" }]);
		expect(
			emitted.map((event) => [
				event.name,
				(event.payload as { kind?: string; status?: string }).kind ?? (event.payload as { status?: string }).status,
			]),
		).toEqual([
			["session.message", "user"],
			["session.state", "running"],
		]);
		emitted.length = 0;

		// The runtime now reports the turn; the user message must not be echoed twice.
		runtime.messages.set("rt-chat", [{ role: "user", content: "继续", timestamp: 5 } as Message]);
		runtime.emit("rt-chat", { type: "session.lifecycle", phase: "agent_start" } as never);
		runtime.emit("rt-chat", { channel: "assistant", type: "text_delta", contentIndex: 0, delta: "好" } as never);
		runtime.emit("rt-chat", { channel: "assistant", type: "text_delta", contentIndex: 0, delta: "的" } as never);
		runtime.emit("rt-chat", { channel: "assistant", type: "text_delta", contentIndex: 0, delta: "，" } as never);
		runtime.emit("rt-chat", {
			type: "tool.start",
			toolCallId: "t1",
			toolName: "web_search",
			args: { q: "x" },
		} as never);
		runtime.emit("rt-chat", {
			type: "tool.end",
			toolCallId: "t1",
			toolName: "web_search",
			isError: false,
			result: "ok",
			durationMs: 12,
		} as never);
		runtime.emit("rt-chat", {
			channel: "assistant",
			type: "text_delta",
			contentIndex: 0,
			delta: "完成了。",
		} as never);
		runtime.emit("rt-chat", { type: "session.lifecycle", phase: "agent_end" } as never);
		await flush();

		const names = emitted
			.filter((event) => event.name !== "session.list")
			.map((event) => `${event.name}:${JSON.stringify(event.payload)}`);
		expect(names.filter((name) => name.includes('"kind":"user"'))).toEqual([]);
		// The first piece goes out at once; what follows inside the window is batched.
		expect(names).toContain('session.message:{"kind":"assistant_delta","text":"好"}');
		expect(names).toContain('session.message:{"kind":"assistant_delta","text":"的，"}');
		expect(names).toContain(
			'session.tool:{"toolCallId":"t1","toolName":"web_search","phase":"started","args":"{\\"q\\":\\"x\\"}"}',
		);
		expect(names).toContain('session.message:{"kind":"assistant_delta","text":"完成了。"}');
		expect(names.some((name) => name.startsWith('session.message:{"kind":"turn_end"'))).toBe(true);
		expect(names.at(-1)).toBe('session.state:{"status":"completed"}');
		expect(emitted.filter((event) => event.name !== "session.list").every((event) => event.sessionId === key)).toBe(
			true,
		);
		mirror.stop();
	});

	it("replays a desktop-originated user message and relays questions both ways", async () => {
		const { mirror, request, runtime, emitted, broker } = harness();
		await mirror.start();
		await request("session.list");
		const key = keyForPath(PROJECT_PATH);

		// The desktop window starts a turn: the mirror follows it via running-changed.
		runtime.messages.set("rt-work", [{ role: "user", content: "把测试跑一遍", timestamp: 10 } as Message]);
		runtime.setRunning(PROJECT_PATH, "rt-work", true);
		await flush();
		runtime.emit("rt-work", { type: "session.lifecycle", phase: "agent_start" } as never);
		await flush();
		expect(
			emitted.some(
				(event) => event.name === "session.message" && (event.payload as { text?: string }).text === "把测试跑一遍",
			),
		).toBe(true);
		expect(emitted.some((event) => event.name === "session.list")).toBe(true);
		emitted.length = 0;

		broker.setInteractiveHandler(() => new Promise(() => undefined));
		const pending = broker.handle({
			requestId: "q1",
			sessionId: "rt-work",
			questions: [{ question: "覆盖旧文件？", header: "确认", options: [{ label: "是", description: "" }] }],
		});
		await flush();
		expect(emitted.map((event) => event.name)).toEqual(["session.input", "session.state"]);
		expect(emitted[1]?.payload).toMatchObject({ status: "waiting_input", pendingQuestion: { requestId: "q1" } });

		// The turn keeps reporting usage while it waits; that must not tell the phone the question is gone.
		runtime.emit("rt-work", { type: "usage.update", contextPercent: 40 } as never);
		await flush();
		expect(emitted[2]).toMatchObject({
			name: "session.state",
			payload: { status: "waiting_input", contextPercent: 40, pendingQuestion: { requestId: "q1" } },
		});
		emitted.splice(2);

		await request(
			"session.respond",
			{ requestId: "q1", cancelled: false, answers: [{ question: "覆盖旧文件？", answers: ["是"] }] },
			key,
		);
		await expect(pending).resolves.toEqual({
			cancelled: false,
			answers: [{ question: "覆盖旧文件？", answers: ["是"] }],
		});
		await flush();
		expect(emitted.map((event) => event.name)).toEqual([
			"session.input",
			"session.state",
			"session.input",
			"session.state",
		]);
		expect(emitted[2]?.payload).toEqual({ kind: "resolved", requestId: "q1" });
		expect(emitted[3]?.payload).not.toHaveProperty("pendingQuestion");

		await request("session.abort", undefined, key);
		expect(runtime.aborted).toEqual(["rt-work"]);
		mirror.stop();
	});

	it("hands a prompt the pictures and files the phone uploaded first, each upload used once", async () => {
		const { mirror, request, prompts, uploads } = harness();
		await mirror.start();
		await request("session.list");
		const key = keyForPath(CONVERSATION_PATH);
		const photo = (await request(
			"session.upload",
			{
				kind: "image",
				name: "photo.jpg",
				mimeType: "image/jpeg",
				data: Buffer.from("jpeg bytes").toString("base64"),
			},
			key,
		)) as { uploadId: string };
		const notes = (await request(
			"session.upload",
			{ kind: "file", name: "notes.txt", mimeType: "text/plain", data: Buffer.from("hello").toString("base64") },
			key,
		)) as { uploadId: string };
		expect(uploads).toEqual([
			{ sessionKey: key, kind: "image", name: "photo.jpg", bytes: 10 },
			{ sessionKey: key, kind: "file", name: "notes.txt", bytes: 5 },
		]);

		await request("session.prompt", { text: "看看这些", attachments: [photo.uploadId, notes.uploadId] }, key);
		expect(prompts).toEqual([
			{
				sessionId: "rt-chat",
				text: "看看这些",
				attachments: [
					{ kind: "image", path: "/uploads/1/photo.jpg" },
					{ kind: "file", path: "/uploads/2/notes.txt" },
				],
			},
		]);
		await expect(
			request("session.prompt", { text: "again", attachments: [photo.uploadId] }, key),
		).rejects.toMatchObject({ code: "not_found" });
		mirror.stop();
	});

	it("keeps an upload usable when the prompt is refused as busy, and gives it to only one prompt after that", async () => {
		const { mirror, request, prompts, runtime } = harness();
		await mirror.start();
		await request("session.list");
		const key = keyForPath(CONVERSATION_PATH);
		const { uploadId } = (await request(
			"session.upload",
			{ kind: "file", name: "notes.txt", mimeType: "text/plain", data: Buffer.from("hello").toString("base64") },
			key,
		)) as { uploadId: string };
		const send = () => request("session.prompt", { text: "看看这个", attachments: [uploadId] }, key);

		runtime.streaming.add("rt-chat");
		await expect(send()).rejects.toMatchObject({ code: "busy" });
		await expect(send()).rejects.toMatchObject({ code: "busy" });
		expect(prompts).toEqual([]);

		runtime.streaming.delete("rt-chat");
		const [first, second] = await Promise.allSettled([send(), send()]);
		expect(first).toMatchObject({ status: "fulfilled", value: { accepted: true } });
		expect(second).toMatchObject({ status: "rejected", reason: { code: "not_found" } });
		expect(prompts).toEqual([
			{
				sessionId: "rt-chat",
				text: "看看这个",
				attachments: [{ kind: "file", path: "/uploads/1/notes.txt" }],
			},
		]);
		mirror.stop();
	});

	it("refuses uploads that are empty, oversized, or used from another session", async () => {
		const { mirror, request } = harness();
		await mirror.start();
		await request("session.list");
		const chat = keyForPath(CONVERSATION_PATH);
		const work = keyForPath(PROJECT_PATH);
		await expect(request("session.upload", { kind: "file", name: "x", data: "" }, chat)).rejects.toMatchObject({
			code: "invalid_frame",
		});
		const huge = Buffer.alloc(800 * 1024).toString("base64");
		await expect(request("session.upload", { kind: "file", name: "x", data: huge }, chat)).rejects.toMatchObject({
			code: "invalid_frame",
		});
		const upload = (await request(
			"session.upload",
			{ kind: "file", name: "a.txt", mimeType: "text/plain", data: Buffer.from("a").toString("base64") },
			chat,
		)) as { uploadId: string };
		await expect(
			request("session.prompt", { text: "hi", attachments: [upload.uploadId] }, work),
		).rejects.toMatchObject({ code: "not_found" });
		mirror.stop();
	});

	it("lists models with the desktop's thinking menu and switches model and level", async () => {
		const { mirror, request, runtime } = harness();
		await mirror.start();
		await request("session.list");
		const key = keyForPath(CONVERSATION_PATH);
		const listed = (await request("model.list", undefined, key)) as { models: Array<Record<string, unknown>> };
		expect(listed.models.map((model) => [model.key, model.name, model.thinkingLevels, model.supportsImage])).toEqual([
			["anthropic/claude-fable-5-1", "Claude Fable 5.1", ["off", "low", "medium", "high"], true],
			["zai/glm-5", "GLM 5", ["none", "minimal", "low", "medium", "high", "max"], false],
			["local/tiny", "tiny", [], false],
		]);

		const configured = (await request("session.configure", { modelKey: "zai/glm-5", thinkingLevel: "max" }, key)) as {
			state: Record<string, unknown>;
		};
		expect(runtime.settings).toEqual([
			{ sessionId: "rt-chat", patch: { modelKey: "zai/glm-5", thinkingLevel: "max" } },
		]);
		expect(configured.state).toMatchObject({ modelKey: "zai/glm-5", thinkingLevel: "max" });
		await expect(request("session.configure", { modelKey: "nope/none" }, key)).rejects.toMatchObject({
			code: "not_found",
		});
		runtime.streaming.add("rt-chat");
		await expect(request("session.configure", { thinkingLevel: "low" }, key)).rejects.toMatchObject({ code: "busy" });
		mirror.stop();
	});

	it("rejects prompts for busy sessions and unknown ids with protocol-mappable errors", async () => {
		const { mirror, request, runtime } = harness();
		await mirror.start();
		await request("session.list");
		const key = keyForPath(CONVERSATION_PATH);
		await request("session.open", undefined, key);
		runtime.streaming.add("rt-chat");
		await expect(request("session.prompt", { text: "again" }, key)).rejects.toMatchObject({ code: "busy" });
		await expect(request("session.open", undefined, "nope")).rejects.toMatchObject({ code: "not_found" });
		mirror.stop();
	});

	it("renames a session the way the sidebar does and returns the new title", async () => {
		const { mirror, request, names } = harness();
		await mirror.start();
		await request("session.list");
		const key = keyForPath(PROJECT_PATH);
		const renamed = (await request("session.rename", { title: "  修登录页  " }, key)) as {
			session: { title: string };
		};
		expect(names.get(PROJECT_PATH)).toBe("修登录页");
		expect(renamed.session.title).toBe("修登录页");
		await expect(request("session.rename", { title: "   " }, key)).rejects.toMatchObject({ code: "invalid_frame" });
		mirror.stop();
	});

	it("pins and unpins through the desktop's pins and keeps pinned sessions listed", async () => {
		const { mirror, request, emitted } = harness();
		await mirror.start();
		await request("session.list");
		const key = keyForPath(PROJECT_PATH);
		const pinned = (await request("session.pin", { pinned: true }, key)) as { session: { pinnedAt?: number } };
		expect(pinned.session.pinnedAt).toBe(1);
		await flush();
		expect(emitted.some((event) => event.name === "session.list")).toBe(true);
		const unpinned = (await request("session.pin", { pinned: false }, key)) as { session: { pinnedAt?: number } };
		expect(unpinned.session.pinnedAt).toBeUndefined();
		mirror.stop();
	});

	it("tells the phone when the desktop pins, renames or deletes a session", async () => {
		const { mirror, request, emitted, pins, changeCatalog } = harness();
		await mirror.start();
		await request("session.list");
		pins.set(CONVERSATION_PATH, 7);
		changeCatalog();
		await flush();
		const lists = emitted.filter((event) => event.name === "session.list");
		expect(lists).toHaveLength(1);
		const sessions = (lists[0]?.payload as { sessions: Array<{ id: string; pinnedAt?: number }> }).sessions;
		expect(sessions.find((session) => session.id === keyForPath(CONVERSATION_PATH))?.pinnedAt).toBe(7);
		mirror.stop();
	});

	it("deletes an idle session and forgets it, but refuses one mid-turn", async () => {
		const { mirror, request, runtime, deleted } = harness();
		await mirror.start();
		await request("session.list");
		const chat = keyForPath(CONVERSATION_PATH);
		await request("session.open", undefined, chat);
		runtime.streaming.add("rt-chat");
		await expect(request("session.delete", undefined, chat)).rejects.toMatchObject({ code: "busy" });
		expect(deleted.size).toBe(0);
		runtime.streaming.delete("rt-chat");
		expect(await request("session.delete", undefined, chat)).toEqual({ deleted: true });
		expect([...deleted]).toEqual([CONVERSATION_PATH]);
		await expect(request("session.open", undefined, chat)).rejects.toMatchObject({ code: "not_found" });
		const list = (await request("session.list")) as { sessions: Array<{ id: string }> };
		expect(list.sessions.map((session) => session.id)).toEqual([keyForPath(PROJECT_PATH)]);
		mirror.stop();
	});

	it("answers file requests against the session's own working directory, not its project", async () => {
		const { request, fileCalls } = harness();
		await request("session.list");
		const key = keyForPath(CONVERSATION_PATH);
		await request("file.list", { path: "out" }, key);
		await request("file.read", { path: "a.md", offset: 0 }, key);
		await expect(request("file.stat", { path: "~/.ssh/id_rsa" }, key)).rejects.toMatchObject({ code: "forbidden" });
		expect(fileCalls).toEqual([
			{ method: "list", cwd: `${CONVERSATION_CWD}/chat`, payload: { path: "out" } },
			{ method: "read", cwd: `${CONVERSATION_CWD}/chat`, payload: { path: "a.md", offset: 0 } },
			{ method: "stat", cwd: `${CONVERSATION_CWD}/chat`, payload: { path: "~/.ssh/id_rsa" } },
		]);
		await expect(request("file.list", {}, "unknown")).rejects.toMatchObject({ code: "not_found" });
	});

	it("answers tool.result with the whole result that history only previews", async () => {
		const { mirror, request, runtime } = harness();
		await mirror.start();
		await request("session.list");
		const key = keyForPath(CONVERSATION_PATH);
		await request("session.open", undefined, key);
		const text = JSON.stringify({ results: Array.from({ length: 100 }, (_, id) => ({ id, name: `小区 ${id}` })) });
		runtime.messages.set("rt-chat", [
			{
				role: "toolResult",
				toolCallId: "t1",
				toolName: "jsk_focus_parcels",
				content: [{ type: "text", text }],
				isError: false,
				timestamp: 5,
			} as Message,
		]);

		expect(await request("tool.result", { toolCallId: "t1" }, key)).toEqual({
			toolCallId: "t1",
			toolName: "jsk_focus_parcels",
			result: text,
			isError: false,
		});
		await expect(request("tool.result", { toolCallId: "t9" }, key)).rejects.toMatchObject({ code: "not_found" });
		await expect(request("tool.result", {}, key)).rejects.toMatchObject({ code: "invalid_frame" });
		await expect(request("tool.result", { toolCallId: "t1" }, "unknown")).rejects.toMatchObject({
			code: "not_found",
		});
		mirror.stop();
	});

	it("creates a session in the conversation root by default and returns its summary", async () => {
		const { mirror, request } = harness();
		await mirror.start();
		const created = (await request("session.create")) as { session: { id: string; projectName: string } };
		expect(created.session.projectName).toBe("对话");
		expect(created.session.id).toMatch(/^[0-9a-f]{24}$/);
		mirror.stop();
	});

	it("coalesces rapid toolcall_delta and tool.update events and preserves final toolcall_end / tool.end", async () => {
		const { mirror, request, runtime, emitted } = harness();
		await mirror.start();
		await request("session.list");
		const key = keyForPath(CONVERSATION_PATH);
		await request("session.open", undefined, key);
		emitted.length = 0;

		for (let i = 1; i <= 20; i += 1) {
			runtime.emit("rt-chat", {
				channel: "assistant",
				type: "toolcall_delta",
				contentIndex: 0,
				partial: {
					content: [{ type: "toolCall", id: "tc-1", name: "write", arguments: { step: i } }],
				},
			} as never);
		}
		// Leading edge sends the first chunk immediately; intermediate bursts wait for the coalesce window.
		const toolEventsBeforeEnd = emitted.filter((e) => e.name === "session.tool");
		expect(toolEventsBeforeEnd).toHaveLength(1);
		expect(toolEventsBeforeEnd[0]?.payload).toMatchObject({
			toolCallId: "tc-1",
			phase: "generating",
			args: '{"step":1}',
		});

		// toolcall_end drops the pending intermediate delta and emits the final arguments once.
		runtime.emit("rt-chat", {
			channel: "assistant",
			type: "toolcall_end",
			contentIndex: 0,
			partial: {
				content: [{ type: "toolCall", id: "tc-1", name: "write", arguments: { step: 21 } }],
			},
		} as never);
		await flush();
		const generating = emitted
			.filter((e) => e.name === "session.tool")
			.map((e) => (e.payload as { args?: string }).args);
		expect(generating).toEqual(['{"step":1}', '{"step":21}']);

		// Rapid tool.update bursts also coalesce to leading + trailing latest snapshot.
		emitted.length = 0;
		for (let i = 1; i <= 15; i += 1) {
			runtime.emit("rt-chat", {
				channel: "runtime",
				type: "tool.update",
				toolCallId: "tc-1",
				toolName: "bash",
				partialResult: `line ${i}`,
			} as never);
		}
		expect(emitted.filter((e) => e.name === "session.tool")).toHaveLength(1);
		await flush();
		const updated = emitted
			.filter((e) => e.name === "session.tool")
			.map((e) => (e.payload as { result?: string }).result);
		expect(updated).toEqual(["line 1", "line 15"]);
		mirror.stop();
	});

	describe("project.create", () => {
		const WORK = { id: "work", name: "Work", icon: { kind: "solar", value: "code" } };
		const SPACES: SharedSpaceData = {
			spaces: [WORK],
			projects: {},
			conversations: {},
		};
		type Listed = { projects: Array<Record<string, unknown>> };

		it("creates a project in the chosen workspace, where a session can start at once", async () => {
			const { mirror, request, assignedProjects } = harness(SPACES);
			await mirror.start();
			const project = { cwd: "/code/demo", name: "demo", kind: "project", sessionCount: 0, spaceId: "work" };
			expect(await request("project.create", { name: "demo", spaceId: "work" })).toEqual({
				status: "created",
				project,
			});
			expect(assignedProjects).toEqual([{ path: "/code/demo", spaceId: "work" }]);
			expect(((await request("project.list")) as Listed).projects).toContainEqual(project);
			const { session } = (await request("session.create", { projectCwd: "/code/demo" })) as {
				session: { projectName: string };
			};
			expect(session.projectName).toBe("demo");
			mirror.stop();
		});

		it("leaves a project in main when its workspace is unknown or filing it fails", async () => {
			for (const { initial, options, spaceId } of [
				{ initial: SPACES, options: {}, spaceId: "gone" },
				{ initial: SPACES, options: { failAssign: true }, spaceId: "work" },
			]) {
				const { mirror, request } = harness(initial, options);
				await mirror.start();
				const created = (await request("project.create", { name: "demo", spaceId })) as {
					status: string;
					project: Record<string, unknown>;
				};
				expect(created).toMatchObject({ status: "created", project: { cwd: "/code/demo" } });
				expect(created.project).not.toHaveProperty("spaceId");
				mirror.stop();
			}
		});

		it("says when the name is taken, and refuses a request without one", async () => {
			const { mirror, request } = harness(SPACES);
			await mirror.start();
			expect(await request("project.create", { name: "project" })).toEqual({ status: "exists" });
			await expect(request("project.create", {})).rejects.toMatchObject({ code: "invalid_frame" });
			mirror.stop();
		});
	});

	it("tells the phone that a turn started on the desktop ended, then lets the session go", async () => {
		const { mirror, request, runtime, emitted } = harness();
		await mirror.start();
		await request("session.list");
		runtime.setRunning(PROJECT_PATH, "rt-work", true);
		await flush();
		runtime.emit("rt-work", { type: "session.lifecycle", phase: "agent_start" } as never);
		runtime.emit("rt-work", { channel: "assistant", type: "text_delta", contentIndex: 0, delta: "好" } as never);
		runtime.emit("rt-work", { channel: "assistant", type: "text_delta", contentIndex: 0, delta: "了" } as never);
		runtime.setRunning(PROJECT_PATH, "rt-work", false);
		runtime.emit("rt-work", { type: "session.lifecycle", phase: "agent_end" } as never);
		await flush();
		const sent = emitted.filter((event) => event.name !== "session.list").map((event) => event.payload);
		expect(sent).toContainEqual({ kind: "assistant_delta", text: "好" });
		expect(sent).toContainEqual({ kind: "assistant_delta", text: "了" });
		expect(sent.at(-1)).toEqual({ status: "completed" });
		emitted.length = 0;
		runtime.emit("rt-work", { channel: "assistant", type: "text_delta", contentIndex: 0, delta: "late" } as never);
		await flush();
		expect(emitted.filter((event) => event.name === "session.message")).toEqual([]);
		mirror.stop();
	});

	it("stops cleanly and no longer reacts to runtime events", async () => {
		const { mirror, request, runtime, emitted } = harness();
		await mirror.start();
		await request("session.list");
		await request("session.open", undefined, keyForPath(CONVERSATION_PATH));
		mirror.stop();
		emitted.length = 0;
		runtime.emit("rt-chat", { channel: "assistant", type: "text_delta", contentIndex: 0, delta: "late" } as never);
		runtime.setRunning(PROJECT_PATH, "rt-work", true);
		await flush();
		expect(emitted).toEqual([]);
	});

	describe("swarm", () => {
		const working = swarmDocument([swarmWorker("api", { state: "running" })], { createdAt: 1_000 });

		it("answers session.swarm for card and panel, pages its board and reads a worker record", async () => {
			const worker = swarmWorker("api", { state: "running", sessionPath: "/sessions/api.jsonl" });
			const session = swarmDocument([worker], {
				goal: "加上在线预订",
				tasks: [swarmTask("t1", { title: "做表单", assignedWorkerId: "worker-api", state: "running" })],
				board: [
					swarmPost({ seq: 1, authorWorkerId: "coordinator:swarm-1", to: ["api"], text: "先做表单" }),
					swarmPost({ seq: 2, authorWorkerId: "worker-api", to: ["coordinator"], text: "好" }),
				],
			});
			const host = createSwarmHost({ current: session });
			const { mirror, request, runtime } = harness(undefined, { swarm: host.host });
			await mirror.start();
			await request("session.list");
			const key = keyForPath(PROJECT_PATH);
			runtime.files.set("/sessions/api.jsonl", [
				{
					type: "message",
					entryId: "u1",
					message: { role: "user", content: "先做表单", timestamp: 1 },
				} as HistoryEntry,
				{
					type: "message",
					entryId: "u2",
					message: { role: "user", content: "继续", timestamp: 2 },
				} as HistoryEntry,
			]);

			expect(await request("session.swarm", undefined, key, "phone")).toEqual({
				swarm: {
					phase: "running",
					costTotal: 0,
					mayExcludeExternalCost: false,
					unlandedFileCount: 0,
					members: [{ name: "api", colorIndex: 0, state: { kind: "working" }, costTotal: 0 }],
				},
			});
			expect(await request("session.swarm", { detail: true }, key, "panel-phone")).toMatchObject({
				swarm: {
					phase: "running",
					detail: {
						goal: "加上在线预订",
						tasks: [{ title: "做表单", worker: "api", status: "in_progress" }],
						lastPostSeq: 2,
					},
					members: [{ name: "api", detail: { hasRecord: true } }],
				},
			});
			expect(await request("swarm.board", { limit: 1 }, key)).toMatchObject({
				posts: [{ seq: 2, from: "api", text: "好" }],
				range: { first: 2, last: 2 },
				hasMore: true,
			});
			expect(await request("swarm.board", { beforeSeq: 2 }, key)).toMatchObject({
				posts: [{ seq: 1, text: "先做表单" }],
				hasMore: false,
			});
			expect(await request("swarm.record", { worker: "api", limit: 1 }, key)).toMatchObject({
				brief: "先做表单",
				entries: [{ kind: "user", id: "u2", text: "继续" }],
				hasMore: true,
			});
			expect(await request("swarm.record", { worker: "api", limit: 1, before: "u2" }, key)).toMatchObject({
				entries: [{ id: "u1" }],
				hasMore: false,
			});
			mirror.stop();
		});

		it("reads an earlier swarm by its id and rejects unknown swarms or workers", async () => {
			const earlier = swarmDocument(
				[swarmWorker("docs", { state: "retired", sessionPath: "/sessions/docs.jsonl" })],
				{
					id: "swarm-0",
					createdAt: 100,
					updatedAt: 200,
					status: "completed",
					board: [swarmPost({ seq: 1, authorWorkerId: "coordinator:swarm-1", to: ["docs"], text: "上一次" })],
				},
			);
			const host = createSwarmHost({ current: working, earlier: [earlier] });
			const { mirror, request, runtime } = harness(undefined, { swarm: host.host });
			await mirror.start();
			await request("session.list");
			const key = keyForPath(PROJECT_PATH);
			runtime.files.set("/sessions/docs.jsonl", [
				{
					type: "message",
					entryId: "u1",
					message: { role: "user", content: "上一次", timestamp: 1 },
				} as HistoryEntry,
			]);

			expect(await request("swarm.earlier", { swarmId: "swarm-0" }, key)).toMatchObject({
				swarm: { phase: "ended", members: [{ name: "docs" }], detail: { swarmId: "swarm-0" } },
			});
			expect(await request("swarm.board", { swarmId: "swarm-0" }, key)).toMatchObject({
				posts: [{ seq: 1, text: "上一次" }],
			});
			expect(await request("swarm.record", { swarmId: "swarm-0", worker: "docs" }, key)).toMatchObject({
				brief: "上一次",
				entries: [{ id: "u1" }],
			});
			await expect(request("swarm.earlier", { swarmId: "nope" }, key)).rejects.toMatchObject({ code: "not_found" });
			await expect(request("swarm.record", { worker: "../secret" }, key)).rejects.toMatchObject({
				code: "not_found",
			});
			mirror.stop();
		});

		it("pushes the latest swarm view only to phones that asked, once a burst of changes settles", async () => {
			const host = createSwarmHost({ current: working });
			const { mirror, request, emittedTo } = harness(undefined, { swarm: host.host });
			await mirror.start();
			await request("session.list");
			const key = keyForPath(PROJECT_PATH);
			await request("session.open", undefined, key, "old-phone");

			// Nobody asked: a released phone app does not know the event and would drop the link.
			host.publish(working);
			await flush();
			expect(emittedTo).toEqual([]);

			await request("session.swarm", undefined, key, "card-phone");
			await request("session.swarm", { detail: true }, key, "panel-phone");
			host.publish(working);
			await flush();
			emittedTo.length = 0;

			// A new post moves only the panel; the card's view is unchanged.
			host.publish({ ...working, board: [swarmPost({ seq: 3, text: "new post" })] });
			await flush();
			expect(emittedTo.map((event) => event.deviceId)).toEqual(["panel-phone"]);
			emittedTo.length = 0;

			const ended = {
				...working,
				status: "completed" as const,
				workers: [swarmWorker("api", { state: "retired" })],
			};
			host.publish(ended);
			await flush();
			expect(emittedTo.map((event) => [event.deviceId, event.payload])).toEqual([
				["card-phone", { swarm: null }],
				["panel-phone", { swarm: expect.objectContaining({ phase: "ended" }) }],
			]);

			// A phone that went offline asks again when it comes back.
			emittedTo.length = 0;
			mirror.forgetDevice("card-phone");
			mirror.forgetDevice("panel-phone");
			mirror.stop();
		});

		it("stops the swarm and background work with session.abort", async () => {
			const host = createSwarmHost({ current: working });
			const { mirror, request, runtime } = harness(undefined, { swarm: host.host });
			await mirror.start();
			await request("session.list");
			const key = keyForPath(PROJECT_PATH);
			await request("session.swarm", undefined, key, "phone");

			await request("session.abort", undefined, key);
			expect(runtime.aborted).toEqual(["rt-work"]);
			expect(runtime.extensionCalls).toEqual([
				{ sessionId: "rt-work", extensionId: CODING_AGENT_WORK_STOP_ALL, input: undefined },
			]);
			expect(host.calls.some((call) => call.method === "pauseIfRunningForCoordinator")).toBe(true);
			expect(host.current()?.status).toBe("paused");
			mirror.stop();
		});

		it("routes swarm.action and answers no swarm where there is none", async () => {
			const host = createSwarmHost({ current: swarmDocument([], { status: "running" }) });
			const { mirror, request } = harness(undefined, { swarm: host.host });
			await mirror.start();
			await request("session.list");
			const key = keyForPath(PROJECT_PATH);
			expect(await request("swarm.action", { kind: "end" }, key)).toEqual({ outcome: "done" });
			expect(await request("swarm.action", { kind: "end" }, key)).toEqual({ outcome: "refused" });
			await expect(request("swarm.action", { kind: "explode" }, key)).rejects.toMatchObject({
				code: "invalid_frame",
			});
			mirror.stop();

			const empty = harness();
			await empty.mirror.start();
			await empty.request("session.list");
			expect(await empty.request("session.swarm", undefined, key, "phone")).toEqual({ swarm: null });
			expect(await empty.request("swarm.action", { kind: "end" }, key)).toEqual({ outcome: "refused" });
			await expect(empty.request("swarm.board", undefined, key)).rejects.toMatchObject({ code: "not_found" });
			empty.mirror.stop();
		});
	});
});

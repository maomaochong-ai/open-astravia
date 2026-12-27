import { beforeEach, describe, expect, it, vi } from "vitest";

const logWarn = vi.hoisted(() => vi.fn());
vi.mock("./plugin-runtime-log", () => ({ logPluginRuntimeWarn: logWarn }));

import { createOfficialSessionsApi } from "./plugin-official-sessions";
import { pluginRendererCapabilityHost } from "./plugin-renderer-capability-host";

// atoms 桶文件在模块求值期就要 window/localStorage（整个 renderer store 图）；
// 这里只用到 open 的那个 ref，直接替掉，避免为一个纯函数模块拉起半个 renderer。
vi.mock("@shared/store/atoms", () => ({ openSessionFnRef: { current: null } }));

const SESSION = "official-session";
const PLUGIN = { id: "kanban", activeVersion: "1.2.3" } as never;

function stubHostSessionApi(): {
	create: ReturnType<typeof vi.fn>;
	prompt: ReturnType<typeof vi.fn>;
	rename: ReturnType<typeof vi.fn>;
	updateSettings: ReturnType<typeof vi.fn>;
} {
	const api = {
		create: vi.fn(async () => ({ sessionId: "runtime-1", sessionPath: "/s.jsonl" })),
		prompt: vi.fn(async () => ({ status: "sent" as const })),
		rename: vi.fn(async () => undefined),
		updateSettings: vi.fn(async () => undefined),
	};
	Object.defineProperty(globalThis, "window", {
		configurable: true,
		value: { astravia: { session: api } },
	});
	return api;
}

describe("official.sessions 的模型指定", () => {
	beforeEach(() => {
		pluginRendererCapabilityHost.bindSession(SESSION, {
			id: "kanban",
			enabled: true,
			trustLevel: "official",
		});
	});

	it("create 传 modelKey 时写入会话设置（而非只作用于单轮）", async () => {
		const host = stubHostSessionApi();
		await createOfficialSessionsApi(PLUGIN, SESSION).create({
			cwd: "/work",
			modelKey: "anthropic/claude-opus-5",
		});
		expect(host.updateSettings).toHaveBeenCalledWith("runtime-1", { modelKey: "anthropic/claude-opus-5" });
	});

	it("create 不传模型 / 传空白时不碰会话设置，交给宿主全局默认", async () => {
		const host = stubHostSessionApi();
		const api = createOfficialSessionsApi(PLUGIN, SESSION);
		await api.create({ cwd: "/work" });
		await api.create({ cwd: "/work", modelKey: "   " });
		expect(host.updateSettings).not.toHaveBeenCalled();
	});

	it("prompt 的 modelKey 只钉住这一轮，随请求下发", async () => {
		const host = stubHostSessionApi();
		const api = createOfficialSessionsApi(PLUGIN, SESSION);
		await api.prompt("runtime-1", "hi", { modelKey: "openai/gpt-5" });
		expect(host.prompt).toHaveBeenCalledWith("runtime-1", { text: "hi", modelKey: "openai/gpt-5" });

		await api.prompt("runtime-1", "hi");
		expect(host.prompt).toHaveBeenLastCalledWith("runtime-1", { text: "hi" });
		expect(host.updateSettings).not.toHaveBeenCalled();
	});
});

describe("official.sessions.list 的可用性透传", () => {
	beforeEach(() => {
		pluginRendererCapabilityHost.bindSession(SESSION, {
			id: "kanban",
			enabled: true,
			trustLevel: "official",
		});
	});

	function stubListSessions(sessions: unknown[]): void {
		Object.defineProperty(globalThis, "window", {
			configurable: true,
			value: { astravia: { session: { listSessions: vi.fn(async () => sessions) } } },
		});
	}

	it("把宿主的 access 逐位透出，调用方据此决定跳不跳", async () => {
		stubListSessions([
			{
				path: "/s.jsonl",
				cwd: "/work",
				firstMessage: "hi",
				modifiedAt: 5,
				access: { readHistory: true, resume: true, rename: true, delete: false },
			},
		]);
		const [session] = await createOfficialSessionsApi(PLUGIN, SESSION).list("/work");
		expect(session.access).toEqual({ readHistory: true, interactiveResume: true, rename: true, delete: false });
	});

	it("缺字段读作「完全不可用」，宁可退回新建会话页也不打开一个打不开的会话", async () => {
		stubListSessions([{ path: "/s.jsonl", modifiedAt: 5 }]);
		const [session] = await createOfficialSessionsApi(PLUGIN, SESSION).list("/work");
		expect(session.access).toEqual({ readHistory: false, interactiveResume: false, rename: false, delete: false });
	});
});

describe("official.sessions.onRunningChanged", () => {
	type RunningPayload = Parameters<Parameters<Window["astravia"]["session"]["onRunningChanged"]>[0]>[0];
	let emit: (payload: RunningPayload) => void = () => {};

	beforeEach(() => {
		pluginRendererCapabilityHost.bindSession(SESSION, { id: "git", enabled: true, trustLevel: "official" });
		Object.defineProperty(globalThis, "window", {
			configurable: true,
			value: {
				astravia: {
					session: {
						onRunningChanged: (handler: (payload: RunningPayload) => void) => {
							emit = handler;
							return () => {};
						},
					},
				},
			},
		});
	});

	it("passes on where the session works and how its turn ended", () => {
		const seen: unknown[] = [];
		createOfficialSessionsApi(PLUGIN, SESSION).onRunningChanged((event) => seen.push(event));
		emit({ sessionPath: "/s.jsonl", running: true, sessionId: "rt-1", cwd: "/work" });
		emit({ sessionPath: "/s.jsonl", running: false, sessionId: "rt-1", cwd: "/work", reason: "aborted" });
		// A session the host has no directory for comes through without one.
		emit({ sessionPath: "/t.jsonl", running: false, reason: "agent_end" });
		expect(seen).toEqual([
			{ sessionPath: "/s.jsonl", running: true, sessionId: "rt-1", cwd: "/work" },
			{ sessionPath: "/s.jsonl", running: false, sessionId: "rt-1", cwd: "/work", reason: "aborted" },
			{ sessionPath: "/t.jsonl", running: false, reason: "agent_end" },
		]);
	});

	it("refuses plugins that are not official", () => {
		pluginRendererCapabilityHost.bindSession(SESSION, {
			id: "other",
			enabled: true,
			trustLevel: "community",
		} as never);
		expect(() => createOfficialSessionsApi(PLUGIN, SESSION).onRunningChanged(() => {})).toThrow(/official/);
	});
});

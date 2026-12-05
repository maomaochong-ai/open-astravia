import type {
	PluginAgentToolHandler,
	PluginAgentToolRegistration,
	PluginContext,
	PluginFsApi,
} from "@astravia-org/plugin-sdk";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setDisplayedConversation, setPendingDesignPath, takePendingDesignPath } from "../src/canvas/design-runtime";
import { registerDesignTools } from "../src/tools";
import { resetSessionDesignsForTest, sessionDesignOf } from "../src/astravia-design/design-target";
import { DESIGN_ONLY_TOOLS } from "../src/astravia-design/tool-gate";

const SESSION_CWD = "C:/work/design-session";

describe("astravia_design_create activity-tab target", () => {
	let createHandler: PluginAgentToolHandler<{ name?: string; product?: string }>;
	const setActivityTabVisible = vi.fn();
	const openActivityTab = vi.fn();
	const enableTool = vi.fn();

	beforeEach(() => {
		setPendingDesignPath(null);
		setPendingDesignPath(null, SESSION_CWD);
		resetSessionDesignsForTest();
		// 用户正在看 session-1。
		setDisplayedConversation({ id: "session-1", cwd: SESSION_CWD });
		setActivityTabVisible.mockReset();
		openActivityTab.mockReset();
		enableTool.mockReset();
		const ctx = {
			agent: {
				registerTool: (registration: PluginAgentToolRegistration) => {
					if (registration.name === "astravia_design_create") {
						createHandler = registration.handler as PluginAgentToolHandler<{
							name?: string;
							product?: string;
						}>;
					}
					return { dispose: () => {} };
				},
			},
			ui: { setActivityTabVisible, openActivityTab },
		} as unknown as PluginContext;
		registerDesignTools(ctx);
	});

	const memoryFs = () =>
		({
			stat: vi.fn(async () => null),
			createDirectory: vi.fn(async () => {}),
			writeFile: vi.fn(async () => {}),
		}) as unknown as PluginFsApi;
	const create = (sessionId: string) =>
		createHandler({
			host: { fs: memoryFs() },
			session: { id: sessionId, cwd: SESSION_CWD },
			trigger: { input: { name: "dashboard", product: "desktop" } },
			actions: { tools: { enable: enableTool } },
		} as never);

	it("binds the UI target and enables the design tools for the rest of the current turn", async () => {
		await create("session-1");

		expect(setActivityTabVisible).toHaveBeenCalledWith("canvas", true, { cwd: SESSION_CWD });
		expect(openActivityTab).toHaveBeenCalledWith("canvas", {
			width: "max",
			cwd: SESSION_CWD,
			sessionId: "session-1",
		});
		expect(takePendingDesignPath("C:/work/foreground")).toBeNull();
		expect(takePendingDesignPath(SESSION_CWD)).toBe(`${SESSION_CWD}/dashboard.astd`);
		expect(sessionDesignOf("session-1")).toBe(`${SESSION_CWD}/dashboard.astd`);
		expect(enableTool.mock.calls.map(([toolName]) => toolName)).toEqual([...DESIGN_ONLY_TOOLS]);
	});

	// 同一项目的几个会话共用一块画布：后台会话建的设计不能把用户眼前的画布换掉。
	it("后台会话建设计时不切换用户眼前的画布，只记到自己名下，打开请求交给宿主推迟", async () => {
		await create("session-2");

		expect(takePendingDesignPath(SESSION_CWD)).toBeNull();
		expect(sessionDesignOf("session-2")).toBe(`${SESSION_CWD}/dashboard.astd`);
		expect(openActivityTab).toHaveBeenCalledWith("canvas", {
			width: "max",
			cwd: SESSION_CWD,
			sessionId: "session-2",
		});
		// 设计工具照样对这个会话开闸：它接下来就要写画框、截图。
		expect(enableTool.mock.calls.map(([toolName]) => toolName)).toEqual([...DESIGN_ONLY_TOOLS]);
	});

	it("keeps the design-only tools gated when creation validation fails", async () => {
		const result = await createHandler({
			host: { fs: {} as PluginFsApi },
			session: { id: "session-1", cwd: SESSION_CWD },
			trigger: { input: { name: "dashboard" } },
			actions: { tools: { enable: enableTool } },
		} as never);

		expect(result).toMatchObject({ ok: false });
		expect(enableTool).not.toHaveBeenCalled();
	});
});

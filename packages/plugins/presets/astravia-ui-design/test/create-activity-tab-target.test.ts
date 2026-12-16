import type {
	PluginActivityTabTargetOptions,
	PluginAgentToolHandler,
	PluginAgentToolRegistration,
	PluginContext,
	PluginFsApi,
	PluginOpenActivityTabOptions,
} from "@astravia-org/plugin-sdk";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setDisplayedConversation, setPendingDesignPath, takePendingDesignPath } from "../src/canvas/design-runtime";
import { registerDesignTools } from "../src/tools";
import { resetSessionDesignsForTest, sessionDesignOf } from "../src/astravia-design/design-target";
import { DESIGN_ONLY_TOOLS } from "../src/astravia-design/tool-gate";

const SESSION_CWD = "C:/work/design-session";

/** 假宿主活动面板：按项目 cwd 记上栏的标签卡（setActivityTabVisible）、打开选中的那张（openActivityTab）、它的宽度，以及打开请求是替哪个会话发的。 */
function fakeActivityPanel() {
	const projects = new Map<
		string,
		{ visibleTabs: Set<string>; selected: string | null; tabWidth: PluginOpenActivityTabOptions["width"] | null; requestedBy: string | null }
	>();
	const project = (cwd = "<active>") => {
		let entry = projects.get(cwd);
		if (!entry) {
			entry = { visibleTabs: new Set(), selected: null, tabWidth: null, requestedBy: null };
			projects.set(cwd, entry);
		}
		return entry;
	};
	return {
		ui: {
			setActivityTabVisible(tabId: string, visible: boolean, options?: PluginActivityTabTargetOptions) {
				const entry = project(options?.cwd);
				if (visible) entry.visibleTabs.add(tabId);
				else entry.visibleTabs.delete(tabId);
			},
			openActivityTab(tabId: string, options?: PluginOpenActivityTabOptions) {
				const entry = project(options?.cwd);
				entry.selected = tabId;
				entry.tabWidth = options?.width ?? null;
				entry.requestedBy = options?.sessionId ?? null;
			},
			setActivityPanelWidth() {},
		},
		projectState: (cwd?: string) => {
			const entry = projects.get(cwd ?? "<active>");
			return entry ? { ...entry, visibleTabs: [...entry.visibleTabs] } : null;
		},
		projectKeys: () => [...projects.keys()],
	};
}

/** 假回合工具闸：只记这一回合放开了哪些工具。 */
function fakeTurnTools() {
	const enabled = new Set<string>();
	return { enable: (toolName: string) => void enabled.add(toolName), enabled: () => [...enabled] };
}

describe("astravia_design_create activity-tab target", () => {
	let createHandler: PluginAgentToolHandler<{ name?: string; product?: string }>;
	let panel: ReturnType<typeof fakeActivityPanel>;
	let turnTools: ReturnType<typeof fakeTurnTools>;

	beforeEach(() => {
		setPendingDesignPath(null);
		setPendingDesignPath(null, SESSION_CWD);
		resetSessionDesignsForTest();
		// 用户正在看 session-1。
		setDisplayedConversation({ id: "session-1", cwd: SESSION_CWD });
		panel = fakeActivityPanel();
		turnTools = fakeTurnTools();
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
			ui: panel.ui,
			storage: { readFile: async () => null, writeFile: async () => ({ revision: "1", changedPaths: [] }) },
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
			trigger: { input: { name: "dashboard", product: "desktop", kind: "analytics", brief: "marketing analytics" } },
			actions: { tools: { enable: turnTools.enable } },
		} as never);

	it("binds the UI target and enables the design tools for the rest of the current turn", async () => {
		await create("session-1");

		// 画布上到会话所在项目的标签栏、选中并拉满，打开请求记在 session-1 名下；别的项目不受影响。
		expect(panel.projectKeys()).toEqual([SESSION_CWD]);
		expect(panel.projectState(SESSION_CWD)).toStrictEqual({
			visibleTabs: ["canvas"],
			selected: "canvas",
			tabWidth: "max",
			requestedBy: "session-1",
		});
		expect(takePendingDesignPath("C:/work/foreground")).toBeNull();
		expect(takePendingDesignPath(SESSION_CWD)).toBe(`${SESSION_CWD}/dashboard.astd`);
		expect(sessionDesignOf("session-1")).toBe(`${SESSION_CWD}/dashboard.astd`);
		expect(turnTools.enabled()).toEqual([...DESIGN_ONLY_TOOLS]);
	});

	// 同一项目的几个会话共用一块画布：后台会话建的设计不能把用户眼前的画布换掉。
	it("后台会话建设计时不切换用户眼前的画布，只记到自己名下，打开请求交给宿主推迟", async () => {
		await create("session-2");

		expect(takePendingDesignPath(SESSION_CWD)).toBeNull();
		expect(sessionDesignOf("session-2")).toBe(`${SESSION_CWD}/dashboard.astd`);
		expect(panel.projectKeys()).toEqual([SESSION_CWD]);
		expect(panel.projectState(SESSION_CWD)).toStrictEqual({
			visibleTabs: ["canvas"],
			selected: "canvas",
			tabWidth: "max",
			requestedBy: "session-2",
		});
		// 设计工具照样对这个会话开闸：它接下来就要写画框、截图。
		expect(turnTools.enabled()).toEqual([...DESIGN_ONLY_TOOLS]);
	});

	it("keeps the design-only tools gated when creation validation fails", async () => {
		const result = await createHandler({
			host: { fs: {} as PluginFsApi },
			session: { id: "session-1", cwd: SESSION_CWD },
			trigger: { input: { name: "dashboard" } },
			actions: { tools: { enable: turnTools.enable } },
		} as never);

		expect(result).toMatchObject({ ok: false });
		expect(turnTools.enabled()).toEqual([]);
		// 建失败时画布也不上栏。
		expect(panel.projectKeys()).toEqual([]);
	});
});

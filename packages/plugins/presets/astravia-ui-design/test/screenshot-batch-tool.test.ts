import type {
	PluginAgentToolHandler,
	PluginAgentToolRegistration,
	PluginContext,
	PluginFsApi,
} from "@astravia-org/plugin-sdk";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const inspectIssues = vi.hoisted(() => vi.fn(async () => []));

vi.mock("../src/astravia-design/inspect", async (importOriginal) => {
	const original = await importOriginal<typeof import("../src/astravia-design/inspect")>();
	return { ...original, inspectIssues };
});

import { setCanvasController, setDisplayedConversation } from "../src/canvas/design-runtime";
import { registerDesignTools } from "../src/tools";

let screenshotHandler: PluginAgentToolHandler<{ frame?: string; frames?: string[]; all?: boolean }>;
const captureFrame = vi.fn(async (frameId: string) => `data:image/jpeg;base64,${frameId.toUpperCase()}`);

beforeEach(() => {
	inspectIssues.mockClear();
	captureFrame.mockClear();
	// 截图目标按会话解析：用户正在看这个会话时画布上那份才算数。
	setDisplayedConversation({ id: "session-1", cwd: "C:/work" });
	setCanvasController({
		cwd: "C:/work",
		port: 4321,
		captureFrame,
		session: {
			astraviaDesignPath: "C:/work/design.astravia-design",
			dirPath: "C:/work/design.astravia-design",
			manifest: {
				version: 1,
				type: "astravia-design",
				canvas: { x: 0, y: 0, zoom: 1 },
				frames: [
					{
						id: "login",
						file: "frames/login.tsx",
						x: 0,
						y: 0,
						width: 390,
						height: 844,
						title: "Login",
						meta: { width: 390, height: 844, title: "Login" },
					},
					{
						id: "detail",
						file: "frames/detail.tsx",
						x: 430,
						y: 0,
						width: 390,
						height: 844,
						title: "Detail",
						meta: { width: 390, height: 844, title: "Detail" },
					},
				],
			},
		} as never,
		notes: { notes: [] } as never,
		resolveNoteElements: vi.fn(),
		openDesign: vi.fn(),
	});
	const ctx = {
		agent: {
			registerTool: (registration: PluginAgentToolRegistration) => {
				if (registration.name === "astravia_design_screenshot") {
					screenshotHandler = registration.handler as typeof screenshotHandler;
				}
				return { dispose: () => {} };
			},
		},
		ui: { openActivityTab: vi.fn() },
	} as unknown as PluginContext;
	registerDesignTools(ctx);
});

afterEach(() => setCanvasController(null));

it("checks sources once and captures every member of one batch", async () => {
	const files = new Map([
		["C:/work/design.astravia-design/frames/login.tsx", "export default function Login() { return <div /> }"] ,
		["C:/work/design.astravia-design/frames/detail.tsx", "export default function Detail() { return <div /> }"] ,
		["C:/work/design.astravia-design/theme.css", "@theme {}"],
		["C:/work/design.astravia-design/package.json", "{}"],
	]);
	const writes: string[] = [];
	const fs = {
		readDir: async (dirPath: string) => {
			if (dirPath.endsWith("/.snapshots")) return [];
			return [...files.keys()]
				.filter((path) => path.startsWith(`${dirPath}/`) && !path.slice(dirPath.length + 1).includes("/"))
				.map((path) => ({
					name: path.slice(dirPath.length + 1),
					path,
					isDirectory: false,
					size: 1,
					modifiedAt: 1,
				}));
		},
		readFile: async (path: string) => {
			const content = files.get(path);
			if (content === undefined) throw new Error(`missing: ${path}`);
			return { content, encoding: "utf8" as const };
		},
		writeFile: async (path: string) => {
			writes.push(path);
		},
		stat: async () => null,
	} as unknown as PluginFsApi;

	const result = (await screenshotHandler({
		host: { fs },
		session: { id: "session-1", cwd: "C:/work" },
		trigger: { input: { frames: ["login", "detail"] } },
	} as never)) as {
		ok: boolean;
		frames: { frame: string; path: string }[];
	};

	expect(result.ok).toBe(true);
	expect(result.frames.map((frame) => frame.frame)).toEqual(["login", "detail"]);
	expect(inspectIssues).toHaveBeenCalledTimes(1);
	expect(captureFrame).toHaveBeenCalledTimes(2);
	expect(writes.filter((path) => path.includes("/.snapshots/")).length).toBeGreaterThanOrEqual(2);
});

import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SidecarHooks } from "./sidecar-manager.js";

vi.mock("electron", () => ({
	app: {
		isPackaged: false,
		getPath: () => "/tmp/astravia-test",
		getLocale: () => "zh-CN",
		getSystemLocale: () => "zh-CN",
	},
	BrowserWindow: { getAllWindows: () => [] },
	clipboard: {},
	ipcMain: { handle: vi.fn(), on: vi.fn() },
	nativeImage: {},
	shell: {},
	dialog: {},
}));

const managerState = vi.hoisted(() => ({
	hooks: undefined as SidecarHooks | undefined,
	updateConfig: vi.fn(),
	applyConfig: vi.fn(async () => {}),
	start: vi.fn(async () => {}),
	stop: vi.fn(async () => {}),
	restart: vi.fn(async () => {}),
	shutdownForQuit: vi.fn(async () => {}),
	getCurrentChild: vi.fn(() => undefined),
}));

vi.mock("./sidecar-manager.js", () => ({
	SidecarManager: class {
		constructor(opts: { hooks?: SidecarHooks } = {}) {
			managerState.hooks = opts.hooks;
		}
		updateConfig = managerState.updateConfig;
		applyConfig = managerState.applyConfig;
		start = managerState.start;
		stop = managerState.stop;
		restart = managerState.restart;
		shutdownForQuit = managerState.shutdownForQuit;
		getCurrentChild = managerState.getCurrentChild;
	},
}));

vi.mock("./coding-agent-spec.js", () => ({ buildCodingAgentSpec: () => undefined }));

vi.mock("./config-store.js", async (importOriginal) => {
	const actual = await importOriginal<typeof import("./config-store.js")>();
	return { ...actual, saveImConfig: vi.fn() };
});

vi.mock("./credential-store.js", async (importOriginal) => {
	const actual = await importOriginal<typeof import("./credential-store.js")>();
	return { ...actual, saveCredentials: vi.fn(() => ({ mode: "plaintext" as const })) };
});

const { ImHost } = await import("./index.js");

beforeEach(() => {
	managerState.updateConfig.mockClear();
	managerState.applyConfig.mockClear();
	managerState.start.mockClear();
	managerState.stop.mockClear();
});

describe("微信扫码绑定后的白名单", () => {
	it("绑定后公开配置带出已授权账号，并把新白名单推给运行中的网关", async () => {
		const host = new ImHost();
		await host.setConfig({ enabled: false, transport: "wechat" });
		expect(host.getPublicConfig().wechat.allowedUserIds).toBeUndefined();

		managerState.hooks?.onWechatBound?.({
			type: "wechat_bound",
			ilink_bot_id: "bot-1",
			ilink_user_id: "wx-user-1",
		});

		expect(host.getPublicConfig().wechat.allowedUserIds).toEqual(["wx-user-1"]);
		expect(host.getPublicConfig().wechat.bound).toBe(true);
		expect(managerState.updateConfig).toHaveBeenCalledTimes(1);
		expect(managerState.updateConfig.mock.calls[0]?.[0]).toMatchObject({
			wechat: { allowedUserIds: ["wx-user-1"] },
		});
		expect(managerState.applyConfig).not.toHaveBeenCalled();
	});
});

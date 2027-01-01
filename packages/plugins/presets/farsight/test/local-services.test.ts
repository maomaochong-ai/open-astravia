import type {
	PluginDownloadsApi,
	PluginNetworkApi,
	PluginServiceApi,
	PluginServiceStatus,
} from "@astravia-org/plugin-sdk";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setLiveKitEouBaseUrl } from "../src/eou";
import { translateFarsight } from "../src/i18n";
import {
	ensureEouService,
	ensureQwenService,
	hasEouWeightsDownloaded,
	maybeEnsureEouService,
	stopEouService,
	stopQwenService,
	EOU_RUNTIME_URLS,
	EOU_SERVICE_ID,
	QWEN_SERVICE_ID,
} from "../src/local-services";

function status(phase: PluginServiceStatus["phase"], installed: boolean, serviceId = EOU_SERVICE_ID): PluginServiceStatus {
	return { serviceId, phase, version: "1.0.0", installed, recentOutput: "" };
}

function createDeps(overrides: {
	platformTag?: string;
	initialStatus?: PluginServiceStatus;
	downloadItems?: Array<{ id: string; path: string; status: string }>;
}) {
	let current = overrides.initialStatus ?? status("stopped", false);
	const install = vi.fn(async (serviceId: string, artifacts: Array<{ destination: string; data: string }>) => {
		if (serviceId === EOU_SERVICE_ID) {
			expect(artifacts).toHaveLength(1);
			expect(artifacts[0]?.destination).toBe("eou");
		}
		current = status("stopped", true, serviceId);
		return current;
	});
	const start = vi.fn(async () => {
		current = status("ready", true);
		return current;
	});
	const writeDataFile = vi.fn(async () => {});
	const getStatus = vi.fn(async () => current);
	const connection = vi.fn(async () => ({ baseUrl: "http://127.0.0.1:43210" }));
	const services = {
		getPlatform: vi.fn(async () => ({ tag: overrides.platformTag ?? "win32-x64" })),
		getStatus,
		install,
		start,
		stop: vi.fn(async () => status("stopped", true)),
		restart: vi.fn(async () => status("ready", true)),
		connection,
		request: vi.fn(),
		readDataFile: vi.fn(),
		writeDataFile,
		reportReady: vi.fn(),
		onStatusChange: vi.fn(() => ({ dispose: () => {} })),
	} as unknown as PluginServiceApi;
	const networkRequest = vi.fn(async () => ({ ok: true, status: 200, statusText: "OK", headers: {}, body: "em9w" }));
	const network = { request: networkRequest } as unknown as PluginNetworkApi;
	const downloads = {
		getDefaultDir: vi.fn(async () => "D:\\models"),
		list: vi.fn(async () => overrides.downloadItems ?? []),
	} as unknown as PluginDownloadsApi;
	return { services, network, downloads, install, start, writeDataFile, networkRequest, connection };
}

beforeEach(() => {
	setLiveKitEouBaseUrl(null);
});

describe("EOU managed service", () => {
	it("installs the embedded win32-x64 runtime first, writes model config, starts and records the dynamic base URL", async () => {
		const deps = createDeps({});
		const baseUrl = await ensureEouService(deps);
		expect(deps.networkRequest).not.toHaveBeenCalled();
		const installed = deps.install.mock.calls[0]?.[1] as Array<{ destination: string; data: string }>;
		expect(installed[0]?.destination).toBe("eou");
		expect(installed[0]?.data.startsWith("UEsDB")).toBe(true);
		expect(installed[0]?.data.length).toBeGreaterThan(10_000_000);
		expect(deps.writeDataFile).toHaveBeenCalledWith(
			EOU_SERVICE_ID,
			"config.json",
			JSON.stringify({ modelDir: "D:\\models\\farsight\\livekit-eou" }),
		);
		expect(deps.start).toHaveBeenCalledWith(EOU_SERVICE_ID);
		expect(baseUrl).toBe("http://127.0.0.1:43210");
	}, 30_000);

	it("downloads the pinned release URL on platforms without an embedded archive", async () => {
		const deps = createDeps({ platformTag: "darwin-arm64" });
		const baseUrl = await ensureEouService(deps);
		expect(deps.networkRequest).toHaveBeenCalledWith(
			expect.objectContaining({ url: EOU_RUNTIME_URLS["darwin-arm64"], responseType: "base64" }),
		);
		expect(deps.install).toHaveBeenCalledWith(EOU_SERVICE_ID, [{ destination: "eou", data: "em9w" }]);
		expect(baseUrl).toBe("http://127.0.0.1:43210");
	});

	it("skips install and start when the service is already ready", async () => {
		const deps = createDeps({ initialStatus: status("ready", true) });
		expect(await ensureEouService(deps)).toBe("http://127.0.0.1:43210");
		expect(deps.networkRequest).not.toHaveBeenCalled();
		expect(deps.install).not.toHaveBeenCalled();
		expect(deps.start).not.toHaveBeenCalled();
		expect(deps.writeDataFile).not.toHaveBeenCalled();
	});

	it("rejects unsupported platforms before downloading", async () => {
		const deps = createDeps({ platformTag: "freebsd-x64" });
		await expect(ensureEouService(deps)).rejects.toThrow("没有可用的 EOU 运行时归档");
		expect(deps.networkRequest).not.toHaveBeenCalled();
	});

	it("uses the plugin translator for English error messages", async () => {
		const deps = createDeps({ platformTag: "freebsd-x64" });
		const localized = { ...deps, t: (key: string, params?: Record<string, string | number>) => translateFarsight(key, "en", params) };
		await expect(ensureEouService(localized)).rejects.toThrow(
			"No EOU runtime archive available for platform (freebsd-x64)",
		);
	});

	it("stops the managed service", async () => {
		const deps = createDeps({ initialStatus: status("ready", true) });
		expect(await ensureEouService(deps)).toBe("http://127.0.0.1:43210");
		await stopEouService(deps);
		expect(deps.services.stop).toHaveBeenCalledWith(EOU_SERVICE_ID);
	});

	it("only auto-starts when model weights and tokenizer are fully downloaded", async () => {
		const complete = [
			{ path: "D:\\models\\farsight\\livekit-eou\\onnx\\model_q8.onnx", status: "completed" },
			{ path: "D:\\models\\farsight\\livekit-eou\\tokenizer.json", status: "completed" },
			{ path: "D:\\models\\farsight\\livekit-eou\\languages.json", status: "completed" },
		];
		expect(hasEouWeightsDownloaded(complete)).toBe(true);
		expect(hasEouWeightsDownloaded(complete.slice(0, 2))).toBe(false);

		const waiting = createDeps({ downloadItems: complete.slice(0, 2) });
		expect(await maybeEnsureEouService(waiting)).toBeNull();
		expect(waiting.start).not.toHaveBeenCalled();

		const ready = createDeps({ downloadItems: complete });
		expect(await maybeEnsureEouService(ready)).toBe("http://127.0.0.1:43210");
		expect(ready.start).toHaveBeenCalledWith(EOU_SERVICE_ID);
	});
});

describe("Qwen local vision managed service", () => {
	it("installs the small embedded runner, writes the model directory and starts/stops the service", async () => {
		const deps = createDeps({ initialStatus: status("stopped", false, QWEN_SERVICE_ID) });
		await ensureQwenService(deps, "/models/farsight/qwen2.5-vl-7b");
		expect(deps.install).toHaveBeenCalledWith(QWEN_SERVICE_ID, [
			expect.objectContaining({ destination: "qv/server.mjs" }),
			expect.objectContaining({ destination: "qv/mlx_vlm_server.py" }),
			expect.objectContaining({ destination: "qv/transformers_vlm_server.py" }),
		]);
		expect(deps.writeDataFile).toHaveBeenCalledWith(
			QWEN_SERVICE_ID,
			"config.json",
			JSON.stringify({ modelDir: "/models/farsight/qwen2.5-vl-7b" }),
		);
		expect(deps.start).toHaveBeenCalledWith(QWEN_SERVICE_ID);
		await stopQwenService(deps);
		expect(deps.services.stop).toHaveBeenCalledWith(QWEN_SERVICE_ID);
	});
});

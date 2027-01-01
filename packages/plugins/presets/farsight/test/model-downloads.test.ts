// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import {
	cancelModelDownloads,
	computeDownloadSpeed,
	formatDownloadSpeed,
	getHostDownloads,
	setHostDownloadsHost,
	type HostDownloadItem,
	type HostDownloadsApi,
	MODEL_DOWNLOAD_ITEM_KEY,
	MODEL_DOWNLOAD_STATE_KEY,
	pauseModelDownloads,
	readModelDownloadIds,
	readModelDownloadStates,
	reconcileModelDownloads,
	removeModelDownloads,
	resolveMirror,
	resumeModelDownloads,
	revealModelDownload,
	startModelDownload,
	writeModelDownloadIds,
	writeModelDownloadStates,
} from "../src/model-downloads";
import { DEFAULT_HF_MIRROR, DIRECT_HF_ENDPOINT, LOCAL_MODEL_SPECS } from "../src/model-library";

const whisper = LOCAL_MODEL_SPECS.find((spec) => spec.id === "whisper-base")!;
const eou = LOCAL_MODEL_SPECS.find((spec) => spec.id === "livekit-eou")!;
const streaming = LOCAL_MODEL_SPECS.find((spec) => spec.id === "streaming-asr")!;

function item(overrides: Partial<HostDownloadItem>): HostDownloadItem {
	return {
		id: "dl-1",
		url: "https://hf-mirror.com/file",
		filename: "file.bin",
		path: "D:\\models\\file.bin",
		totalBytes: 100,
		receivedBytes: 0,
		status: "downloading",
		...overrides,
	};
}

function createHost(): HostDownloadsApi & {
	calls: Array<{ op: string; args: unknown[] }>;
	items: HostDownloadItem[];
} {
	const calls: Array<{ op: string; args: unknown[] }> = [];
	const items: HostDownloadItem[] = [];
	let seq = 0;
	const host: HostDownloadsApi & { calls: typeof calls; items: typeof items } = {
		calls,
		items,
		async start(params) {
			calls.push({ op: "start", args: [params] });
			seq += 1;
			const created = item({
				id: `dl-${seq}`,
				url: params.url,
				filename: params.filename ?? "file.bin",
				status: "queued",
			});
			items.push(created);
			return created;
		},
		async pause(id) {
			calls.push({ op: "pause", args: [id] });
		},
		async resume(id) {
			calls.push({ op: "resume", args: [id] });
		},
		async cancel(id) {
			calls.push({ op: "cancel", args: [id] });
		},
		async remove(id, deleteFile) {
			calls.push({ op: "remove", args: [id, deleteFile] });
		},
		async list() {
			return items;
		},
		async showInFolder(id) {
			calls.push({ op: "showInFolder", args: [id] });
		},
		async getDefaultDir() {
			return "D:\\models";
		},
	};
	return host;
}

describe("model download state persistence", () => {
	beforeEach(() => {
		window.localStorage.clear();
	});

	it("shares the settings page persistence keys", () => {
		expect(MODEL_DOWNLOAD_STATE_KEY).toBe("astravia.farsight.model-downloads");
		expect(MODEL_DOWNLOAD_ITEM_KEY).toBe("astravia.farsight.model-download-items");
		writeModelDownloadStates({ sensevoice: "downloading" });
		writeModelDownloadIds({ sensevoice: ["dl-1", "dl-2"] });
		expect(JSON.parse(window.localStorage.getItem(MODEL_DOWNLOAD_STATE_KEY) ?? "{}")).toEqual({
			sensevoice: "downloading",
		});
		expect(JSON.parse(window.localStorage.getItem(MODEL_DOWNLOAD_ITEM_KEY) ?? "{}")).toEqual({
			sensevoice: ["dl-1", "dl-2"],
		});
		expect(readModelDownloadStates()).toEqual({ sensevoice: "downloading" });
		expect(readModelDownloadIds()).toEqual({ sensevoice: ["dl-1", "dl-2"] });
	});

	it("tolerates legacy single-id values and malformed storage", () => {
		window.localStorage.setItem(MODEL_DOWNLOAD_ITEM_KEY, JSON.stringify({ whisper: "dl-9", broken: 42 }));
		expect(readModelDownloadIds()).toEqual({ whisper: ["dl-9"] });
		window.localStorage.setItem(MODEL_DOWNLOAD_STATE_KEY, "not-json");
		expect(readModelDownloadStates()).toEqual({});
	});

	it("exposes the host downloads bridge only after the host injects it", () => {
		setHostDownloadsHost(null);
		expect(getHostDownloads()).toBeNull();
		const host = createHost();
		setHostDownloadsHost(host);
		expect(getHostDownloads()?.start).toBeTypeOf("function");
		setHostDownloadsHost(null);
	});
});

describe("reconcileModelDownloads", () => {
	it("aggregates progress and terminal states across multiple files", () => {
		const ids = { "qwen2.5-vl-7b": ["a", "b"] };
		const downloading = reconcileModelDownloads(
			{ "qwen2.5-vl-7b": "downloading" },
			ids,
			[
				item({ id: "a", status: "downloading", receivedBytes: 10, totalBytes: 100 }),
				item({ id: "b", status: "queued", receivedBytes: 0, totalBytes: 50 }),
			],
		);
		expect(downloading.states["qwen2.5-vl-7b"]).toBe("downloading");
		expect(downloading.progress["qwen2.5-vl-7b"]).toEqual({ receivedBytes: 10, totalBytes: 150 });

		const done = reconcileModelDownloads(downloading.states, ids, [
			item({ id: "a", status: "completed", receivedBytes: 100, totalBytes: 100 }),
			item({ id: "b", status: "completed", receivedBytes: 50, totalBytes: 50 }),
		]);
		expect(done.states["qwen2.5-vl-7b"]).toBe("downloaded");

		const partialFail = reconcileModelDownloads(downloading.states, ids, [
			item({ id: "a", status: "completed", receivedBytes: 100, totalBytes: 100 }),
			item({ id: "b", status: "failed", receivedBytes: 5, totalBytes: 50 }),
		]);
		expect(partialFail.states["qwen2.5-vl-7b"]).toBe("failed");

		const paused = reconcileModelDownloads(downloading.states, ids, [
			item({ id: "a", status: "paused", receivedBytes: 100, totalBytes: 100 }),
			item({ id: "b", status: "paused", receivedBytes: 5, totalBytes: 50 }),
		]);
		expect(paused.states["qwen2.5-vl-7b"]).toBe("paused");
	});

	it("keeps the previous state while only part of the files are registered", () => {
		const result = reconcileModelDownloads({ eou: "downloading" }, { eou: ["a", "b"] }, [
			item({ id: "a", status: "completed", receivedBytes: 100, totalBytes: 100 }),
		]);
		expect(result.states.eou).toBe("downloading");
		expect(result.progress.eou).toEqual({ receivedBytes: 100, totalBytes: 100 });
	});
});

describe("model download orchestration", () => {
	it("uses host-side model source resolution when the host provides it", async () => {
		const host = createHost();
		let requests = 0;
		host.resolveModelSources = async (request) => {
			requests += 1;
			expect(request).toMatchObject({ hfRepo: eou.hfRepo, hfRevision: eou.hfRevision, mirrorMode: "cn" });
			return {
				mirror: "cn",
				endpoint: "https://hf-mirror.com",
				files: [{ url: "https://hf-mirror.com/file", filename: "model.onnx", path: "nested/model.onnx", size: 42 }],
			};
		};
		const fetchImpl = (async () => {
			throw new Error("renderer fetch must not be used when host resolver exists");
		}) as typeof fetch;
		const started = await startModelDownload(eou, { host, mirrorMode: "cn", fetchImpl });
		expect(requests).toBe(1);
		expect(started.mirror.endpoint).toBe("https://hf-mirror.com");
		const startCall = host.calls.find((call) => call.op === "start");
		expect(startCall?.args[0]).toMatchObject({
			url: "https://hf-mirror.com/file",
			relativePath: "nested/model.onnx",
			size: 42,
		});
	});

	it("downloads a single-file model through the chosen mirror and shared directory", async () => {
		const host = createHost();
		let requested = "";
		const fetchImpl = (async (url: string | URL | Request) => {
			requested = String(url);
			return new Response("[]", { status: 200 });
		}) as typeof fetch;
		const started = await startModelDownload(whisper, {
			host,
			mirrorMode: "cn",
			fetchImpl,
		});
		expect(started.mirror).toEqual(DEFAULT_HF_MIRROR);
		expect(started.saveDir).toBe("D:\\models\\farsight\\whisper-base");
		expect(started.ids).toEqual(["dl-1"]);
		expect(requested).toBe(""); // 单文件模型不请求仓库树
		expect(host.calls).toEqual([
			{
				op: "start",
				args: [
					{
						url: "https://hf-mirror.com/ggerganov/whisper.cpp/resolve/main/ggml-base.bin",
						filename: "ggml-base.bin",
						relativePath: "ggml-base.bin",
						overwrite: true,
						saveDir: "D:\\models\\farsight\\whisper-base",
					},
				],
			},
		]);
	});

	it("expands a multi-file model through the repository tree and starts every file", async () => {
		const host = createHost();
		const fetchImpl = (async (url: string | URL | Request) => {
			expect(String(url)).toBe(
				"https://huggingface.co/api/models/livekit/turn-detector/tree/v0.4.1-intl?recursive=true",
			);
			return new Response(
				JSON.stringify([
					{ type: "file", path: "config.json", size: 10 },
					{ type: "file", path: "weights/model.onnx", size: 20 },
				]),
				{ status: 200 },
			);
		}) as typeof fetch;
		const started = await startModelDownload(eou, { host, mirrorMode: "direct", fetchImpl });
		expect(started.mirror).toEqual(DIRECT_HF_ENDPOINT);
		expect(started.ids).toEqual(["dl-1", "dl-2"]);
		expect(host.calls.map((call) => call.op)).toEqual(["start", "start"]);
		expect(host.calls.map((call) => (call.args[0] as { filename: string }).filename)).toEqual([
			"config.json",
			"model.onnx",
		]);
		expect(host.calls.map((call) => (call.args[0] as { relativePath: string }).relativePath)).toEqual([
			"config.json",
			"weights/model.onnx",
		]);
		expect(host.calls.every((call) => (call.args[0] as { overwrite?: boolean }).overwrite === true)).toBe(true);
	});

	it("rejects bundled models and falls back to the CN mirror when auto probing fails", async () => {
		const host = createHost();
		await expect(startModelDownload(streaming, { host })).rejects.toThrow("内置模型无需下载");
		const offline = (async () => {
			throw new Error("offline");
		}) as typeof fetch;
		await expect(resolveMirror("auto", offline)).resolves.toEqual(DEFAULT_HF_MIRROR);
		await expect(resolveMirror("cn", offline)).resolves.toEqual(DEFAULT_HF_MIRROR);
		await expect(resolveMirror("direct", offline)).resolves.toEqual(DIRECT_HF_ENDPOINT);
	});

	it("cancels already-started files when a later file fails to start", async () => {
		const host = createHost();
		const originalStart = host.start;
		let attempt = 0;
		host.start = async (params) => {
			attempt += 1;
			if (attempt === 2) throw new Error("disk full");
			return originalStart(params);
		};
		const fetchImpl = (async () =>
			new Response(
				JSON.stringify([
					{ type: "file", path: "config.json", size: 10 },
					{ type: "file", path: "model.onnx", size: 20 },
				]),
				{ status: 200 },
			)) as typeof fetch;
		await expect(startModelDownload(eou, { host, mirrorMode: "cn", fetchImpl })).rejects.toThrow("disk full");
		expect(host.calls).toContainEqual({ op: "cancel", args: ["dl-1"] });
	});

	it("computes transfer speed from progress samples and formats it", () => {
		expect(computeDownloadSpeed(undefined, 100, 1000)).toBe(0);
		expect(computeDownloadSpeed({ at: 1000, bytes: 100 }, 50, 2000)).toBe(0);
		expect(computeDownloadSpeed({ at: 1000, bytes: 100 }, 100, 2000)).toBe(0);
		expect(computeDownloadSpeed({ at: 1000, bytes: 100 }, 1100, 2000)).toBe(1000);
		expect(computeDownloadSpeed({ at: 1000, bytes: 100 }, 2200, 1500)).toBe(4200);
		expect(formatDownloadSpeed(0)).toBe("");
		expect(formatDownloadSpeed(1536)).toBe("2 KB/s");
		expect(formatDownloadSpeed(3 * 1048576)).toBe("3.0 MB/s");
	});

	it("maps pause, resume, cancel, remove and reveal to host download operations", async () => {
		const host = createHost();
		const ids = ["dl-1", "dl-2"];
		await pauseModelDownloads(host, ids);
		await resumeModelDownloads(host, ids);
		await cancelModelDownloads(host, ids);
		await revealModelDownload(host, ids);
		await removeModelDownloads(host, ids);
		expect(host.calls).toEqual([
			{ op: "pause", args: ["dl-1"] },
			{ op: "pause", args: ["dl-2"] },
			{ op: "resume", args: ["dl-1"] },
			{ op: "resume", args: ["dl-2"] },
			{ op: "cancel", args: ["dl-1"] },
			{ op: "cancel", args: ["dl-2"] },
			{ op: "showInFolder", args: ["dl-1"] },
			{ op: "remove", args: ["dl-1", true] },
			{ op: "remove", args: ["dl-2", true] },
		]);
	});
});

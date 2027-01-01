// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FarsightActivityPanel } from "../src/activity-panel";
import {
	type HostDownloadItem,
	type HostDownloadsApi,
	MODEL_DOWNLOAD_ITEM_KEY,
	MODEL_DOWNLOAD_STATE_KEY,
	setHostDownloadsHost,
} from "../src/model-downloads";
import { ModelLibraryView } from "../src/model-library-view";
import { type FarsightRuntime, setFarsightRuntime } from "../src/runtime";

vi.mock("@astravia-org/plugin-sdk", async () => {
	const zh = (await import("../locales/zh.json")).default as Record<string, string>;
	return {
		useTranslation: () => ({
			locale: "zh",
			t: (key: string, params?: Record<string, string | number>) => {
				const raw = zh[key] ?? key;
				if (!params) return raw;
				return raw.replace(/\{\{(\w+)\}\}/g, (match, name: string) =>
					name in params ? String(params[name]) : match,
				);
			},
		}),
	};
});

function createHost(): HostDownloadsApi & {
	calls: Array<{ op: string; args: unknown[] }>;
	items: HostDownloadItem[];
} {
	const calls: Array<{ op: string; args: unknown[] }> = [];
	const items: HostDownloadItem[] = [];
	let seq = 0;
	const update = (id: string, patch: Partial<HostDownloadItem>): void => {
		const index = items.findIndex((item) => item.id === id);
		if (index >= 0) items[index] = { ...items[index], ...patch };
	};
	const host: HostDownloadsApi & { calls: typeof calls; items: typeof items } = {
		calls,
		items,
		async start(params) {
			calls.push({ op: "start", args: [params] });
			seq += 1;
			const created: HostDownloadItem = {
				id: `dl-${seq}`,
				url: params.url,
				filename: params.filename ?? "file.bin",
				path: `D:\\models\\${params.filename ?? "file.bin"}`,
				totalBytes: 100,
				receivedBytes: 0,
				status: "queued",
			};
			items.push(created);
			return created;
		},
		async pause(id) {
			calls.push({ op: "pause", args: [id] });
			update(id, { status: "paused" });
		},
		async resume(id) {
			calls.push({ op: "resume", args: [id] });
			update(id, { status: "downloading" });
		},
		async cancel(id) {
			calls.push({ op: "cancel", args: [id] });
			update(id, { status: "canceled" });
		},
		async remove(id, deleteFile) {
			calls.push({ op: "remove", args: [id, deleteFile] });
			const index = items.findIndex((item) => item.id === id);
			if (index >= 0) items.splice(index, 1);
		},
		async list() {
			return [...items];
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

function setHost(host: HostDownloadsApi | null): void {
	setHostDownloadsHost(host);
}

const originalFetch = globalThis.fetch;

beforeEach(() => {
	window.localStorage.clear();
	setHost(null);
	globalThis.fetch = (async (input: string | URL | Request) => {
		const url = String(input);
		if (url.includes("127.0.0.1:8081")) return new Response("ok", { status: 200 });
		if (url.includes("huggingface.co/api/models/ggerganov/whisper.cpp")) {
			await new Promise((resolve) => setTimeout(resolve, 250));
			return new Response("{}", { status: 200 });
		}
		if (url.includes("/api/models/ggerganov/whisper.cpp")) return new Response("{}", { status: 200 });
		if (url.includes("/api/models/livekit/turn-detector/tree/")) {
			return new Response(
				JSON.stringify([
					{ type: "file", path: "config.json", size: 10 },
					{ type: "file", path: "nested/model.onnx", size: 20 },
				]),
				{ status: 200 },
			);
		}
		throw new Error(`unexpected fetch ${url}`);
	}) as typeof fetch;
});

afterEach(() => {
	cleanup();
	setHost(null);
	setFarsightRuntime(null);
	globalThis.fetch = originalFetch;
});

describe("ModelLibraryView", () => {
	it("shows catalog health, downloads a model, then reveals and deletes it", async () => {
		const host = createHost();
		setHost(host);
		const { container } = render(<ModelLibraryView />);

		// 目录与运行徽标：8081 健康探测返回 ok，对应 SenseVoice 显示运行中。
		const sensevoiceCard = container.querySelector('[data-model-id="sensevoice"]') as HTMLElement;
		expect(sensevoiceCard).toBeTruthy();
		await waitFor(() => {
			expect(within(sensevoiceCard).getByText("运行中")).toBeTruthy();
		});
		const streamingCard = container.querySelector('[data-model-id="streaming-asr"]') as HTMLElement;
		expect(within(streamingCard).getByText("已内置")).toBeTruthy();
		expect(within(streamingCard).queryByRole("button")).toBeNull();

		const whisperCard = container.querySelector('[data-model-id="whisper-base"]') as HTMLElement;
		fireEvent.click(within(whisperCard).getByRole("button", { name: "下载" }));

vi.mock("@astravia-org/ui/button-group", () => ({
	ButtonGroup: ({ children, ...props }: React.ComponentProps<"div">) => (
		<div data-slot="button-group" {...props}>
			{children}
		</div>
	),
	ButtonGroupItem: ({ label, active, onClick, ...props }: React.ComponentProps<"button"> & { label?: React.ReactNode; active?: boolean }) => (
		<button type="button" aria-pressed={active ? true : undefined} onClick={onClick} {...props}>
			{label}
		</button>
	),
}));

vi.mock("@astravia-org/theme-ui/plugin-ui", () => ({
	SegmentedControl: ({ items, value, onChange }: { items: readonly { key: string; label: string }[]; value: string; onChange: (key: string) => void }) => (
		<div role="tablist">
			{items.map((item) => (
				<button key={item.key} type="button" aria-pressed={item.key === value} onClick={() => onChange(item.key)}>
					{item.label}
				</button>
			))}
		</div>
	),
}));


		await waitFor(() => {
			expect(JSON.parse(window.localStorage.getItem(MODEL_DOWNLOAD_ITEM_KEY) ?? "{}")).toEqual({
				"whisper-base": ["dl-1"],
			});
		});
		expect(JSON.parse(window.localStorage.getItem(MODEL_DOWNLOAD_STATE_KEY) ?? "{}")).toMatchObject({
			"whisper-base": "downloading",
		});
		expect(host.calls[0]).toMatchObject({
			op: "start",
			args: [
				{
					url: "https://hf-mirror.com/ggerganov/whisper.cpp/resolve/main/ggml-base.bin",
					filename: "ggml-base.bin",
					saveDir: "D:\\models\\farsight\\whisper-base",
				},
			],
		});

		// 下载完成：宿主列表更新后，通过焦点刷新同步为已下载并提供定位/删除。
		host.items[0] = { ...host.items[0], status: "completed", receivedBytes: 100, totalBytes: 100 };
		fireEvent(window, new Event("focus"));
		await waitFor(() => {
			expect(within(whisperCard).getByRole("button", { name: "定位" })).toBeTruthy();
		});

		fireEvent.click(within(whisperCard).getByRole("button", { name: "定位" }));
		await waitFor(() => {
			expect(host.calls).toContainEqual({ op: "showInFolder", args: ["dl-1"] });
		});

		fireEvent.click(within(whisperCard).getByRole("button", { name: "删除" }));
		await waitFor(() => {
			expect(host.calls).toContainEqual({ op: "remove", args: ["dl-1", true] });
			expect(within(whisperCard).getByRole("button", { name: "下载" })).toBeTruthy();
		});
		expect(JSON.parse(window.localStorage.getItem(MODEL_DOWNLOAD_ITEM_KEY) ?? "{}")).toEqual({});
		expect(JSON.parse(window.localStorage.getItem(MODEL_DOWNLOAD_STATE_KEY) ?? "{}")).toMatchObject({
			"whisper-base": "idle",
		});
	});

	it("pauses, resumes and cancels an in-flight download", async () => {
		const host = createHost();
		setHost(host);
		const { container } = render(<ModelLibraryView />);
		const card = container.querySelector('[data-model-id="whisper-base"]') as HTMLElement;
		fireEvent.click(within(card).getByRole("button", { name: "下载" }));

		await waitFor(() => {
			expect(JSON.parse(window.localStorage.getItem(MODEL_DOWNLOAD_ITEM_KEY) ?? "{}")).toEqual({
				"whisper-base": ["dl-1"],
			});
		});
		const pauseButton = within(card).getByRole("button", { name: "暂停" }) as HTMLButtonElement;
		expect(pauseButton.disabled).toBe(false);
		fireEvent.click(pauseButton);
		await waitFor(() => {
			expect(host.calls).toContainEqual({ op: "pause", args: ["dl-1"] });
			expect(within(card).getByRole("button", { name: "继续" })).toBeTruthy();
		});

		fireEvent.click(within(card).getByRole("button", { name: "继续" }));
		await waitFor(() => {
			expect(host.calls).toContainEqual({ op: "resume", args: ["dl-1"] });
		});
		await waitFor(() => {
			expect(within(card).getByRole("button", { name: "取消" })).toBeTruthy();
		});

		fireEvent.click(within(card).getByRole("button", { name: "取消" }));
		await waitFor(() => {
			expect(host.calls).toContainEqual({ op: "cancel", args: ["dl-1"] });
			expect(within(card).getByRole("button", { name: "下载" })).toBeTruthy();
		});
		expect(JSON.parse(window.localStorage.getItem(MODEL_DOWNLOAD_STATE_KEY) ?? "{}")).toMatchObject({
			"whisper-base": "canceled",
		});
	});

	it("re-probes model health periodically while the view stays open", async () => {
		let healthCalls = 0;
		globalThis.fetch = (async (input: string | URL | Request) => {
			const url = String(input);
			if (url.includes("127.0.0.1:8081")) healthCalls += 1;
			return new Response("", { status: 500 });
		}) as typeof fetch;
		vi.useFakeTimers();
		try {
			render(<ModelLibraryView />);
			await act(async () => {
				await vi.advanceTimersByTimeAsync(10);
			});
			const before = healthCalls;
			await act(async () => {
				await vi.advanceTimersByTimeAsync(5100);
			});
			expect(healthCalls).toBeGreaterThan(before);
		} finally {
			vi.useRealTimers();
		}
	});

	it("shows transfer speed after download progress advances", async () => {
		const host = createHost();
		setHost(host);
		const nowSpy = vi.spyOn(Date, "now").mockReturnValue(1000);
		try {
			const { container } = render(<ModelLibraryView />);
			const card = container.querySelector('[data-model-id="whisper-base"]') as HTMLElement;
			fireEvent.click(within(card).getByRole("button", { name: "下载" }));
			await waitFor(() => {
				expect(JSON.parse(window.localStorage.getItem(MODEL_DOWNLOAD_ITEM_KEY) ?? "{}")).toEqual({
					"whisper-base": ["dl-1"],
				});
			});
			fireEvent(window, new Event("focus"));
			await waitFor(() => {
				expect(card.textContent).toContain("0 / 0 MB");
			});
			host.items[0] = {
				...host.items[0],
				receivedBytes: 2 * 1048576,
				totalBytes: 4 * 1048576,
				status: "downloading",
			};
			nowSpy.mockReturnValue(3000);
			fireEvent(window, new Event("focus"));
			await waitFor(() => {
				expect(card.textContent).toContain("MB/s");
			});
		} finally {
			nowSpy.mockRestore();
		}
	});

	it("starts and stops the managed EOU service when its weights are downloaded", async () => {
		window.localStorage.setItem(MODEL_DOWNLOAD_STATE_KEY, JSON.stringify({ "livekit-eou": "downloaded" }));
		let running = false;
		const ensure = vi.fn(async () => {
			running = true;
		});
		const stop = vi.fn(async () => {
			running = false;
		});
		setFarsightRuntime({ eouService: { ensure, stop } } as unknown as FarsightRuntime);
		globalThis.fetch = (async (input: string | URL | Request) => {
			const url = String(input);
			if (url === "http://127.0.0.1:8085/") return new Response(running ? "ok" : "down", { status: running ? 200 : 503 });
			return new Response("{}", { status: 200 });
		}) as typeof fetch;
		const { container } = render(<ModelLibraryView />);
		const card = container.querySelector('[data-model-id="livekit-eou"]') as HTMLElement;
		const startButton = await within(card).findByRole("button", { name: "启动" });
		fireEvent.click(startButton);
		await waitFor(() => {
			expect(ensure).toHaveBeenCalledTimes(1);
			expect(within(card).getByRole("button", { name: "停止" })).toBeTruthy();
		});
		fireEvent.click(within(card).getByRole("button", { name: "停止" }));
		await waitFor(() => {
			expect(stop).toHaveBeenCalledTimes(1);
			expect(within(card).getByRole("button", { name: "启动" })).toBeTruthy();
		});
	});

	it("uses runtime service status so start feedback works when the managed service listens on a dynamic port", async () => {
		window.localStorage.setItem(MODEL_DOWNLOAD_STATE_KEY, JSON.stringify({ "livekit-eou": "downloaded" }));
		let phase = "stopped";
		const ensure = vi.fn(async () => {
			phase = "ready";
		});
		const stop = vi.fn(async () => {
			phase = "stopped";
		});
		const status = vi.fn(async () => ({ phase, installed: true }));
		setFarsightRuntime({ eouService: { ensure, stop, status } } as unknown as FarsightRuntime);
		globalThis.fetch = (async () => {
			throw new Error("fixed health port is not used for managed services");
		}) as typeof fetch;
		const { container } = render(<ModelLibraryView />);
		const card = container.querySelector('[data-model-id="livekit-eou"]') as HTMLElement;

		fireEvent.click(await within(card).findByRole("button", { name: "启动" }));

		await waitFor(() => {
			expect(ensure).toHaveBeenCalledTimes(1);
			expect(within(card).getByText("运行中")).toBeTruthy();
			expect(within(card).getByRole("button", { name: "停止" })).toBeTruthy();
		});
		fireEvent.click(within(card).getByRole("button", { name: "停止" }));
		await waitFor(() => {
			expect(stop).toHaveBeenCalledTimes(1);
			expect(within(card).getByRole("button", { name: "启动" })).toBeTruthy();
		});
	});

	it("downloads every file of a multi-file model into its own directory", async () => {
		const host = createHost();
		setHost(host);
		const { container } = render(<ModelLibraryView />);
		const card = container.querySelector('[data-model-id="livekit-eou"]') as HTMLElement;
		fireEvent.click(within(card).getByRole("button", { name: "下载" }));

		await waitFor(() => {
			expect(JSON.parse(window.localStorage.getItem(MODEL_DOWNLOAD_ITEM_KEY) ?? "{}")).toEqual({
				"livekit-eou": ["dl-1", "dl-2"],
			});
		});
		const starts = host.calls.filter((call) => call.op === "start");
		expect(starts).toHaveLength(2);
		expect(starts[0].args[0]).toMatchObject({
			url: "https://hf-mirror.com/livekit/turn-detector/resolve/v0.4.1-intl/config.json",
			filename: "config.json",
			saveDir: "D:\\models\\farsight\\livekit-eou",
		});
		expect(starts[1].args[0]).toMatchObject({
			url: "https://hf-mirror.com/livekit/turn-detector/resolve/v0.4.1-intl/nested/model.onnx",
			filename: "model.onnx",
			saveDir: "D:\\models\\farsight\\livekit-eou",
		});
	});
});

describe("activity panel model library entry", () => {
	it("keeps the overview free of the model library and opens it from its own tab", () => {
		render(<FarsightActivityPanel />);
		expect(screen.queryByRole("button", { name: /本地模型库/ })).toBeNull();
		expect(screen.queryByText("下载源")).toBeNull();
		fireEvent.click(screen.getByRole("button", { name: "模型库" }));
		expect(screen.getByText("下载源")).toBeTruthy();
		expect(screen.getByText(/未提供下载管理器/)).toBeTruthy();
	});
});


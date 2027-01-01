// @vitest-environment jsdom
/**
 * 设置页「千里眼」：四个分区标题走本地化键，偏好开关写入与插件共享的 localStorage 键。
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const headerCalls: { title: string; description?: string }[] = [];
const navigateCalls: unknown[] = [];

vi.mock("@tanstack/react-router", () => ({
	useNavigate: () => (options: unknown) => {
		navigateCalls.push(options);
	},
}));

vi.mock("./useSettingsPageHeader.js", () => ({
	useSettingsPageHeader: (input: { title: string; description?: string }) => {
		headerCalls.push(input);
	},
}));

vi.mock("react-i18next", () => ({
	useTranslation: () => ({ t: (key: string) => key }),
}));

vi.mock("@astravia-org/theme-ui/settings", () => ({
	SettingsPageShellView: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
	SettingSection: ({ title, children }: { title?: string; children: React.ReactNode }) => (
		<section aria-label={title}>
			<h2>{title}</h2>
			{children}
		</section>
	),
	SettingRow: ({ title, description, titleBadge, children }: { title?: string; description?: string; titleBadge?: React.ReactNode; children: React.ReactNode }) => (
		<div>
			<span>{title}</span>
			{titleBadge}
			{description ? <span>{description}</span> : null}
			{children}
		</div>
	),
	MotionSelect: ({
		value,
		onValueChange,
		options,
		"aria-label": ariaLabel,
	}: {
		value: string;
		onValueChange: (next: string) => void;
		options: readonly { value: string; label: string }[];
		"aria-label"?: string;
	}) => (
		<select aria-label={ariaLabel} value={value} onChange={(event) => onValueChange(event.currentTarget.value)}>
			{options.map((option) => (
				<option key={option.value} value={option.value}>
					{option.label}
				</option>
			))}
		</select>
	),
}));

vi.mock("@astravia-org/ui", () => ({
	cn: (...parts: Array<string | false | null | undefined>) => parts.filter(Boolean).join(" "),
	Button: ({ children, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement>) => (
		<button type="button" {...props}>
			{children}
		</button>
	),
	Switch: ({
		checked,
		onCheckedChange,
		"aria-label": ariaLabel,
	}: {
		checked: boolean;
		onCheckedChange: (next: boolean) => void;
		"aria-label"?: string;
	}) => (
		<input
			type="checkbox"
			role="switch"
			aria-label={ariaLabel}
			checked={checked}
			onChange={(event) => onCheckedChange(event.currentTarget.checked)}
		/>
	),
}));

const { FarsightSettings } = await import("./FarsightSettings.js");

function installAstraviaStub(): void {
	Object.assign(window, {
		astravia: {
			speechInput: {
				getStatus: vi.fn().mockResolvedValue({ supported: true, phase: "ready", modelId: "zipformer" }),
				start: vi.fn(),
				pushAudio: vi.fn(),
				stop: vi.fn(),
				cancel: vi.fn(),
				onEvent: vi.fn(() => () => undefined),
			},
			permissions: {
				checkAll: vi.fn().mockResolvedValue({
					microphone: "granted",
					accessibility: "granted",
					screenRecording: "granted",
				}),
				openPane: vi.fn(),
			},
			downloads: {
				getDefaultDir: vi.fn().mockResolvedValue("C:/downloads"),
				resolveModelSources: vi.fn().mockResolvedValue({
					mirror: "cn",
					endpoint: "https://hf-mirror.com",
					files: [
						{
							url: "https://hf-mirror.com/ggerganov/whisper.cpp/resolve/main/ggml-base.bin",
							filename: "ggml-base.bin",
							path: "ggml-base.bin",
							size: 1024,
						},
					],
				}),
				start: vi.fn(),
				list: vi.fn().mockResolvedValue([]),
				pause: vi.fn(),
				resume: vi.fn(),
				cancel: vi.fn(),
				remove: vi.fn(),
				showInFolder: vi.fn(),
			},
		},
	});
}

beforeEach(() => {
	headerCalls.length = 0;
	navigateCalls.length = 0;
	window.localStorage.clear();
	Object.defineProperty(navigator, "platform", { configurable: true, value: "MacIntel" });
	Object.defineProperty(navigator, "userAgent", { configurable: true, value: "Mozilla/5.0 (Macintosh)" });
	installAstraviaStub();
	vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
});

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
});

describe("FarsightSettings", () => {
	it("renders the four localized section titles and page header", () => {
		render(<FarsightSettings />);

		expect(headerCalls.at(-1)).toMatchObject({
			title: "tabFarsight",
			description: "farsight.description",
			action: expect.anything(),
		});
		for (const titleKey of [
			"section_farsight-permissions",
			"section_farsight-brain",
			"section_farsight-prefs",
			"section_farsight-models",
		]) {
			expect(screen.getByRole("heading", { level: 2, name: titleKey })).toBeTruthy();
		}
		// 与参考实现一致：直接展示跨应用所需的两项权限状态，同时保留统一权限管理入口。
		expect(screen.getByText("farsight.permission.accessibility")).toBeTruthy();
		expect(screen.getByText("farsight.permission.screen")).toBeTruthy();
		expect(screen.getByText("farsight.permission.crossApp")).toBeTruthy();
		expect(screen.queryByText("farsight.permission.micManaged")).toBeNull();
	});

	it("shows real microphone status with an option to authorize it", async () => {
		const permissions = window.astravia.permissions as unknown as {
			checkAll: ReturnType<typeof vi.fn>;
			openPane: ReturnType<typeof vi.fn>;
		};
		permissions.checkAll.mockResolvedValue({
			microphone: "denied",
			accessibility: "granted",
			screenRecording: "granted",
		});
		render(<FarsightSettings />);
		const authorize = await screen.findByRole("button", { name: "farsight.permission.openMicrophone" });
		fireEvent.click(authorize);
		expect(permissions.openPane).toHaveBeenCalledWith("microphone");
	});

	it("opens the specific system pane from the accessibility and screen rows", async () => {
		const permissions = window.astravia.permissions as unknown as {
			checkAll: ReturnType<typeof vi.fn>;
			openPane: ReturnType<typeof vi.fn>;
		};
		permissions.checkAll.mockResolvedValue({
			microphone: "granted",
			accessibility: "denied",
			screenRecording: "denied",
		});
		render(<FarsightSettings />);
		const buttons = await screen.findAllByRole("button", { name: "farsight.permission.open" });
		expect(buttons).toHaveLength(2);
		fireEvent.click(buttons[0] as HTMLElement);
		fireEvent.click(buttons[1] as HTMLElement);
		expect(permissions.openPane).toHaveBeenNthCalledWith(1, "accessibility");
		expect(permissions.openPane).toHaveBeenNthCalledWith(2, "screen-recording");
	});

	it("navigates to unified permission settings for cross-app permissions", async () => {
		render(<FarsightSettings />);
		fireEvent.click(screen.getByRole("button", { name: "farsight.permission.openPermissions" }));
		expect(navigateCalls).toEqual([{ to: "/settings/$tab", params: { tab: "permissions" }, search: {} }]);
	});

	it("shows the host speech input status", async () => {
		const speechInput = window.astravia.speechInput as unknown as { getStatus: ReturnType<typeof vi.fn> };
		speechInput.getStatus.mockResolvedValue({
			supported: true,
			phase: "unavailable",
			modelId: "zipformer",
			errorCode: "bundled-model-missing",
		});
		render(<FarsightSettings />);
		expect(await screen.findByText("farsight.permission.speechUnavailable")).toBeTruthy();
	});

	it("reconciles a downloaded model from the host download list and removes it", async () => {
		const downloads = window.astravia.downloads as unknown as {
			list: ReturnType<typeof vi.fn>;
			remove: ReturnType<typeof vi.fn>;
		};
		downloads.list.mockResolvedValue([
			{
				id: "dl-whisper",
				url: "https://hf-mirror.com/file",
				filename: "ggml-base.bin",
				path: "C:/downloads/farsight/whisper-base/ggml-base.bin",
				totalBytes: 10,
				receivedBytes: 10,
				status: "completed",
				createdAt: 1,
			},
		]);
		render(<FarsightSettings />);

		expect(await screen.findByText("farsight.models.state.downloaded")).toBeTruthy();
		fireEvent.click(screen.getByRole("button", { name: "farsight.models.remove" }));
		expect(downloads.remove).toHaveBeenCalledWith("dl-whisper", true);
	});

	it("shows download speed when a model download advances", async () => {
		const downloads = window.astravia.downloads as unknown as { list: ReturnType<typeof vi.fn> };
		const item = {
			id: "dl-1",
			url: "https://hf-mirror.com/file",
			filename: "ggml-base.bin",
			path: "C:/downloads/farsight/whisper-base/ggml-base.bin",
			totalBytes: 4 * 1048576,
			receivedBytes: 0,
			status: "downloading",
			createdAt: 1,
		};
		downloads.list.mockResolvedValue([item]);
		const nowSpy = vi.spyOn(Date, "now").mockReturnValue(1000);
		try {
			render(<FarsightSettings />);
			await waitFor(() => {
				expect(screen.getByText(/0 \/ 4 MB/)).toBeTruthy();
			});
			downloads.list.mockResolvedValue([{ ...item, receivedBytes: 2 * 1048576 }]);
			nowSpy.mockReturnValue(3000);
			fireEvent(window, new Event("focus"));
			await waitFor(() => {
				expect(screen.getByText(/MB\/s/)).toBeTruthy();
			});
		} finally {
			nowSpy.mockRestore();
		}
	});

	it("defaults to following the host Agent model and lists local alternatives", () => {
		render(<FarsightSettings />);
		const select = screen.getByLabelText("farsight.brain.model") as HTMLSelectElement;
		expect(select.value).toBe("host-agent");
		expect(screen.getByRole("option", { name: "farsight.brain.host" })).toBeTruthy();
	});

	it("lists detected Ollama vision models in the vision model selector", async () => {
		vi.stubGlobal(
			"fetch",
			vi.fn(async (input: string | URL | Request) => {
				const url = String(input);
				if (url === "http://127.0.0.1:11434/api/tags") {
					return new Response(
						JSON.stringify({ models: [{ name: "qwen2.5vl:7b" }, { name: "llama3:8b" }] }),
						{ status: 200, headers: { "content-type": "application/json" } },
					);
				}
				throw new Error(`unexpected fetch ${url}`);
			}),
		);
		render(<FarsightSettings />);
		const option = await screen.findByRole("option", { name: /qwen2\.5vl:7b/ });
		expect((option as HTMLOptionElement).value).toBe("local-ollama:qwen2.5vl:7b");
		expect(screen.queryByRole("option", { name: /llama3:8b/ })).toBeNull();
		const select = screen.getByLabelText("farsight.brain.model") as HTMLSelectElement;
		fireEvent.change(select, { target: { value: "local-ollama:qwen2.5vl:7b" } });
		expect(window.localStorage.getItem("astravia.farsight.vision-model")).toBe("local-ollama:qwen2.5vl:7b");
	});

	it("shows a downloaded local vision model with its state and lets the user select it", async () => {
		const downloads = window.astravia.downloads as unknown as { list: ReturnType<typeof vi.fn> };
		downloads.list.mockResolvedValue([
			{
				id: "dl-vlm",
				url: "https://hf-mirror.com/model.safetensors",
				filename: "model.safetensors",
				path: "C:/downloads/farsight/qwen2.5-vl-7b/model.safetensors",
				totalBytes: 10,
				receivedBytes: 10,
				status: "completed",
				createdAt: 1,
			},
		]);
		render(<FarsightSettings />);
		const option = await screen.findByRole("option", { name: /farsight\.brain\.builtin/ });
		expect((option as HTMLOptionElement).value).toBe("builtin-local:qwen2.5-vl-7b");
		fireEvent.change(screen.getByLabelText("farsight.brain.model"), {
			target: { value: "builtin-local:qwen2.5-vl-7b" },
		});
		expect(window.localStorage.getItem("astravia.farsight.vision-model")).toBe("builtin-local:qwen2.5-vl-7b");
	});

	it("starts the managed EOU service from the settings model library", async () => {
		const downloads = window.astravia.downloads as unknown as { list: ReturnType<typeof vi.fn> };
		downloads.list.mockResolvedValue([
			{
				id: "dl-eou",
				url: "https://hf-mirror.com/languages.json",
				filename: "languages.json",
				path: "C:/downloads/farsight/livekit-eou/languages.json",
				totalBytes: 1,
				receivedBytes: 1,
				status: "completed",
				createdAt: 1,
			},
		]);
		let phase = "stopped";
		const ensure = vi.fn(async () => {
			phase = "ready";
		});
		const stop = vi.fn(async () => {
			phase = "stopped";
		});
		const status = vi.fn(async () => ({ phase, installed: true }));
		const holder = globalThis as unknown as Record<string, unknown>;
		holder.__astraviaFarsightRuntime_v1 = { eouService: { ensure, stop, status } };
		try {
			render(<FarsightSettings />);
			const start = await screen.findByRole("button", { name: "farsight.models.start" });
			fireEvent.click(start);
			await waitFor(() => expect(ensure).toHaveBeenCalledTimes(1));
			expect(await screen.findByRole("button", { name: "farsight.models.stop" })).toBeTruthy();
			expect(screen.getByText("farsight.models.running")).toBeTruthy();
		} finally {
			delete holder.__astraviaFarsightRuntime_v1;
		}
	});

	it("hides manual permission rows on Windows and offers the built-in Transformers vision model", async () => {
		Object.defineProperty(navigator, "platform", { configurable: true, value: "Win32" });
		Object.defineProperty(navigator, "userAgent", { configurable: true, value: "Mozilla/5.0 (Windows NT 10.0; Win64; x64)" });
		render(<FarsightSettings />);
		expect(screen.queryByText("farsight.permission.accessibility")).toBeNull();
		expect(screen.queryByText("farsight.permission.screen")).toBeNull();
		expect(screen.queryByText("farsight.permission.crossApp")).toBeNull();
		expect(await screen.findByText(/farsight\.models\.role\.vlmWin/)).toBeTruthy();
		expect(screen.getByText("Qwen2.5-VL-3B-Instruct")).toBeTruthy();
		expect(screen.queryByText("farsight.models.ollamaMode")).toBeNull();
	});

	it("does not overlap download reconcile polls while a host list call is still pending", async () => {
		vi.useFakeTimers();
		try {
			const downloads = window.astravia.downloads as unknown as { list: ReturnType<typeof vi.fn> };
			let resolveList: ((items: unknown[]) => void) | undefined;
			downloads.list.mockReturnValueOnce(
				new Promise<unknown[]>((resolve) => {
					resolveList = resolve;
				}),
			);
			render(<FarsightSettings />);
			await act(async () => {
				await vi.advanceTimersByTimeAsync(10);
			});
			expect(downloads.list).toHaveBeenCalledTimes(1);
			await act(async () => {
				await vi.advanceTimersByTimeAsync(1600);
				await vi.advanceTimersByTimeAsync(1600);
			});
			expect(downloads.list).toHaveBeenCalledTimes(1);
			await act(async () => {
				resolveList?.([]);
				await Promise.resolve();
			});
			await act(async () => {
				await vi.advanceTimersByTimeAsync(1600);
			});
			expect(downloads.list).toHaveBeenCalledTimes(2);
		} finally {
			vi.useRealTimers();
		}
	});

	it("polls permissions while the page stays open", async () => {
		vi.useFakeTimers();
		try {
			render(<FarsightSettings />);
			const checkAll = window.astravia.permissions.checkAll as unknown as ReturnType<typeof vi.fn>;
			await act(async () => {
				await vi.advanceTimersByTimeAsync(10);
			});
			checkAll.mockClear();
			await act(async () => {
				await vi.advanceTimersByTimeAsync(1600);
			});
			expect(checkAll.mock.calls.length).toBeGreaterThanOrEqual(1);
		} finally {
			vi.useRealTimers();
		}
	});

	it("re-probes model health periodically while the page stays open", async () => {
		const calls: string[] = [];
		vi.stubGlobal(
			"fetch",
			vi.fn(async (input: string | URL | Request) => {
				calls.push(String(input));
				return new Response("", { status: 500 });
			}),
		);
		vi.useFakeTimers();
		try {
			render(<FarsightSettings />);
			await act(async () => {
				await vi.advanceTimersByTimeAsync(10);
			});
			const countHealth = (): number =>
				calls.filter((url) => url.includes("127.0.0.1:") && !url.includes("11434")).length;
			const before = countHealth();
			await act(async () => {
				await vi.advanceTimersByTimeAsync(5100);
			});
			expect(countHealth()).toBeGreaterThan(before);
		} finally {
			vi.useRealTimers();
		}
	});

	it("writes the control target preference", () => {
		render(<FarsightSettings />);
		const select = screen.getByLabelText("farsight.prefs.controlTarget") as HTMLSelectElement;
		fireEvent.change(select, { target: { value: "frontmost" } });
		expect(window.localStorage.getItem("astravia.farsight.control-target")).toBe("frontmost");
	});

	it("surfaces the host model source failure instead of silently marking the model failed", async () => {
		const downloads = window.astravia.downloads as unknown as {
			resolveModelSources: ReturnType<typeof vi.fn>;
			start: ReturnType<typeof vi.fn>;
		};
		downloads.resolveModelSources.mockRejectedValueOnce(new Error("模型文件清单读取失败（HTTP 403）"));
		render(<FarsightSettings />);
		const download = (await screen.findAllByRole("button", { name: "farsight.models.download" }))[0];
		fireEvent.click(download!);
		expect(await screen.findByText("模型文件清单读取失败（HTTP 403）")).toBeTruthy();
		expect(downloads.start).not.toHaveBeenCalled();
	});

	it("disables MLX-only models on unsupported platforms", async () => {
		Object.defineProperty(navigator, "platform", { configurable: true, value: "Linux x86_64" });
		Object.defineProperty(navigator, "userAgent", { configurable: true, value: "Mozilla/5.0 (X11; Linux x86_64)" });
		render(<FarsightSettings />);
		const row = (await screen.findByText("AmphionLive")).closest("div") as HTMLElement;
		expect(within(row).getByText("farsight.models.state.unsupported")).toBeTruthy();
		expect(within(row).queryByRole("button", { name: "farsight.models.download" })).toBeNull();
	});

	it("configures a custom local vision endpoint and enables browser speech when available", () => {
		const scope = globalThis as unknown as { webkitSpeechRecognition?: unknown };
		const previous = scope.webkitSpeechRecognition;
		scope.webkitSpeechRecognition = class {};
		try {
			window.localStorage.setItem("astravia.farsight.vision-model", "local-custom:qwen2.5vl:7b");
			render(<FarsightSettings />);
			const url = screen.getByLabelText("farsight.brain.customVisionUrl") as HTMLInputElement;
			expect(url.value).toBe("http://127.0.0.1:11434/v1/chat/completions");
			fireEvent.change(url, {
				target: { value: "http://127.0.0.1:8000/v1/chat/completions" },
			});
			expect(window.localStorage.getItem("astravia.farsight.custom-vision-url")).toBe(
				"http://127.0.0.1:8000/v1/chat/completions",
			);
			const stt = screen.getByLabelText("farsight.prefs.stt") as HTMLSelectElement;
			const option = within(stt).getByRole("option", {
				name: "farsight.prefs.sttBrowser",
			}) as HTMLOptionElement;
			expect(option.disabled).toBe(false);
		} finally {
			if (previous === undefined) delete scope.webkitSpeechRecognition;
			else scope.webkitSpeechRecognition = previous;
		}
	});

	it("writes the shared preference key when the screen control switch is toggled", () => {
		render(<FarsightSettings />);

		const toggle = screen.getByRole("switch", { name: "farsight.prefs.screenControl" }) as HTMLInputElement;
		expect(toggle.checked).toBe(true);

		fireEvent.click(toggle);

		expect(window.localStorage.getItem("astravia.farsight.screen-control")).toBe("0");
		expect(toggle.checked).toBe(false);
	});
});

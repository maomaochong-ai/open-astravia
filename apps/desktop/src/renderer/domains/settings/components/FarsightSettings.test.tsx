// @vitest-environment jsdom
/**
 * 设置页「千里眼」：四个分区标题走本地化键，偏好开关写入与插件共享的 localStorage 键。
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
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
	SettingRow: ({ title, children }: { title?: string; children: React.ReactNode }) => (
		<div>
			<span>{title}</span>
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

		expect(headerCalls.at(-1)).toEqual({
			title: "tabFarsight",
			description: "farsight.description",
		});
		for (const titleKey of [
			"section_farsight-permissions",
			"section_farsight-brain",
			"section_farsight-prefs",
			"section_farsight-models",
		]) {
			expect(screen.getByRole("heading", { level: 2, name: titleKey })).toBeTruthy();
		}
		// 系统权限区不再重复展示辅助功能/屏幕录制行，而是指向统一的权限管理页。
		expect(screen.queryByText("farsight.permission.accessibility")).toBeNull();
		expect(screen.queryByText("farsight.permission.screen")).toBeNull();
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

	it("writes the shared preference key when the screen control switch is toggled", () => {
		render(<FarsightSettings />);

		const toggle = screen.getByRole("switch", { name: "farsight.prefs.screenControl" }) as HTMLInputElement;
		expect(toggle.checked).toBe(true);

		fireEvent.click(toggle);

		expect(window.localStorage.getItem("astravia.farsight.screen-control")).toBe("0");
		expect(toggle.checked).toBe(false);
	});
});

// @vitest-environment jsdom
/**
 * 设置 → 环境 → 开发工具。
 * Git：没装时按平台给出安装引导，装好或重新检测后显示版本。
 * 命令 Shell：在舞台里换壳、填自定义路径、重新探测。
 */
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
const platform = vi.hoisted(() => ({ isMac: true, isWindows: false }));
vi.mock("@shared/lib/platform", () => platform);
vi.mock("./recordSettingsUsage", () => ({ recordSettingsUsage: vi.fn() }));

const { EnvironmentSettings } = await import("./EnvironmentSettings");
const { GIT_DOWNLOAD_URL } = await import("./useEnvironmentSettingsModel");

type GitStatus = {
	available: boolean;
	source?: "managed" | "system";
	version?: string;
	install:
		| { kind: "xcode-clt" }
		| { kind: "managed-download"; version: string }
		| { kind: "package-manager"; command: string | null }
		| { kind: "manual" };
};

const runtime = { ready: true, supported: true, recommendedVersion: "1", managedVersion: "1", activeSource: "managed" };

function statusWith(git: GitStatus) {
	return {
		node: { ...runtime, type: "node" },
		python: { ...runtime, type: "python" },
		git,
		mirrors: { npmRegistry: "npm", pipIndexUrl: "pip" },
	};
}

function mockAstravia(git: GitStatus) {
	const api = {
		runtimes: {
			getStatus: vi.fn(async () => statusWith(git)),
			reinstall: vi.fn(),
			redetect: vi.fn(async () => statusWith(git)),
			installGit: vi.fn(async () => git),
		},
		shell: { openExternal: vi.fn(async () => undefined) },
	};
	(window as unknown as { astravia: unknown }).astravia = api;
	return api;
}

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
});

describe("EnvironmentSettings · Git", () => {
	it("macOS: opens the system installer, then shows the version after checking again", async () => {
		const user = userEvent.setup();
		const api = mockAstravia({ available: false, install: { kind: "xcode-clt" } });
		render(<EnvironmentSettings />);

		expect(await screen.findByText("environmentGit.missing")).toBeTruthy();
		expect(screen.getByText("environmentGit.xcodeHint")).toBeTruthy();

		await user.click(screen.getByRole("button", { name: "environmentGit.installXcode" }));
		expect(api.runtimes.installGit).toHaveBeenCalledOnce();
		expect(await screen.findByText("environmentGit.xcodeLaunched")).toBeTruthy();

		api.runtimes.redetect.mockResolvedValueOnce(
			statusWith({ available: true, source: "system", version: "2.39.5", install: { kind: "xcode-clt" } }),
		);
		await user.click(screen.getByRole("button", { name: "environmentGit.redetect" }));

		expect(await screen.findByText("ready · 2.39.5")).toBeTruthy();
		expect(screen.queryByRole("button", { name: "environmentGit.installXcode" })).toBeNull();
	});

	it("Windows: installs MinGit for Astravia and marks it as Astravia-only", async () => {
		const user = userEvent.setup();
		const api = mockAstravia({ available: false, install: { kind: "managed-download", version: "2.55.0.5" } });
		let finish: (value: GitStatus) => void = () => undefined;
		api.runtimes.installGit.mockImplementationOnce(
			() =>
				new Promise<GitStatus>((resolve) => {
					finish = resolve;
				}),
		);
		render(<EnvironmentSettings />);

		await user.click(await screen.findByRole("button", { name: "environmentGit.installManaged" }));
		expect(screen.getByText("environmentGit.installing")).toBeTruthy();
		expect(screen.getByRole("button", { name: /environmentGit.installManaged/ }).hasAttribute("disabled")).toBe(true);

		finish({
			available: true,
			source: "managed",
			version: "2.55.0.5",
			install: { kind: "managed-download", version: "2.55.0.5" },
		});
		expect(await screen.findByText("ready · 2.55.0.5 · environmentGit.managedSuffix")).toBeTruthy();
	});

	it("Windows: links to the official installer for a system-wide Git", async () => {
		const user = userEvent.setup();
		const api = mockAstravia({ available: false, install: { kind: "managed-download", version: "2.55.0.5" } });
		render(<EnvironmentSettings />);

		await user.click(await screen.findByRole("button", { name: "environmentGit.download" }));
		expect(api.shell.openExternal).toHaveBeenCalledWith(GIT_DOWNLOAD_URL);
	});

	it("Linux: shows the package manager command and copies it", async () => {
		const user = userEvent.setup();
		const writeText = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
		mockAstravia({ available: false, install: { kind: "package-manager", command: "sudo apt install git" } });
		render(<EnvironmentSettings />);

		expect(await screen.findByText("sudo apt install git")).toBeTruthy();
		expect(screen.queryByRole("button", { name: "environmentGit.installXcode" })).toBeNull();

		await user.click(screen.getByRole("button", { name: "environmentGit.copy" }));
		expect(writeText).toHaveBeenCalledWith("sudo apt install git");
		expect(await screen.findByRole("button", { name: "environmentGit.copied" })).toBeTruthy();
	});

	it("surfaces a failed install instead of swallowing it", async () => {
		const user = userEvent.setup();
		const api = mockAstravia({ available: false, install: { kind: "managed-download", version: "2.55.0.5" } });
		api.runtimes.installGit.mockRejectedValueOnce(new Error("HTTP 404"));
		render(<EnvironmentSettings />);

		await user.click(await screen.findByRole("button", { name: "environmentGit.installManaged" }));
		await waitFor(() => expect(screen.getByText("HTTP 404")).toBeTruthy());
		expect(screen.getByText("environmentGit.missing")).toBeTruthy();
	});
});

describe("EnvironmentSettings · 命令 Shell", () => {
	const ZSH = { path: "/bin/zsh", name: "zsh", kind: "posix" };
	const BASH = { path: "/bin/bash", name: "bash", kind: "posix" };

	function mockShells(setShellPath: (path: string | null) => Promise<void>) {
		const api = mockAstravia({ available: true, source: "system", version: "2.39.5", install: { kind: "manual" } });
		const candidates = [ZSH];
		Object.assign(api.runtimes, {
			listShellCandidates: async () => [...candidates],
			getShellPath: async () => null,
			setShellPath,
		});
		return candidates;
	}

	const selectedCard = (stage: HTMLElement) => within(stage).getByRole("radio", { checked: true }).textContent;

	it("在舞台里选一个壳、再填自定义路径，都立即保存，舞台一直开着；关闭后焦点回到「更改」", async () => {
		const user = userEvent.setup();
		const saved: Array<string | null> = [];
		mockShells(async (path) => {
			saved.push(path);
		});
		render(<EnvironmentSettings />);

		await user.click(await screen.findByRole("button", { name: "shellChange" }));
		const stage = screen.getByRole("dialog", { name: "shellChooseTitle" });
		expect(selectedCard(stage)).toContain("shellAuto");

		await user.click(await within(stage).findByRole("radio", { name: /zsh/ }));
		await waitFor(() => expect(selectedCard(stage)).toContain("/bin/zsh"));

		await user.type(within(stage).getByRole("textbox", { name: "shellCustomPath" }), " /opt/fish {Enter}");
		await waitFor(() => expect(selectedCard(stage)).toContain("/opt/fish"));
		expect(saved).toEqual(["/bin/zsh", "/opt/fish"]);

		await user.click(within(stage).getByRole("button", { name: "close" }));
		expect(screen.queryByRole("dialog")).toBeNull();
		expect(document.activeElement).toBe(screen.getByRole("button", { name: "shellChange" }));
	});

	it("重新探测后新装的壳出现在舞台里；保存失败时说明原因，选中项不变", async () => {
		const user = userEvent.setup();
		const candidates = mockShells(async () => {
			throw new Error("settings file is read-only");
		});
		render(<EnvironmentSettings />);

		await user.click(await screen.findByRole("button", { name: "shellChange" }));
		const stage = screen.getByRole("dialog");
		candidates.push(BASH);
		await user.click(within(stage).getByRole("button", { name: "shellRefresh" }));
		await user.click(await within(stage).findByRole("radio", { name: /bash/ }));

		expect((await within(stage).findByRole("alert")).textContent).toBe("settings file is read-only");
		expect(selectedCard(stage)).toContain("shellAuto");
	});

	it("macOS 上的说明讲的是 macOS：自动选择用什么、zsh 读哪份配置", async () => {
		const user = userEvent.setup();
		mockShells(async () => undefined);
		render(<EnvironmentSettings />);

		expect(await screen.findByText("shellPlatform.mac.autoHint")).toBeTruthy();
		await user.click(screen.getByRole("button", { name: "shellChange" }));
		const stage = screen.getByRole("dialog");
		expect(within(stage).getByText("shellPlatform.mac.chooseDescription")).toBeTruthy();
		expect(within(stage).getByPlaceholderText("shellPlatform.mac.customPathPlaceholder")).toBeTruthy();

		await user.click(await within(stage).findByRole("radio", { name: /shellHint\.zsh/ }));
		await waitFor(() => expect(selectedCard(stage)).toContain("/bin/zsh"));
		await user.click(within(stage).getByRole("button", { name: "close" }));
		expect(screen.getByText("shellHint.zsh")).toBeTruthy();
	});
});

// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SandboxDirectories, SandboxDirectoryProblem } from "@/shared/sandbox-directories";
import zhCommon from "../../../../shared/i18n/locales/zh/common.json";
import zh from "../../../../shared/i18n/locales/zh/settings.json";
import { SandboxDirectoriesSection } from "./SandboxDirectoriesSection";

vi.mock("react-i18next", () => {
	const lookup = (key: string): string => {
		const [source, path] = key.startsWith("common:") ? [zhCommon, key.slice(7)] : [zh, key];
		let node: unknown = source;
		for (const part of path.split(".")) node = (node as Record<string, unknown> | undefined)?.[part];
		return typeof node === "string" ? node : key;
	};
	const t = (key: string, options?: Record<string, unknown>) =>
		lookup(key).replace(/\{\{(\w+)\}\}/g, (_match, name: string) => String(options?.[name]));
	return { useTranslation: () => ({ t }) };
});

/** 主进程的内存替身：保存按字段合并，重新打开设置页读到的就是保存结果。 */
function installMain(options: { stored?: SandboxDirectories; picked?: string; problem?: SandboxDirectoryProblem } = {}) {
	const state = { stored: options.stored ?? { readable: [], writable: [] } };
	(window as unknown as { astravia: unknown }).astravia = {
		config: {
			get: async () => ({ sandboxDirectories: state.stored }),
			set: async (patch: { sandboxDirectories: Partial<SandboxDirectories> }) => {
				state.stored = { ...state.stored, ...patch.sandboxDirectories };
			},
			checkSandboxDirectory: async () => options.problem ?? null,
		},
		dialog: { selectFolder: async () => options.picked ?? null },
	};
	return state;
}

afterEach(cleanup);

describe("沙箱可访问的目录", () => {
	it("选文件夹、保存、重新打开仍在，再删除", async () => {
		const main = installMain({ picked: "D:\\data\\memory" });
		const page = render(<SandboxDirectoriesSection />);

		await userEvent.click(screen.getByRole("button", { name: "添加可读写的目录" }));
		await userEvent.click(screen.getByRole("button", { name: "选择文件夹" }));
		await userEvent.click(screen.getByRole("button", { name: "保存" }));
		await waitFor(() => expect(main.stored).toEqual({ readable: [], writable: ["D:\\data\\memory"] }));

		page.unmount();
		render(<SandboxDirectoriesSection />);
		const list = await screen.findByRole("list", { name: "可读写的目录" });
		expect(within(list).getByText("D:\\data\\memory")).toBeTruthy();
		expect(screen.queryByRole("list", { name: "只读的目录" })).toBeNull();

		await userEvent.click(screen.getByRole("button", { name: "删除 D:\\data\\memory" }));
		await waitFor(() => expect(main.stored.writable).toEqual([]));
	});

	it("目录不安全时说明原因、保留输入，不保存", async () => {
		const main = installMain({ problem: "too-broad" });
		render(<SandboxDirectoriesSection />);

		await userEvent.click(screen.getByRole("button", { name: "添加只读的目录" }));
		await userEvent.type(screen.getByRole("textbox", { name: "添加只读的目录" }), "/{Enter}");

		expect((await screen.findByRole("alert")).textContent).toContain("范围太大");
		expect((screen.getByRole("textbox", { name: "添加只读的目录" }) as HTMLInputElement).value).toBe("/");
		expect(main.stored).toEqual({ readable: [], writable: [] });
	});

	it("同一个目录不能同时出现在两组里", async () => {
		const main = installMain({ stored: { readable: ["/data"], writable: [] } });
		render(<SandboxDirectoriesSection />);
		await screen.findByText("/data");

		await userEvent.click(screen.getByRole("button", { name: "添加可读写的目录" }));
		await userEvent.type(screen.getByRole("textbox", { name: "添加可读写的目录" }), "/data{Enter}");

		expect((await screen.findByRole("alert")).textContent).toContain("已经有这个目录");
		expect(main.stored.writable).toEqual([]);
	});
});

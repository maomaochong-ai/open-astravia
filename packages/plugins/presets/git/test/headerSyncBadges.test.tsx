// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GitHeaderPanel } from "../src/components/HeaderStatusAction";
import { setHeaderRepoCwd } from "../src/git/headerStatus";
import { setGitCommand, setStorageApi, setUiApi } from "../src/git/runtime";

vi.mock("@astravia-org/plugin-sdk", () => ({
	useTranslation: () => ({ t: (key: string) => key, locale: "en" }),
}));

/**
 * 顶栏气泡里「获取 / 拉取 / 推送 / 同步」四格的指标：拉取带落后数、推送带领先数，
 * 为 0 时不带角标。这四个数字和顶栏角标是同一份仓库状态，错了会让用户以为有东西要拉。
 */
function stubGit(ahead: number, behind: number): void {
	const run = vi.fn(async (_file: string, args: string[] = []) => {
		const command = args[0] ?? "";
		if (command === "rev-parse" && args.includes("--show-toplevel")) {
			return { exitCode: 0, stderr: "", stdout: "/repo\n" };
		}
		if (command === "status") return { exitCode: 0, stderr: "", stdout: "" };
		if (command === "rev-parse" && args.includes("--abbrev-ref")) {
			return { exitCode: 0, stderr: "", stdout: "main\n" };
		}
		if (command === "for-each-ref") return { exitCode: 0, stderr: "", stdout: "" };
		if (command === "rev-list") {
			// `--left-right --count @{upstream}...HEAD` 输出的是「落后 领先」。
			return { exitCode: 0, stderr: "", stdout: `${behind}\t${ahead}\n` };
		}
		return { exitCode: 0, stderr: "", stdout: "" };
	});
	setGitCommand({ run });
}

beforeEach(() => {
	setStorageApi({
		get: async () => null,
		set: async () => undefined,
	} as unknown as Parameters<typeof setStorageApi>[0]);
	setUiApi({ notifyError: vi.fn() } as unknown as Parameters<typeof setUiApi>[0]);
});

afterEach(() => {
	cleanup();
	setHeaderRepoCwd(null);
	vi.restoreAllMocks();
});

function badgeOf(title: string): string | null {
	const button = screen.getByTitle(title);
	return button.querySelector("[data-slot=button-group-badge]")?.textContent ?? null;
}

describe("顶栏 Git 气泡的同步指标", () => {
	it("拉取显示落后数、推送显示领先数，为 0 时不带角标", async () => {
		setHeaderRepoCwd("/repo");
		stubGit(2, 3);
		render(<GitHeaderPanel close={() => undefined} />);

		await waitFor(() => expect(badgeOf("action.pull")).toBe("3"));
		expect(badgeOf("action.push")).toBe("2");
		// 获取与同步本身没有「差多少」的概念，不该借别的数字凑一个角标。
		expect(badgeOf("action.fetch")).toBeNull();
		expect(badgeOf("action.sync")).toBeNull();
	});

	it("本地与远端一致时两个角标都不出现", async () => {
		setHeaderRepoCwd("/repo");
		stubGit(0, 0);
		render(<GitHeaderPanel close={() => undefined} />);

		await waitFor(() => expect(screen.getByTitle("action.pull")).toBeTruthy());
		expect(badgeOf("action.pull")).toBeNull();
		expect(badgeOf("action.push")).toBeNull();
	});
});

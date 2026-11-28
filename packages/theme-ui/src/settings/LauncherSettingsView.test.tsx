// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, test } from "vitest";
import { LauncherSettingsView, type LauncherSettingsViewLabels } from "./LauncherSettingsView";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
	document.body.replaceChildren();
});

/**
 * 启动器设置页的缩影必须是一整块玻璃面板，不是「玻璃外面再套一个方框」。
 * 这条断言钉住结构：面板本身带玻璃类，且内部不再有自创的边框容器。
 */
const labels: LauncherSettingsViewLabels = {
	title: "Launcher",
	subtitle: "Open it anytime.",
	pressBefore: "Press",
	pressAfter: "to open",
	tryNow: "Open now",
	previewPlaceholder: "Search…",
	previewNewSession: "New session",
	previewOpen: "Open",
	previewClose: "Close",
	status: { waiting: "Waiting for you", running: "Running", unread: "Unread" },
	featuresTitle: "What it does",
	shortcutSectionTitle: "Shortcut",
	shortcutTitle: "Open the launcher",
	shortcutDescription: "Press it anytime.",
	shortcutPlaceholder: "Record",
	resetLabel: "Reset",
	sidebarHint: "Drop files here.",
};

async function renderView() {
	const host = document.createElement("div");
	document.body.append(host);
	const root = createRoot(host);
	await act(async () => {
		root.render(
			<LauncherSettingsView
				labels={labels}
				previewGroups={[
					{
						label: "In progress",
						rows: [
							{ icon: "icon-[solar--chat-round-linear]", title: "Waiting one", meta: "repo · 3m", status: "waiting" },
							{ icon: "icon-[solar--bolt-linear]", title: "Running one", meta: "repo · running", status: "running" },
						],
					},
				]}
				features={[{ icon: "icon-[solar--magnifer-linear]", title: "Search", description: "Everything" }]}
				featuresSection={{ id: "launcher-features" }}
				shortcutSection={{ id: "launcher-shortcut" }}
				shortcut="mod+t"
				shortcutIsDefault
				onShortcutChange={() => {}}
				onShortcutReset={() => {}}
				eventToShortcut={() => null}
				formatShortcut={(value) => value}
				onOpenLauncher={() => {}}
			/>,
		);
	});
	return {
		host,
		unmount: async () => {
			await act(async () => root.unmount());
		},
	};
}

describe("启动器设置页", () => {
	test("缩影是一整块玻璃面板，标题与状态说明都在", async () => {
		const { host, unmount } = await renderView();

		// 面板：同时带玻璃类与圆角，是缩影里唯一带 backdrop-blur 的那层。
		const panels = [...host.querySelectorAll<HTMLElement>("div")].filter((node) =>
			(node.className ?? "").includes("backdrop-blur"),
		);
		expect(panels.length).toBeGreaterThan(0);
		const panel = panels.find((node) => (node.className ?? "").includes("max-w-[460px]"));
		expect(panel).toBeTruthy();
		// 面板内部不能再套一层带边框的自创容器。
		expect(panel?.querySelector("div.rounded-xl.border")).toBeNull();

		expect(host.textContent).toContain("In progress");
		expect(host.textContent).toContain("Waiting for you");
		expect(host.textContent).toContain("Running");

		await unmount();
	});
});

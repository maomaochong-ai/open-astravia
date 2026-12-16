// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ComponentProps, ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SettingsView } from "../src/components/SettingsView";
import { ProviderSettingsStore } from "../src/settings/provider-settings";

vi.mock("@astravia-org/plugin-sdk", () => ({
	useTranslation: () => ({ t: (key: string) => key }),
}));

/**
 * 宿主的 plugin-ui 桶会连带拉进整个 theme-ui 表面（模型选择器、Markdown、文件预览…），
 * 那是宿主自己的依赖图，不该为一张插件页在插件包里复刻一遍。这里只留下本页用到的
 * 那层外壳，且与宿主 `SettingSection` 的可观察结构一致（`data-setting-section-id` + 无边框圆角卡），
 * 所以「页面由宿主设置卡承载」这件事仍然会被断言到：自绘卡片时这些属性直接不存在。
 */
vi.mock("@astravia-org/theme-ui/plugin-ui", () => ({
	SettingSection: ({
		section,
		title,
		children,
	}: {
		section: { id: string; title?: string };
		title?: string;
		children?: ReactNode;
	}) => (
		<div data-setting-section-id={section.id}>
			<h2>{title ?? section.title}</h2>
			<div className="overflow-hidden rounded-xl bg-card">{children}</div>
		</div>
	),
}));

/** 宿主输入框与按钮同理：断言只关心文案、输入值与禁用态，不关心设计系统本身。 */
vi.mock("@astravia-org/ui", () => ({
	cn: (...values: unknown[]): string => values.filter(Boolean).join(" "),
	INPUT_FILL_CLASS: "bg-secondary",
	Input: ({ className, ...props }: ComponentProps<"input">) => <input className={className} {...props} />,
	Button: ({
		children,
		size: _size,
		variant: _variant,
		...props
	}: ComponentProps<"button"> & { size?: string; variant?: string }) => (
		<button type="button" {...props}>
			{children}
		</button>
	),
}));

function createPorts(probeResult: { ok: boolean; detail?: string } = { ok: true }) {
	let stored: unknown = { baseUrl: "http://comfy.local:8188" };
	const writeJson = vi.fn(async (_key: string, value: unknown) => {
		stored = value;
	});
	const store = new ProviderSettingsStore({ readJson: async () => stored, writeJson });
	const probe = vi.fn(async () => probeResult as never);
	return { store, writeJson, probe, ports: { store, probe } };
}

afterEach(cleanup);

describe("ComfyUI SettingsView", () => {
	it("uses the host settings cards for both groups, in reading order", async () => {
		const { ports } = createPorts();
		const { container } = render(<SettingsView ports={ports} />);
		await screen.findByDisplayValue("http://comfy.local:8188");

		const sections = [...container.querySelectorAll("[data-setting-section-id]")].map((element) =>
			element.getAttribute("data-setting-section-id"),
		);
		expect(sections).toEqual(["comfy-connection", "comfy-template"]);
		expect(container.querySelector(".comfy-card")).toBeNull();
	});

	it("separates the rows with one inset hairline per boundary inside the card", async () => {
		const { ports } = createPorts();
		const { container } = render(<SettingsView ports={ports} />);
		await screen.findByDisplayValue("http://comfy.local:8188");

		// 连接卡片 = 地址字段 + 自检行，模板卡片 = 两个模板字段 + 说明；首行前与末行后都不得出现分隔线。
		const hairlinesIn = (id: string): number =>
			container.querySelectorAll(`[data-setting-section-id="${id}"] div[aria-hidden="true"].h-px`).length;
		expect(hairlinesIn("comfy-connection")).toBe(1);
		expect(hairlinesIn("comfy-template")).toBe(2);
		// 分隔线是卡片内的兄弟元素，不是挂在行上的伪元素描边。
		expect(container.querySelector('[class*="after:bg-border"]')).toBeNull();
	});

	it("shows the stored base URL once loaded", async () => {
		const { ports } = createPorts();
		render(<SettingsView ports={ports} />);

		await waitFor(() => expect(screen.getByDisplayValue("http://comfy.local:8188")).toBeTruthy());
	});

	it("commits an edited field on blur", async () => {
		const { ports, writeJson } = createPorts();
		render(<SettingsView ports={ports} />);
		const input = await screen.findByDisplayValue("http://comfy.local:8188");

		fireEvent.change(input, { target: { value: "http://other:8188" } });
		expect(writeJson).not.toHaveBeenCalled();

		fireEvent.blur(input);
		await waitFor(() =>
			expect(writeJson).toHaveBeenCalledWith("settings.json", expect.objectContaining({ baseUrl: "http://other:8188" })),
		);
	});

	it("reports a failed probe with its detail instead of claiming success", async () => {
		const { ports, probe } = createPorts({ ok: false, detail: "HTTP 502" });
		render(<SettingsView ports={ports} />);
		await screen.findByDisplayValue("http://comfy.local:8188");

		fireEvent.click(screen.getByText("settings.connection.test"));

		await waitFor(() => expect(screen.getByText("settings.connection.failed")).toBeTruthy());
		expect(probe).toHaveBeenCalledWith("http://comfy.local:8188");
		expect(screen.getByText("HTTP 502")).toBeTruthy();
	});

	it("surfaces a thrown probe error rather than leaving the page in checking", async () => {
		const { store } = createPorts();
		render(
			<SettingsView
				ports={{
					store,
					probe: async () => {
						throw new Error("network down");
					},
				}}
			/>,
		);
		await screen.findByDisplayValue("http://comfy.local:8188");

		fireEvent.click(screen.getByText("settings.connection.test"));

		await waitFor(() => expect(screen.getByText("settings.connection.failed")).toBeTruthy());
	});
});

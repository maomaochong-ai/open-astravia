// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ComponentProps, ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ContentSettingsStore } from "../src/settings/content-settings";
import { ContentSettingsView } from "../src/settings/SettingsView";

vi.mock("@astravia-org/plugin-sdk", () => ({
	useTranslation: () => ({
		t: (key: string, options?: { count?: number }) => (options?.count ? `${key}:${options.count}` : key),
	}),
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
		<div id={section.id} data-setting-section-id={section.id}>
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

function createStore(secrets = new Map<string, string>()) {
	const json = new Map<string, unknown>();
	const writeSecret = vi.fn(async (key: string, value: string) => {
		if (value) secrets.set(key, value);
		else secrets.delete(key);
	});
	const writeJson = vi.fn(async (key: string, value: unknown) => {
		json.set(key, value);
	});
	const store = new ContentSettingsStore({
		readJson: async (key) => json.get(key) ?? null,
		writeJson,
		readSecret: async (key) => secrets.get(key),
		writeSecret,
	});
	return { store, writeSecret, writeJson };
}

afterEach(cleanup);

describe("ContentSettingsView", () => {
	it("groups every provider into its own host settings card", async () => {
		const { store } = createStore();
		const { container } = render(<ContentSettingsView store={store} />);
		await waitFor(() => expect(screen.getAllByText("settings.secret.empty").length).toBe(4));
		expect(screen.getByText("settings.group.openai.description")).toBeTruthy();

		const sections = [...container.querySelectorAll("[data-setting-section-id]")].map((element) =>
			element.getAttribute("data-setting-section-id"),
		);
		expect(sections).toEqual([
			"content-provider-openai",
			"content-provider-replicate",
			"content-provider-google",
			"content-provider-custom",
			"content-provider-local-h3",
		]);
		expect(container.querySelector(".content-settings-card")).toBeNull();
	});

	it("separates the rows of each card with one inset hairline per boundary", async () => {
		const { store } = createStore();
		const { container } = render(<ContentSettingsView store={store} />);
		await waitFor(() => expect(screen.getAllByText("settings.secret.empty").length).toBe(4));

		// 每个卡片内「行数 - 1」条分隔线：首行前与末行后都不得出现。
		const hairlinesIn = (id: string): number =>
			container.querySelectorAll(`[data-setting-section-id="${id}"] div[aria-hidden="true"].h-px`).length;
		expect(hairlinesIn("content-provider-openai")).toBe(2);
		expect(hairlinesIn("content-provider-replicate")).toBe(0);
		expect(hairlinesIn("content-provider-google")).toBe(0);
		expect(hairlinesIn("content-provider-custom")).toBe(4);
		expect(hairlinesIn("content-provider-local-h3")).toBe(6);
	});

	it("shows a saved secret as a state, never as a value", async () => {
		const { store } = createStore(new Map([["openaiApiKey", "sk-live-secret"]]));
		render(<ContentSettingsView store={store} />);

		await waitFor(() => expect(screen.getAllByText("settings.secret.saved").length).toBeGreaterThan(0));
		expect(document.body.innerHTML).not.toContain("sk-live-secret");
		for (const input of screen.getAllByDisplayValue("")) {
			expect(input).toBeTruthy();
		}
	});

	it("writes a typed secret through the vault port and clears the input", async () => {
		const { store, writeSecret } = createStore();
		render(<ContentSettingsView store={store} />);
		await waitFor(() => expect(screen.getAllByText("settings.secret.empty").length).toBe(4));

		const [secretInput] = document.querySelectorAll<HTMLInputElement>('input[type="password"]');
		if (!secretInput) throw new Error("secret input not rendered");
		fireEvent.change(secretInput, { target: { value: "sk-new" } });
		fireEvent.click(screen.getAllByText("settings.secret.save")[0] as HTMLElement);

		await waitFor(() => expect(writeSecret).toHaveBeenCalledWith("openaiApiKey", "sk-new"));
		expect(secretInput.value).toBe("");
	});

	it("commits a plain field on blur, not on every keystroke", async () => {
		const { store, writeJson } = createStore();
		render(<ContentSettingsView store={store} />);
		await waitFor(() => expect(screen.getByText("settings.openaiModel.title")).toBeTruthy());

		const modelInput = document.querySelectorAll<HTMLInputElement>('input:not([type="password"])')[0];
		if (!modelInput) throw new Error("plain input not rendered");
		fireEvent.change(modelInput, { target: { value: "gpt-image-3" } });
		expect(writeJson).not.toHaveBeenCalled();

		fireEvent.blur(modelInput);
		await waitFor(() =>
			expect(writeJson).toHaveBeenCalledWith("settings.json", expect.objectContaining({ openaiModel: "gpt-image-3" })),
		);
	});

	it("renders the settings group nav and scrolls to the clicked group", async () => {
		const originalScrollIntoView = HTMLElement.prototype.scrollIntoView;
		const scrollIntoView = vi.fn();
		HTMLElement.prototype.scrollIntoView = scrollIntoView;
		try {
			const { store } = createStore();
			render(<ContentSettingsView store={store} />);
			await waitFor(() => expect(screen.getAllByText("settings.secret.empty").length).toBe(4));

			const nav = screen.getByRole("navigation", { name: "settings.nav.label" });
			const buttons = nav.querySelectorAll(".otv-settings-nav-item");
			expect(buttons.length).toBe(5);
			expect(screen.getByTestId("settings-nav-openai").getAttribute("aria-current")).toBe("true");
			expect(screen.getByTestId("settings-nav-openai").textContent).toBe("settings.group.openai.title");

			fireEvent.click(screen.getByTestId("settings-nav-google"));
			expect(screen.getByTestId("settings-nav-google").getAttribute("aria-current")).toBe("true");
			expect(screen.getByTestId("settings-nav-openai").getAttribute("aria-current")).toBeNull();
			expect(scrollIntoView).toHaveBeenCalledWith({ behavior: "smooth", block: "start" });
		} finally {
			if (originalScrollIntoView === undefined) {
				delete (HTMLElement.prototype as { scrollIntoView?: unknown }).scrollIntoView;
			} else {
				HTMLElement.prototype.scrollIntoView = originalScrollIntoView;
			}
		}
	});
});

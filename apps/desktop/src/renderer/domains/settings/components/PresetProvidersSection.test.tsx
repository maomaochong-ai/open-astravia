// @vitest-environment jsdom
import type { SponsorInfo } from "@preload/api.js";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PresetProvidersSection } from "./PresetProvidersSection";

vi.mock("react-i18next", () => {
	const t = (key: string) => key;
	const i18n = { language: "zh" };
	return { useTranslation: () => ({ t, i18n }) };
});

const ICON = "data:image/png;base64,AA==";
const preset = (id: string, displayName: string) => ({
	id,
	displayName,
	api: "openai-completions",
	baseUrl: `https://api.${id}.test/v1`,
	icon: ICON,
	catalogModels: [],
});
const ACME: SponsorInfo = {
	id: "acme",
	name: "Acme",
	tagline: { zh: "一句话", en: "One line" },
	icon: ICON,
	placements: { "provider-card": { url: "https://acme.test/?from=card" } },
	configured: false,
};
let sponsors: SponsorInfo[];
let providers: ReturnType<typeof preset>[];
let opened: string[];

beforeEach(() => {
	sponsors = [ACME];
	providers = [preset("openai", "OpenAI")];
	opened = [];
	Object.defineProperty(window, "astravia", {
		configurable: true,
		value: {
			sponsors: { list: async () => sponsors, onChanged: () => () => {} },
			models: {
				listPresets: async () => ({ providers, catalogSource: "live" }),
				onPresetsUpdated: () => () => {},
			},
			shell: { openExternal: async (url: string) => void opened.push(url) },
		},
	});
});
afterEach(cleanup);

const renderSection = () => render(<PresetProvidersSection config={{ providers: {} }} saveConfig={async () => {}} />);
function section(id: string): HTMLElement {
	const element = document.querySelector<HTMLElement>(`[data-setting-section-id="${id}"]`);
	if (!element) throw new Error(`missing section ${id}`);
	return element;
}

describe("赞助供应商", () => {
	it("还没有模型服务时只给介绍和快捷链接", async () => {
		renderSection();
		expect(await screen.findByText("sponsoredProviders")).toBeTruthy();
		const sponsored = within(section("models-sponsored-providers"));
		expect(sponsored.queryByRole("switch")).toBeNull();
		fireEvent.click(sponsored.getByRole("button", { name: "visitWebsite" }));
		expect(opened).toEqual(["https://acme.test/?from=card"]);
	});

	it("有模型服务时能直接启用，并且不在预设服务商里重复出现", async () => {
		sponsors = [{ ...ACME, providerId: "acme" }];
		providers = [preset("openai", "OpenAI"), preset("acme", "Acme")];
		renderSection();
		expect(await screen.findByText("一句话")).toBeTruthy();
		const sponsored = within(section("models-sponsored-providers"));
		expect(await sponsored.findByRole("switch")).toBeTruthy();
		expect(sponsored.getByRole("button", { name: "visitWebsite" })).toBeTruthy();
		const presets = within(section("models-preset-providers"));
		expect(presets.getByText("OpenAI")).toBeTruthy();
		expect(presets.queryByText("Acme")).toBeNull();
	});

	it("赞助结束后整节消失，服务商回到预设列表", async () => {
		sponsors = [];
		providers = [preset("acme", "Acme")];
		renderSection();
		expect(await within(section("models-preset-providers")).findByText("Acme")).toBeTruthy();
		expect(screen.queryByText("sponsoredProviders")).toBeNull();
	});
});

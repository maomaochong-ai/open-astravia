import { describe, expect, it } from "vitest";
import { getPresetProvider, PRESET_PROVIDERS, presetCatalogId } from "./catalog";

describe("本机代理预设", () => {
	it("指向回环地址且由 Magpie 接入管理，不再预填密钥", () => {
		const magpie = getPresetProvider("magpie");
		expect(magpie).toMatchObject({
			id: "magpie",
			icon: "magpie",
			api: "openai-completions",
			baseUrl: "http://127.0.0.1:3425/v1",
			managedBy: "magpie",
		});
		expect(magpie).not.toHaveProperty("defaultApiKey");
	});

	it("只有一个本机代理：回环地址上的预设不允许再出现第二个", () => {
		const loopback = PRESET_PROVIDERS.filter((provider) => provider.baseUrl.startsWith("http://127.0.0.1"));
		expect(loopback.map((provider) => provider.id)).toEqual(["magpie"]);
	});
});

describe("Kimi 国际站与国内站", () => {
	it("拆成两个预设、各连各的站点，但都取 models.dev 里同一份目录", () => {
		const global = getPresetProvider("kimi");
		const china = getPresetProvider("kimi-cn");
		if (!global || !china) throw new Error("missing kimi presets");
		expect(global.baseUrl).toBe("https://api.moonshot.ai/v1");
		expect(china.baseUrl).toBe("https://api.moonshot.cn/v1");
		expect(presetCatalogId(china)).toBe("kimi");
		expect(presetCatalogId(global)).toBe("kimi");
	});
});

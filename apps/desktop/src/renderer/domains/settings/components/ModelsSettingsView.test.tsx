// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ModelsSettingsView } from "./ModelsSettingsView";
import type { ModelTransportSettingsModel } from "./useModelTransportSettingsModel";
import type { ModelsSettingsModel } from "./useModelsSettingsModel";

vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock("../ai-assist", () => ({ SettingsAiAssist: () => null }));
vi.mock("@astravia-org/theme-ui/settings", () => ({
	SettingsPageShellView: ({ children }: { children: React.ReactNode }) => <main>{children}</main>,
}));
vi.mock("./ModelsDefaultModelSection", () => ({
	ModelsDefaultModelSection: () => <section data-testid="model-settings-section">default-model</section>,
}));
vi.mock("./PresetProvidersSection", () => ({
	PresetProvidersSection: () => <section data-testid="model-settings-section">preset-providers</section>,
}));
vi.mock("./ModelsProvidersSection", () => ({
	ModelsProvidersSection: () => <section data-testid="model-settings-section">providers</section>,
}));
vi.mock("./ModelTransportSettingsSection", () => ({
	ModelTransportSettingsSection: () => <section data-testid="model-settings-section">transport</section>,
}));

describe("ModelsSettingsView", () => {
	it("places the OpenAI Responses transport section after provider settings", () => {
		const model = {
			config: { providers: {} },
			saveConfig: vi.fn(),
		} as unknown as ModelsSettingsModel;
		const transport = {} as ModelTransportSettingsModel;

		render(<ModelsSettingsView model={model} transport={transport} />);

		expect(screen.getAllByTestId("model-settings-section").map((section) => section.textContent)).toEqual([
			"default-model",
			"preset-providers",
			"providers",
			"transport",
		]);
	});

	it("shows a file-level alert when models.json failed to parse and surfaces non-custom provider errors", () => {
		const model = {
			config: { providers: {} },
			providerNames: ["local"],
			fileConfigError: "Failed to parse models.json: Unexpected token",
			providerErrors: {
				local: "shown on custom row",
				deepseek: "models/0/contextWindow: Expected number",
			},
			saveConfig: vi.fn(),
		} as unknown as ModelsSettingsModel;
		const transport = {} as ModelTransportSettingsModel;

		render(<ModelsSettingsView model={model} transport={transport} />);

		const alerts = screen.getAllByRole("alert");
		expect(alerts).toHaveLength(2);
		expect(alerts[0]?.textContent).toContain("modelsConfigFileInvalidTitle");
		expect(alerts[0]?.textContent).toContain("Failed to parse models.json: Unexpected token");
		expect(alerts[1]?.textContent).toContain("deepseek: models/0/contextWindow: Expected number");
		expect(alerts[1]?.textContent).not.toContain("shown on custom row");
	});
});

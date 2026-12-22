// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ModelsDefaultModelSection } from "./ModelsDefaultModelSection";
import type { ModelsSettingsModel } from "./useModelsSettingsModel";

vi.mock("react-i18next", () => ({
	useTranslation: () => ({
		t: (key: string, params?: Record<string, string>) =>
			params ? `${key}:${Object.values(params).join(":")}` : key,
	}),
}));
vi.mock("@astravia-org/theme-ui/settings", () => ({
	SettingSection: ({ children }: { children: React.ReactNode }) => <section>{children}</section>,
	SettingRow: ({ children, description }: { children: React.ReactNode; description: string }) => (
		<div>{description}{children}</div>
	),
}));
vi.mock("@shared/components/ModelSelect", () => ({
	ModelSelect: ({
		value,
		onChange,
		clearLabel,
		reasoning,
	}: {
		value: string | null;
		onChange: (key: string | null) => void;
		clearLabel?: string;
		reasoning?: { value?: string; onChange: (level: string) => void };
	}) => (
		<div>
			<span data-testid="level">{reasoning?.value ?? "none"}</span>
			<button type="button" onClick={() => reasoning?.onChange("high")}>
				level
			</button>
			<span data-testid="value">{value ?? "none"}</span>
			<button type="button" onClick={() => onChange("openai/gpt-5")}>
				pick
			</button>
			<button type="button" onClick={() => onChange(null)}>
				{clearLabel}
			</button>
		</div>
	),
}));

describe("ModelsDefaultModelSection", () => {
	it("reads and writes the default model's thinking level through the shared per-model store", async () => {
		const { getDefaultStore } = await import("jotai");
		const { reasoningByModelAtom } = await import("@shared/store/atoms");
		const store = getDefaultStore();
		store.set(reasoningByModelAtom, { "anthropic/claude": "low" });
		const model = {
			config: { providers: {}, defaultModel: "anthropic/claude" },
			onChangeDefaultModel: vi.fn(),
		} as unknown as ModelsSettingsModel;

		render(<ModelsDefaultModelSection model={model} />);

		expect(screen.getByTestId("level").textContent).toBe("low");
		fireEvent.click(screen.getByText("level"));
		expect(store.get(reasoningByModelAtom)["anthropic/claude"]).toBe("high");
	});

	it("shows the configured default and forwards picks and clears", () => {
		const onChangeDefaultModel = vi.fn();
		const model = {
			config: { providers: {}, defaultModel: "anthropic/claude" },
			onChangeDefaultModel,
		} as unknown as ModelsSettingsModel;

		render(<ModelsDefaultModelSection model={model} />);

		expect(screen.getByTestId("value").textContent).toBe("anthropic/claude");
		fireEvent.click(screen.getByText("pick"));
		expect(onChangeDefaultModel).toHaveBeenCalledWith("openai/gpt-5");
		fireEvent.click(screen.getByText("defaultModelSection.followSession"));
		expect(onChangeDefaultModel).toHaveBeenCalledWith(null);
	});

	it("previews the recently used catalog model when no conversation is open", async () => {
		const { SELECTED_MODEL_STORAGE_KEY } = await import("@shared/store/atoms");
		localStorage.setItem(SELECTED_MODEL_STORAGE_KEY, "local/second");
		try {
			const model = {
				config: { providers: { local: { models: [{ id: "first" }, { id: "second" }] } } },
				onChangeDefaultModel: vi.fn(),
			} as unknown as ModelsSettingsModel;
			render(<ModelsDefaultModelSection model={model} />);
			expect(screen.getByText("defaultModelSection.followingModel:local/second")).toBeDefined();
		} finally {
			localStorage.removeItem(SELECTED_MODEL_STORAGE_KEY);
		}
	});

	it("shows the fallback reason with both the removed and replacement models", () => {
		const model = {
			config: {
				providers: { local: { models: [{ id: "first" }] } },
				defaultModel: "local/removed",
			},
			onChangeDefaultModel: vi.fn(),
		} as unknown as ModelsSettingsModel;
		render(<ModelsDefaultModelSection model={model} />);
		expect(screen.getByText("defaultModelSection.fallback:local/removed:local/first")).toBeDefined();
	});

	it("explains how to get a model when the catalog is empty", () => {
		const model = {
			config: { providers: {} },
			onChangeDefaultModel: vi.fn(),
		} as unknown as ModelsSettingsModel;
		render(<ModelsDefaultModelSection model={model} />);
		expect(screen.getByText("defaultModelSection.noModels")).toBeDefined();
	});
});

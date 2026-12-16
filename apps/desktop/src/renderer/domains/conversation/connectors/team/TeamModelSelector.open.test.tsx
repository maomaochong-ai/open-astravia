// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * 真实视图 + 真实面板下的团队模型选择器：这里验证的是两件用户看得见的事。
 *
 * 1. 给某个成员应用模型后，左栏那一行立刻显示新模型（此前只写进 title，看不出变化）。
 * 2. 应用后面板仍然开着（keepOpenOnSelect），可以接着给下一位成员指定。
 *
 * 视图换成探针的用例已覆盖接线，这条故意不用 mock 的视图。
 */

const teamModels = vi.hoisted(() => ({
	state: {
		models: {} as Record<string, { modelKey: string; reasoning?: string }>,
		loading: false,
		saving: false,
		error: undefined as string | undefined,
	},
	select: vi.fn(),
	reload: vi.fn(async () => undefined),
}));

vi.mock("@shared/agent-teams/useTeamMemberModels", () => ({
	useTeamMemberModels: () => ({ state: teamModels.state, select: teamModels.select, reload: teamModels.reload }),
}));

const OPTIONS = [
	{ key: "openai/gpt-5", provider: "openai", modelId: "gpt-5", displayName: "GPT-5" },
	{ key: "anthropic/opus", provider: "anthropic", modelId: "opus", displayName: "Opus" },
];

vi.mock("@shared/components/ModelSelect/useModelPickerModel", () => ({
	fallbackOptionFromKey: (key: string) => {
		const [provider, ...rest] = key.split("/");
		return { key, provider, modelId: rest.join("/"), displayName: rest.join("/") };
	},
	useModelPickerModel: (input: {
		onChange: (key: string | null, option: unknown) => void;
		emptyOption?: { label: string };
	}) => ({
		empty: false,
		options: OPTIONS,
		globalDefaultKey: "openai/gpt-5",
		catalogOption: null,
		resolvedReasoning: null,
		viewProps: {
			groups: [{ provider: "openai", label: "OpenAI", icon: undefined, models: OPTIONS }],
			selectedModel: undefined,
			selectedOption: null,
			menuLevels: [],
			labels: {
				placeholder: "选择模型",
				searchPlaceholder: "搜索模型",
				clearSearch: "清空",
				noResults: "没有匹配",
				noResultsHint: "换个词",
				reasoningHeader: "思考",
				modelHeader: "模型",
				cloudOnly: "云端",
				favoritesHeader: "收藏",
				favorite: "收藏",
				unfavorite: "取消收藏",
				searchResultsHeader: "结果",
				visionBadge: "识图",
				defaultBadge: "默认",
				levelLabel: (value: string) => value,
			},
			onModelSelect: (key: string) => input.onChange(key, OPTIONS.find((option) => option.key === key) ?? null),
			onReasoningSelect: () => undefined,
			onOpenChange: () => undefined,
			...(input.emptyOption
				? { emptyOption: { label: input.emptyOption.label, onSelect: () => input.onChange(null, null) } }
				: {}),
		},
	}),
}));

vi.mock("@shared/store/atoms", () => ({ selectedModelAtom: {}, modelSupportsImagesAtom: {} }));
vi.mock("jotai", async () => {
	const actual = await vi.importActual<typeof import("jotai")>("jotai");
	return { ...actual, useSetAtom: () => () => undefined };
});
vi.mock("../../hooks/useModelSelectorModel", () => ({ persistSelectedModel: () => undefined }));
vi.mock("@shared/agent-teams/agent-avatar", () => ({ agentAvatarUrl: () => "avatar.png" }));
vi.mock("../../components/ExecutionModeSelector", () => ({
	ExecutionModeSelector: () => <span data-testid="execution-mode" />,
}));
vi.mock("../../components/ModelSettingsButton", () => ({
	ModelSettingsButton: ({ onBeforeNavigate }: { onBeforeNavigate: () => void }) => (
		<button type="button" data-testid="model-settings" onClick={onBeforeNavigate}>
			设置
		</button>
	),
}));
vi.mock("../../components/input-bar/model-menu-footer-context", () => ({
	useModelMenuFooter: () => ({ mode: "sandbox", options: [], selectedOption: { label: "沙箱" } }),
}));
vi.mock("react-i18next", () => ({
	useTranslation: () => ({
		t: (key: string) => key,
		i18n: { language: "zh", resolvedLanguage: "zh" },
	}),
}));

import { TeamModelSelector } from "./TeamModelSelector";

function model(overrides: Record<string, unknown> = {}) {
	return {
		teamId: "team-1",
		activeSessionId: "session-1",
		modelKey: "openai/gpt-5",
		reasoning: undefined,
		members: [
			{ id: "leader", name: "Astravia", handle: "astravia" },
			{ id: "member", name: "Researcher", handle: "researcher" },
		],
		...overrides,
	} as never;
}

const actions = { selectModel: vi.fn(async () => undefined), selectReasoning: vi.fn(async () => undefined) };

beforeEach(() => {
	teamModels.state = { models: {}, loading: false, saving: false, error: undefined };
	teamModels.select.mockReset();
});

afterEach(cleanup);

async function openAndPickMember(user: ReturnType<typeof userEvent.setup>): Promise<void> {
	await user.click(screen.getByRole("button", { name: /选择模型|GPT-5/ }));
	await user.click(document.querySelector<HTMLElement>("[data-target-id='member']") as HTMLElement);
}

describe("团队模型选择器的真实面板行为", () => {
	it("给成员应用模型后左栏显示新模型，且面板不收起", async () => {
		const user = userEvent.setup();
		const { rerender } = render(<TeamModelSelector model={model()} actions={actions} />);

		await openAndPickMember(user);
		expect(document.querySelector<HTMLElement>("[data-target-id='member']")?.textContent).toContain(
			"settings.memberModelInherit",
		);

		// 点第二栏里的模型：写进成员偏好。
		const row = document.querySelector<HTMLElement>("[data-model-key='anthropic/opus'] button");
		expect(row).not.toBeNull();
		await act(async () => {
			row?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
		});
		expect(teamModels.select).toHaveBeenCalledWith("member", { modelKey: "anthropic/opus", reasoning: undefined });

		// 保存完成后偏好回到组件：左栏第二行必须换成新模型。
		teamModels.state = { ...teamModels.state, models: { member: { modelKey: "anthropic/opus" } } };
		rerender(<TeamModelSelector model={model()} actions={actions} />);

		const memberRow = document.querySelector<HTMLElement>("[data-target-id='member']");
		expect(memberRow?.textContent).toContain("Opus");
		// 面板仍然开着：还能接着给别的成员选。
		expect(document.querySelector("[data-model-key]")).not.toBeNull();
	});

	it("底栏的齿轮在沙箱权限旁边：点它先收起面板再进设置", async () => {
		const user = userEvent.setup();
		render(<TeamModelSelector model={model()} actions={actions} />);
		await user.click(screen.getByRole("button", { name: /选择模型|GPT-5/ }));

		const footer = document.querySelector("[data-model-selector-footer]");
		expect(footer?.querySelector("[data-testid='execution-mode']")).not.toBeNull();
		const settings = footer?.querySelector("[data-testid='model-settings']");
		expect(settings).not.toBeNull();

		await user.click(settings as HTMLElement);
		expect(document.querySelector("[data-model-key]")).toBeNull();
	});
});

// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ModelSelectorViewProps } from "@astravia-org/theme-ui/chat";

/**
 * 团队模型选择器现在与单专家会话共用 `ModelSelectorView`，只在左边多一栏「给谁选」。
 * 这里把视图换成一个探针，验证的是**宿主这一侧的接线**：触发文案、左栏内容、
 * 选模型与选推理档位分别写到哪，以及底栏状态。视图本身的排布由 ModelSelectorView 自己的用例保证。
 */

const captured = vi.hoisted(() => ({
	props: undefined as unknown as ModelSelectorViewProps & {
		keepOpenOnSelect?: boolean;
		targets?: {
			label: string;
			activeId: string;
			onSelect: (id: string) => void;
			sections: readonly {
				id: string;
				label?: string;
				items: readonly { id: string; label: string; detail?: string; disabled?: boolean; warning?: boolean }[];
			}[];
		};
		trigger?: { label: string; reasoningLabel?: string };
	},
}));

vi.mock("@astravia-org/theme-ui/chat/ModelSelectorView", () => ({
	ModelSelectorView: (props: typeof captured.props) => {
		captured.props = props;
		return (
			<div>
				<span data-testid="trigger">{props.trigger?.label ?? props.selectedOption?.displayName}</span>
				<span data-testid="footer-start">{props.footerStart}</span>
				{props.targets?.sections.map((section) => (
					<div key={section.id} data-testid={`section-${section.id}`}>
						{section.items.map((item) => (
							<button key={item.id} type="button" onClick={() => props.targets?.onSelect(item.id)}>
								{item.label}
								{item.warning ? " !" : ""}
							</button>
						))}
					</div>
				))}
			</div>
		);
	},
}));

const teamModels = vi.hoisted(() => ({
	state: {
		models: {} as Record<string, { modelKey: string; reasoning?: string }>,
		loading: false,
		saving: false,
		error: undefined as string | undefined,
	},
	select: vi.fn(async () => undefined),
	reload: vi.fn(async () => undefined),
}));

vi.mock("@shared/agent-teams/useTeamMemberModels", () => ({
	useTeamMemberModels: () => ({ state: teamModels.state, select: teamModels.select, reload: teamModels.reload }),
}));

const picker = vi.hoisted(() => ({
	options: [
		{ key: "openai/gpt-5", provider: "openai", modelId: "gpt-5", displayName: "GPT-5" },
		{ key: "anthropic/opus", provider: "anthropic", modelId: "opus", displayName: "Opus" },
	],
	globalDefaultKey: "openai/gpt-5" as string | undefined,
	onChange: undefined as unknown as (key: string | null, option: unknown) => void,
	onReasoningChange: undefined as unknown as (level: string) => void,
}));

vi.mock("@shared/components/ModelSelect/useModelPickerModel", () => ({
	fallbackOptionFromKey: (key: string) => {
		const [provider, ...rest] = key.split("/");
		return { key, provider, modelId: rest.join("/"), displayName: rest.join("/") };
	},
	useModelPickerModel: (input: {
		onChange: (key: string | null, option: unknown) => void;
		reasoning?: { onChange: (level: string) => void };
		emptyOption?: { label: string };
	}) => {
		picker.onChange = input.onChange;
		picker.onReasoningChange = input.reasoning?.onChange ?? (() => undefined);
		return {
			options: picker.options,
			globalDefaultKey: picker.globalDefaultKey,
			viewProps: {
				options: picker.options,
				groups: [{ provider: "openai", label: "OpenAI", models: picker.options }],
				selectedOption: null,
				menuLevels: [],
				labels: {},
				currentLevel: undefined,
				onOpenChange: vi.fn(),
				onModelSelect: () => undefined,
				onReasoningSelect: () => undefined,
				...{
					emptyOption: input.emptyOption
						? { label: input.emptyOption.label, onSelect: () => undefined }
						: undefined,
				},
			},
		};
	},
}));

vi.mock("@shared/store/atoms", () => ({
	selectedModelAtom: {},
	modelSupportsImagesAtom: {},
}));
vi.mock("jotai", async () => {
	const actual = await vi.importActual<typeof import("jotai")>("jotai");
	return { ...actual, useSetAtom: () => () => undefined };
});
vi.mock("../../hooks/useModelSelectorModel", () => ({ persistSelectedModel: () => undefined }));
vi.mock("@shared/agent-teams/agent-avatar", () => ({ agentAvatarUrl: () => "avatar.png" }));
vi.mock("../../components/ExecutionModeSelector", () => ({
	ExecutionModeSelector: () => <span data-testid="execution-mode" />,
}));
vi.mock("../../components/input-bar/model-menu-footer-context", () => ({
	useModelMenuFooter: () => ({ mode: "sandbox", options: [], selectedOption: { label: "沙箱" } }),
}));

// 只翻译本文件断言到的那几条：其余键原样返回，缺键会立刻在断言里暴露。
const COPY: Record<string, string> = {
	"models.configured": "按成员配置",
	"models.default": "会话默认",
	"models.members": "成员",
	"models.title": "团队模型",
	"models.defaultHint": "切换仅影响跟随默认的成员。",
	"models.memberScopeHint": "此成员的设置适用于团队所有会话。",
	"models.loading": "正在读取成员模型…",
	"models.saving": "正在保存…",
	"settings.memberModelInherit": "跟随会话默认",
};
vi.mock("react-i18next", () => ({
	useTranslation: () => ({
		t: (key: string) => COPY[key] ?? key,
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
	teamModels.select.mockClear();
	actions.selectModel.mockClear();
	actions.selectReasoning.mockClear();
});

afterEach(cleanup);

describe("团队模型选择器", () => {
	it("用同一个菜单，并在左栏列出会话默认与每位成员", () => {
		render(<TeamModelSelector model={model()} actions={actions} />);

		expect(screen.getByTestId("section-default")).toBeTruthy();
		expect(screen.getByTestId("section-members").textContent).toContain("Researcher");
		expect(captured.props.keepOpenOnSelect).toBe(true);
	});

	it("已给成员单独配置时触发器显示「按成员配置」而不是某个模型名", () => {
		teamModels.state.models = { member: { modelKey: "anthropic/opus" } };
		render(<TeamModelSelector model={model()} actions={actions} />);

		expect(screen.getByTestId("trigger").textContent).toBe("按成员配置");
	});

	it("没配置时触发器显示会话默认的模型名", () => {
		render(<TeamModelSelector model={model()} actions={actions} />);

		expect(screen.getByTestId("trigger").textContent).toBe("GPT-5");
	});

	it("选中成员后改模型写到该成员的偏好，选中会话默认时写回会话", async () => {
		const user = userEvent.setup();
		render(<TeamModelSelector model={model()} actions={actions} />);

		await user.click(screen.getByRole("button", { name: /Researcher/ }));
		picker.onChange("anthropic/opus", picker.options[1]);
		expect(teamModels.select).toHaveBeenCalledWith("member", { modelKey: "anthropic/opus", reasoning: undefined });

		await user.click(screen.getByRole("button", { name: /会话默认/ }));
		picker.onChange("anthropic/opus", picker.options[1]);
		expect(actions.selectModel).toHaveBeenCalledWith("anthropic/opus", undefined);
	});

	it("保存中不给成员改模型，避免两次写入互相覆盖", async () => {
		const user = userEvent.setup();
		teamModels.state.saving = true;
		render(<TeamModelSelector model={model()} actions={actions} />);

		await user.click(screen.getByRole("button", { name: /Researcher/ }));
		picker.onChange("anthropic/opus", picker.options[1]);

		expect(teamModels.select).not.toHaveBeenCalled();
	});
});

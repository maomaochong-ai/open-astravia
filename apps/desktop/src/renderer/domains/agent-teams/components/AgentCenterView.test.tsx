// @vitest-environment jsdom

import type { AgentProfile } from "@astravia/agent-team";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import type { AgentCenterModel } from "../hooks/useAgentCenterModel";
import { AgentCenterView } from "./AgentCenterView";

vi.mock("react-i18next", () => ({
	useTranslation: () => ({
		i18n: { language: "zh" },
		t: (key: string, values?: Record<string, string | number>) =>
			values ? `${key}:${Object.values(values).join(":")}` : key,
	}),
}));
vi.mock("@astravia-org/ui", () => ({
	Button: ({ children, variant: _variant, size: _size, ...props }: { children: ReactNode } & Record<string, unknown>) => (
		<button type="button" {...props}>
			{children}
		</button>
	),
	Input: (props: Record<string, unknown>) => <input {...props} />,
	cn: (...values: readonly unknown[]) => values.filter(Boolean).join(" "),
	// 编辑器经由 AppearanceSettingsView 引用了这个常量；mock 缺导出会让整个 suite 在收集阶段挂掉。
	SELECT_TRIGGER_CLASS: "select-trigger",
}));
vi.mock("./AgentProfileSheet", () => ({ AgentProfileSheet: () => <div>sheet</div> }));

function agent(id: string): AgentProfile {
	return {
		id,
		revision: 1,
		name: id,
		description: `${id} description`,
		mentionHandle: id,
		blueprintId: "builder",
		abilities: { skills: [], mcpServers: [], plugins: [] },
		scope: { kind: "library" },
		createdAt: 1,
		updatedAt: 1,
	};
}



function buildModel(overrides: Partial<AgentCenterModel> = {}): AgentCenterModel {
	const agents = [agent("alpha"), agent("beta")];
	return {
		loading: false,
		error: undefined,
		document: undefined,
		blueprints: [],
		capabilities: [],
		agents,
		agentsById: new Map(agents.map((item) => [item.id, item])),
		teams: [],
		teamsExpanded: false,
		selectedTeam: undefined,
		assembly: undefined,
		assemblyLeaderId: undefined,
		assemblySubmittable: false,
		sheet: undefined,
		sheetAgent: undefined,
		actions: {
			createAgent: vi.fn(),
			previewAgent: vi.fn(),
			previewAgentDelete: vi.fn(),
			saveAgent: vi.fn(),
			deleteAgent: vi.fn(),
			deleteTeam: vi.fn(),
			setTeamsExpanded: vi.fn(),
			selectTeam: vi.fn(),
			startCreateTeam: vi.fn(),
			startEditTeam: vi.fn(),
			cancelAssembly: vi.fn(),
			renameAssembly: vi.fn(),
			promoteAssemblyLeader: vi.fn(),
			submitAssembly: vi.fn(),
			recruitAgent: vi.fn(),
			saveTeam: vi.fn(),
			createAgentFromDraft: vi.fn(),
		},
		...overrides,
	} as unknown as AgentCenterModel;
}

function team(id: string) {
	return {
		id,
		revision: 1,
		name: id,
		description: `${id} description`,
		leaderMemberId: `${id}:member`,
		members: [
			{ id: `${id}:member`, handle: "alpha", binding: { kind: "reference", agentProfileId: "alpha" } },
		],
		orchestrationPolicyId: "leader-delegates-v1",
		contextPolicyId: "public-results-v1",
		createdAt: 1,
		updatedAt: 1,
	};
}

function renderView(
	model: AgentCenterModel,
	onOpenAgent = vi.fn(),
	handlers: {
		onDeleteTeam?: () => void;
		onOpenTeamSettings?: () => void;
		onOpenTeamChat?: (teamId: string) => void;
	} = {},
) {
	return render(
		<AgentCenterView
			model={model}
			onOpenTeamChat={handlers.onOpenTeamChat ?? vi.fn()}
			onOpenTeamSettings={handlers.onOpenTeamSettings ?? vi.fn()}
			onSubmitAssembly={vi.fn()}
			onDeleteTeam={handlers.onDeleteTeam ?? vi.fn()}
			onOpenAgent={onOpenAgent}
			onCreateAgent={vi.fn()}
		/>,
	);
}

describe("AgentCenterView", () => {
	it("opens the profile drawer when a card is clicked outside recruiting mode", async () => {
		const onOpenAgent = vi.fn();
		const user = userEvent.setup();
		renderView(buildModel(), onOpenAgent);

		await user.click(screen.getByRole("button", { name: "alpha" }));
		expect(onOpenAgent).toHaveBeenCalledWith("alpha");
	});

	it("recruits into the draft roster instead of opening the drawer while assembling", async () => {
		const onOpenAgent = vi.fn();
		const model = buildModel({
			assembly: { name: "", memberIds: [], leaderId: undefined },
			assemblySubmittable: false,
		});
		const user = userEvent.setup();
		renderView(model, onOpenAgent);

		await user.click(screen.getByRole("button", { name: "alpha" }));
		expect(model.actions.recruitAgent).toHaveBeenCalledWith(expect.objectContaining({ id: "alpha" }));
		expect(onOpenAgent).not.toHaveBeenCalled();
	});

	it("keeps team actions on the selected card instead of the page header", async () => {
		const onDeleteTeam = vi.fn();
		const onOpenTeamSettings = vi.fn();
		const teams = [team("squad")];
		const model = buildModel({ teams, selectedTeam: teams[0] } as Partial<AgentCenterModel>);
		const user = userEvent.setup();
		renderView(model, vi.fn(), { onDeleteTeam, onOpenTeamSettings });

		await user.click(screen.getByRole("button", { name: "center.teamSettings" }));
		expect(onOpenTeamSettings).toHaveBeenCalledWith("squad");
		await user.click(screen.getByRole("button", { name: "center.deleteTeam" }));
		expect(onDeleteTeam).toHaveBeenCalledWith("squad");
		await user.click(screen.getByRole("button", { name: "center.recruit" }));
		expect(model.actions.startEditTeam).toHaveBeenCalledWith(expect.objectContaining({ id: "squad" }));
	});

	it("opens a plugin team's details straight from the card, without recruit, settings or delete", async () => {
		const teams = [{ ...team("preset"), source: { kind: "plugin", pluginId: "preset-agent" } }];
		const model = buildModel({ teams, selectedTeam: teams[0] } as Partial<AgentCenterModel>);
		const onOpenTeamSettings = vi.fn();
		const user = userEvent.setup();
		renderView(model, vi.fn(), { onOpenTeamSettings });

		// 预设团队由插件 1:1 维护：卡片上不给拉拢、设置与删除，点卡片本身就是查看详情。
		expect(screen.queryByRole("button", { name: "center.teamSettings" })).toBeNull();
		expect(screen.queryByRole("button", { name: "center.recruit" })).toBeNull();
		expect(screen.queryByRole("button", { name: "center.deleteTeam" })).toBeNull();

		await user.click(screen.getByText("preset description"));
		expect(onOpenTeamSettings).toHaveBeenCalledWith("preset");
		expect(model.actions.startEditTeam).not.toHaveBeenCalled();
	});

	it("hides the card actions until the team is selected", () => {
		const teams = [team("squad")];
		renderView(buildModel({ teams } as Partial<AgentCenterModel>));

		expect(screen.queryByRole("button", { name: "center.deleteTeam" })).toBeNull();
		expect(screen.getByText("center.teamSelectHint")).toBeDefined();
	});

	it("enters member selection when the team card is clicked", async () => {
		const teams = [team("squad")];
		const model = buildModel({ teams } as Partial<AgentCenterModel>);
		const user = userEvent.setup();
		renderView(model);

		// footer 的提示语与留白也在选中热区里，卡片上半部分不该是唯一能点的地方。
		await user.click(screen.getByText("center.teamSelectHint"));
		expect(model.actions.startEditTeam).toHaveBeenCalledWith(expect.objectContaining({ id: "squad" }));
	});

	it("keeps the chat shortcut from toggling the card selection", async () => {
		const onOpenTeamChat = vi.fn();
		const teams = [team("squad")];
		const model = buildModel({ teams } as Partial<AgentCenterModel>);
		const user = userEvent.setup();
		renderView(model, vi.fn(), { onOpenTeamChat });

		await user.click(screen.getByRole("button", { name: "center.openTeamChat" }));
		expect(onOpenTeamChat).toHaveBeenCalledWith("squad");
		expect(model.actions.selectTeam).not.toHaveBeenCalled();
	});

	it("drops the selection when the pointer lands outside every team card", async () => {
		const teams = [team("squad")];
		const model = buildModel({ teams, selectedTeam: teams[0] } as Partial<AgentCenterModel>);
		const user = userEvent.setup();
		renderView(model);

		// 卡片内的点击不能收起选中态，否则刚点开就没了。
		await user.click(screen.getByRole("button", { name: "center.teamSettings" }));
		expect(model.actions.selectTeam).not.toHaveBeenCalledWith(undefined);

		await user.click(screen.getByText("center.agentsSection"));
		expect(model.actions.selectTeam).toHaveBeenCalledWith(undefined);
	});

	it("leaves recruiting mode when the pointer lands outside the assembly regions", async () => {
		const teams = [team("squad")];
		const model = buildModel({
			teams,
			selectedTeam: teams[0],
			assembly: { name: "squad", memberIds: ["alpha"], leaderId: "alpha" },
			assemblyLeaderId: "alpha",
			assemblySubmittable: true,
		} as Partial<AgentCenterModel>);
		const user = userEvent.setup();
		renderView(model);

		// 阵容栏与智能体卡片是组队操作区，点这些不能把人踢出组队模式。
		await user.click(screen.getByText("center.assemblyTitle"));
		await user.click(screen.getByRole("button", { name: "alpha" }));
		expect(model.actions.cancelAssembly).not.toHaveBeenCalled();

		await user.click(screen.getByText("center.agentsSection"));
		expect(model.actions.cancelAssembly).toHaveBeenCalled();
		expect(model.actions.selectTeam).toHaveBeenCalledWith(undefined);
	});

	it("switches recruiting to another team when its card is clicked", async () => {
		const teams = [team("squad"), team("crew")];
		const model = buildModel({
			teams,
			selectedTeam: teams[0],
			assembly: { name: "squad", memberIds: ["alpha"], leaderId: "alpha" },
			assemblyLeaderId: "alpha",
			assemblySubmittable: true,
		} as Partial<AgentCenterModel>);
		const user = userEvent.setup();
		renderView(model);

		await user.click(screen.getByText("crew description"));
		expect(model.actions.startEditTeam).toHaveBeenCalledWith(expect.objectContaining({ id: "crew" }));
		expect(model.actions.cancelAssembly).not.toHaveBeenCalled();
	});

	it("marks recruited members and blocks saving until the team has a name", () => {
		const model = buildModel({
			assembly: { name: "", memberIds: ["alpha"], leaderId: "alpha" },
			assemblyLeaderId: "alpha",
			assemblySubmittable: false,
		});
		renderView(model);

		const recruitedMarker = document.querySelector<HTMLElement>('[data-agent-marker="recruited"]');
		const recruitMarker = document.querySelector<HTMLElement>('[data-agent-marker="recruit"]');
		expect(screen.getByRole("button", { name: "alpha" }).getAttribute("aria-pressed")).toBe("true");
		expect(screen.getByRole("button", { name: "beta" }).getAttribute("aria-pressed")).toBe("false");
		expect(recruitedMarker?.className).toContain("bg-destructive");
		expect(recruitedMarker?.firstElementChild?.className).toContain("icon-[solar--close-linear]");
		expect(recruitMarker?.firstElementChild?.className).toContain("icon-[solar--add-linear]");
		expect(screen.queryByRole("button", { name: "center.recruit" })).toBeNull();
		expect((screen.getByRole("button", { name: "center.saveTeam" }) as HTMLButtonElement).disabled).toBe(true);
	});
});

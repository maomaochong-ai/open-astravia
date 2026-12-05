// @vitest-environment jsdom

import type { AgentBlueprint, AgentProfile, AgentProfileUpdateImpact } from "@astravia/agent-team";
import { type ReactNode, useState } from "react";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AgentProfileEditor } from "./AgentProfileEditor";

vi.mock("react-i18next", () => ({
	useTranslation: () => ({
		t: (key: string, options?: Record<string, unknown>) =>
			`${key}${options?.name ?? options?.plugin ?? options?.count ?? options?.index ?? ""}`,
	}),
}));
vi.mock("@astravia-org/ui", () => ({
	Button: ({ children, ...props }: { children: ReactNode } & Record<string, unknown>) => (
		<button {...props}>{children}</button>
	),
	cn: (...values: readonly unknown[]) => values.filter(Boolean).join(" "),
	Input: (props: Record<string, unknown>) => <input {...props} />,
	Switch: ({
		checked,
		onCheckedChange,
		...props
	}: {
		checked: boolean;
		onCheckedChange: () => void;
	} & Record<string, unknown>) => (
		<button
			type="button"
			role="switch"
			aria-checked={checked}
			onClick={onCheckedChange}
			{...props}
		/>
	),
	// 编辑器经由 AppearanceSettingsView 引用了这个常量；mock 缺导出会让整个 suite 在收集阶段挂掉。
	SELECT_TRIGGER_CLASS: "select-trigger",
}));
vi.mock("react-virtuoso", () => ({
	GroupedVirtuoso: ({
		groupCounts,
		groupContent,
		itemContent,
	}: {
		groupCounts: readonly number[];
		groupContent: (index: number) => ReactNode;
		itemContent: (index: number) => ReactNode;
	}) => (
		<div>
			{groupCounts.map((count, groupIndex) => (
				<div key={groupIndex}>
					{groupContent(groupIndex)}
					{Array.from({ length: count }, (_, itemIndex) => {
						const offset = groupCounts
							.slice(0, groupIndex)
							.reduce((sum, value) => sum + value, 0);
						return <div key={itemIndex}>{itemContent(offset + itemIndex)}</div>;
					})}
				</div>
			))}
		</div>
	),
}));

const agent: AgentProfile = {
	id: "agent-1",
	revision: 2,
	name: "Researcher",
	description: "Find evidence",
	mentionHandle: "researcher",
	blueprintId: "researcher",
	abilities: { skills: [], mcpServers: [], plugins: [] },
	scope: { kind: "library" },
	createdAt: 0,
	updatedAt: 0,
};

const blueprint: AgentBlueprint = {
	id: "researcher",
	nameKey: "",
	descriptionKey: "",
	name: "Researcher",
	systemPrompt: "You are the Researcher. Establish the facts first.",
	defaultAbilities: { selectionMode: "all", skills: [], mcpServers: [], plugins: [] },
	source: { kind: "plugin", pluginId: "preset-agent" },
};

const impact: AgentProfileUpdateImpact = {
	agentProfileId: agent.id,
	teamIds: ["team-a", "team-b"],
	teamNames: ["A", "B"],
};

afterEach(cleanup);

describe("AgentProfileEditor", () => {
	it("keeps profile identity fields editable by default", async () => {
		const user = userEvent.setup();
		render(
			<AgentProfileEditor
				agent={agent}
				capabilities={[]}
				onPreview={vi.fn(async () => ({ ...impact, teamIds: [], teamNames: [] }))}
				onSave={vi.fn(async () => ({ updated: agent, impact }))}
			/>,
		);

		const name = screen.getByDisplayValue(agent.name) as HTMLInputElement;
		const description = screen.getByDisplayValue(agent.description) as HTMLTextAreaElement;
		expect(name.readOnly).toBe(false);
		expect(description.readOnly).toBe(false);
		await user.clear(name);
		await user.type(name, "Updated name");
		expect(name.value).toBe("Updated name");
	});

	it("keeps built-in identity fields editable", async () => {
		const user = userEvent.setup();
		render(
			<AgentProfileEditor
				agent={agent}
				capabilities={[]}
				onPreview={vi.fn(async () => ({ ...impact, teamIds: [], teamNames: [] }))}
				onSave={vi.fn(async () => ({ updated: agent, impact }))}
			/>,
		);

		const name = screen.getByDisplayValue(agent.name) as HTMLInputElement;
		const description = screen.getByDisplayValue(agent.description) as HTMLTextAreaElement;
		expect(name.readOnly).toBe(false);
		expect(description.readOnly).toBe(false);
		await user.clear(name);
		await user.type(name, "Renamed built-in");
		expect(name.value).toBe("Renamed built-in");
		expect((screen.getByLabelText("profile.searchAbilities") as HTMLInputElement).readOnly).toBe(false);
	});

	it("edits and persists the file-backed system prompt", async () => {
		const user = userEvent.setup();
		const onSave = vi.fn(async () => ({ updated: agent, impact }));
		render(
			<AgentProfileEditor
				agent={agent}
				capabilities={[]}
				onPreview={vi.fn(async () => ({ ...impact, teamIds: [], teamNames: [] }))}
				onSave={onSave}
			/>,
		);

		const prompt = screen.getByLabelText("profile.systemPrompt");
		await user.type(prompt, "Use file-backed instructions.");
		await user.click(screen.getByRole("button", { name: "profile.save" }));
		await waitFor(() => expect(onSave).toHaveBeenCalledWith(agent, expect.objectContaining({
			systemPrompt: "Use file-backed instructions.",
		})));
	});

	it("shows the blueprint prompt when the profile carries no override", () => {
		render(
			<AgentProfileEditor
				agent={agent}
				blueprint={blueprint}
				capabilities={[]}
				onPreview={vi.fn(async () => ({ ...impact, teamIds: [], teamNames: [] }))}
				onSave={vi.fn(async () => ({ updated: agent, impact }))}
			/>,
		);

		const prompt = screen.getByLabelText("profile.systemPrompt") as HTMLTextAreaElement;
		expect(prompt.value).toBe(blueprint.systemPrompt);
	});

	it("saves no override while the prompt still matches the blueprint default", async () => {
		const user = userEvent.setup();
		const onSave = vi.fn(async () => ({ updated: agent, impact }));
		render(
			<AgentProfileEditor
				agent={agent}
				blueprint={blueprint}
				capabilities={[]}
				onPreview={vi.fn(async () => ({ ...impact, teamIds: [], teamNames: [] }))}
				onSave={onSave}
			/>,
		);

		await user.click(screen.getByRole("button", { name: "profile.save" }));
		await waitFor(() =>
			expect(onSave).toHaveBeenCalledWith(agent, expect.objectContaining({ systemPrompt: "" })),
		);
	});

	it("keeps the prompt an override once the user edits it", async () => {
		const user = userEvent.setup();
		const onSave = vi.fn(async () => ({ updated: agent, impact }));
		render(
			<AgentProfileEditor
				agent={agent}
				blueprint={blueprint}
				capabilities={[]}
				onPreview={vi.fn(async () => ({ ...impact, teamIds: [], teamNames: [] }))}
				onSave={onSave}
			/>,
		);

		const prompt = screen.getByLabelText("profile.systemPrompt");
		await user.type(prompt, " Cite every source.");
		await user.click(screen.getByRole("button", { name: "profile.save" }));
		await waitFor(() =>
			expect(onSave).toHaveBeenCalledWith(
				agent,
				expect.objectContaining({ systemPrompt: `${blueprint.systemPrompt} Cite every source.` }),
			),
		);
	});

	it("requires confirmation before saving a profile shared by multiple teams", async () => {
		const user = userEvent.setup();
		const onPreview = vi.fn(async () => impact);
		const onSave = vi.fn(async () => ({ updated: agent, impact }));
		render(
			<AgentProfileEditor
				agent={agent}
				capabilities={[]}
				onPreview={onPreview}
				onSave={onSave}
			/>,
		);

		await user.click(screen.getByRole("button", { name: "profile.save" }));
		await waitFor(() => expect(screen.getByText(/profile.sharedImpact2/)).toBeTruthy());
		expect(onSave).not.toHaveBeenCalled();
		await user.click(screen.getByRole("button", { name: "profile.confirmSharedSave" }));
		await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
	});

	it("renders globally disabled capabilities as unavailable", () => {
		render(
			<AgentProfileEditor
				agent={agent}
				capabilities={[
					{
						id: "skill-one",
						kind: "skill",
						title: "Skill One",
						description: "",
						enabledGlobally: false,
					},
				]}
				onPreview={vi.fn(async () => ({ ...impact, teamIds: [], teamNames: [] }))}
				onSave={vi.fn(async () => ({ updated: agent, impact }))}
			/>,
		);
		const abilitySwitch = screen.getByRole("switch") as HTMLButtonElement;
		expect(abilitySwitch.disabled).toBe(true);
	});

	it("filters the ability catalog without rendering native selection controls", async () => {
		const user = userEvent.setup();
		render(
			<AgentProfileEditor
				agent={agent}
				capabilities={[
					{
						id: "research",
						kind: "skill",
						title: "Research",
						description: "Find evidence",
						enabledGlobally: true,
					},
					{
						id: "notion",
						kind: "mcp",
						title: "Notion",
						description: "Read pages",
						enabledGlobally: true,
					},
				]}
				onPreview={vi.fn(async () => ({ ...impact, teamIds: [], teamNames: [] }))}
				onSave={vi.fn(async () => ({ updated: agent, impact }))}
			/>,
		);

		expect(screen.getAllByRole("switch")).toHaveLength(2);
		expect(document.querySelector('input[type="checkbox"], select')).toBeNull();
		await user.type(screen.getByLabelText("profile.searchAbilities"), "notion");
		expect(screen.queryByText("Research")).toBeNull();
		expect(screen.getByText("Notion")).toBeTruthy();
	});

	it("hides an internal plugin skill but keeps it linked when the owning plugin is selected", async () => {
		const user = userEvent.setup();
		const onSave = vi.fn(async () => ({ updated: agent, impact: { ...impact, teamIds: [], teamNames: [] } }));
		render(
			<AgentProfileEditor
				agent={agent}
				capabilities={[
					{
						id: "create-content-campaign",
						kind: "skill",
						title: "Create campaign",
						description: "Plan a campaign",
						enabledGlobally: true,
						visibleInAgentConfiguration: false,
						sourcePluginId: "content-creation",
						sourceName: "Content Creation",
					},
					{
						id: "content-creation",
						kind: "plugin",
						title: "Content Creation",
						description: "Creation workspace",
						enabledGlobally: true,
					},
				]}
				onPreview={vi.fn(async () => ({ ...impact, teamIds: [], teamNames: [] }))}
				onSave={onSave}
			/>,
		);

		expect(screen.queryByText("Create campaign")).toBeNull();
		expect(screen.queryByText("profile.pluginSkillsContent Creation")).toBeNull();
		await user.click(screen.getByRole("switch", { name: "profile.toggleAbilityContent Creation" }));
		await user.click(screen.getByRole("button", { name: "profile.save" }));
		await waitFor(() =>
			expect(onSave).toHaveBeenCalledWith(
				agent,
				expect.objectContaining({
					abilities: expect.objectContaining({
						plugins: ["content-creation"],
						skills: ["create-content-campaign"],
					}),
				}),
			),
		);
	});

	it("edits identity fields in the sheet layout and saves them", async () => {
		const user = userEvent.setup();
		const onSave = vi.fn(async () => ({ updated: agent, impact }));
		function SheetHarness(): JSX.Element {
			const [saveRequest, setSaveRequest] = useState(0);
			return (
				<>
					<button type="button" onClick={() => setSaveRequest((value) => value + 1)}>
						sheet-save
					</button>
					<AgentProfileEditor
						agent={agent}
						capabilities={[]}
						layout="sheet"
						activeTab="basic"
						hideSaveAction
						saveRequest={saveRequest}
						onDraftChange={vi.fn()}
						onPreview={vi.fn(async () => ({ ...impact, teamIds: [], teamNames: [] }))}
						onSave={onSave}
					/>
				</>
			);
		}
		render(<SheetHarness />);

		const name = screen.getByDisplayValue(agent.name) as HTMLInputElement;
		const description = screen.getByDisplayValue(agent.description) as HTMLTextAreaElement;
		await user.clear(description);
		await user.type(description, "Owns the release checklist");
		await user.clear(name);
		await user.type(name, "Release captain");
		expect(description.value).toBe("Owns the release checklist");

		await user.click(screen.getByRole("button", { name: "sheet-save" }));
		await waitFor(() =>
			expect(onSave).toHaveBeenCalledWith(
				agent,
				expect.objectContaining({ name: "Release captain", description: "Owns the release checklist" }),
			),
		);
	});


	it("uploads a picture and saves it as the avatar", async () => {
		const user = userEvent.setup();
		const onSave = vi.fn(async () => ({ updated: agent, impact }));
		const uploadAvatar = vi.fn(async () => "astravia-file://local/home/pictures/mine.png");
		vi.stubGlobal("astravia", { agentTeams: { uploadAvatar } });
		render(
			<AgentProfileEditor
				agent={agent}
				capabilities={[]}
				onPreview={vi.fn(async () => ({ ...impact, teamIds: [], teamNames: [] }))}
				onSave={onSave}
			/>,
		);

		await user.click(screen.getByRole("button", { name: "profile.avatarUpload" }));
		await waitFor(() => expect(uploadAvatar).toHaveBeenCalled());
		// 上传的图片不在内置目录里，得自己占一格，否则选完就从列表里消失。
		await waitFor(() =>
			expect(screen.getAllByRole("button", { name: "profile.avatarUpload" })).toHaveLength(2),
		);

		await user.click(screen.getByRole("button", { name: "profile.save" }));
		await waitFor(() =>
			expect(onSave).toHaveBeenCalledWith(
				agent,
				expect.objectContaining({ avatar: "astravia-file://local/home/pictures/mine.png" }),
			),
		);
	});

	it("keeps the profile unchanged when the upload dialog is cancelled", async () => {
		const user = userEvent.setup();
		const onSave = vi.fn(async () => ({ updated: agent, impact }));
		vi.stubGlobal("astravia", { agentTeams: { uploadAvatar: vi.fn(async () => undefined) } });
		render(
			<AgentProfileEditor
				agent={agent}
				capabilities={[]}
				onPreview={vi.fn(async () => ({ ...impact, teamIds: [], teamNames: [] }))}
				onSave={onSave}
			/>,
		);

		await user.click(screen.getByRole("button", { name: "profile.avatarUpload" }));
		await user.click(screen.getByRole("button", { name: "profile.save" }));
		// 取消上传等于用户没挑图：档案里就不该出现 avatar 覆盖，头像继续跟着人设走。
		await waitFor(() => expect(onSave).toHaveBeenCalled());
		expect(onSave).not.toHaveBeenCalledWith(agent, expect.objectContaining({ avatar: expect.anything() }));
	});

	it("offers every built-in avatar and saves the selected stable asset path", async () => {
		const user = userEvent.setup();
		const onSave = vi.fn(async () => ({ updated: agent, impact }));
		render(
			<AgentProfileEditor
				agent={agent}
				capabilities={[]}
				onPreview={vi.fn(async () => ({ ...impact, teamIds: [], teamNames: [] }))}
				onSave={onSave}
			/>,
		);

		expect(screen.getAllByRole("button", { name: /profile.avatarOption/ })).toHaveLength(9);
		await user.click(screen.getByRole("button", { name: "profile.avatarOption9" }));
		await user.click(screen.getByRole("button", { name: "profile.save" }));
		await waitFor(() =>
			expect(onSave).toHaveBeenCalledWith(
				agent,
				expect.objectContaining({ avatar: "./agent-team-avatars/router.webp" }),
			),
		);
	});
});

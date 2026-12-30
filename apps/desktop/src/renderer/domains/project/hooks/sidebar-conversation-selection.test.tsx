// @vitest-environment jsdom
import { conversationTagsAtom, runningSessionPathsAtom, sessionContextMenuAtom } from "@shared/store/atoms";
import { createStore, Provider } from "jotai";
import type { PropsWithChildren } from "react";
import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
	type SidebarConversationInfo,
	sidebarConversationKey,
} from "../services/sidebar-conversation-projection";
import { useDefaultSessionListModel } from "./useDefaultSessionListModel";
import { useProjectGroupModel } from "./useProjectGroupModel";

vi.mock("react-i18next", () => ({
	useTranslation: () => ({ t: (key: string) => key, i18n: { language: "zh" } }),
}));

const ordinarySession: SidebarConversationInfo = {
	kind: "conversation",
	id: "ordinary-session",
	path: "C:/sessions/ordinary.jsonl",
	cwd: "C:/project",
	firstMessage: "Continue unfinished work",
	modifiedAt: 2,
};

const teamSession: SidebarConversationInfo = {
	kind: "agent-team",
	id: "team-session",
	path: "C:/sessions/team.jsonl",
	cwd: "C:/team-workspaces/team-session",
	firstMessage: "Team task",
	modifiedAt: 3,
	teamId: "team",
	teamSessionId: "team-session",
	memberAvatarUrls: [],
	sessionTitle: "Team task",
};

const sessions = [ordinarySession, teamSession];
const noop = (): void => {};
const wrapper = ({ children }: PropsWithChildren): JSX.Element => <Provider>{children}</Provider>;

function runningWrapper(path: string): ({ children }: PropsWithChildren) => JSX.Element {
	const store = createStore();
	store.set(runningSessionPathsAtom, new Set([path]));
	return ({ children }: PropsWithChildren): JSX.Element => <Provider store={store}>{children}</Provider>;
}

describe("sidebar conversation selection", () => {
	it("selects only the Team conversation in the default conversation list when an ordinary path is stale", () => {
		const { result } = renderHook(
			() =>
				useDefaultSessionListModel({
					activeSessionPath: ordinarySession.path,
					activeTeamSessionId: teamSession.teamSessionId,
					cwd: ordinarySession.cwd,
					filter: "conversation",
					onRenameSession: noop,
					onSelectSession: noop,
					sessions,
				}),
			{ wrapper },
		);

		expect(result.current.sessions.filter((session) => session.active).map((session) => session.key)).toEqual([
			"agent-team:team-session",
		]);
	});

	it("selects only the Team conversation inside a project when an ordinary path is stale", () => {
		const { result } = renderHook(
			() =>
				useProjectGroupModel({
					activeSessionPath: ordinarySession.path,
					activeTeamSessionId: teamSession.teamSessionId,
					isExpanded: true,
					onCollapse: noop,
					onExpand: noop,
					onNavigateProject: noop,
					onNewSession: noop,
					onRenameSession: noop,
					onSelectSession: noop,
					project: { cwd: ordinarySession.cwd, name: "OpenAstravia", sessionCount: sessions.length, type: "normal" },
					sessions,
				}),
			{ wrapper },
		);

		expect(result.current.sessionViews.filter((session) => session.active).map((session) => session.key)).toEqual([
			"agent-team:team-session",
		]);
	});

	it("marks Team conversations as running in both sidebar placements", () => {
		const defaultList = renderHook(
			() =>
				useDefaultSessionListModel({
					activeSessionPath: "",
					activeTeamSessionId: "",
					cwd: ordinarySession.cwd,
					filter: "conversation",
					onRenameSession: noop,
					onSelectSession: noop,
					sessions: [teamSession],
				}),
			{ wrapper: runningWrapper(teamSession.path) },
		);
		const projectList = renderHook(
			() =>
				useProjectGroupModel({
					activeSessionPath: "",
					activeTeamSessionId: "",
					isExpanded: true,
					onCollapse: noop,
					onExpand: noop,
					onNavigateProject: noop,
					onNewSession: noop,
					onRenameSession: noop,
					onSelectSession: noop,
					project: { cwd: ordinarySession.cwd, name: "OpenAstravia", sessionCount: 1, type: "normal" },
					sessions: [teamSession],
				}),
			{ wrapper: runningWrapper(teamSession.path) },
		);

		expect(defaultList.result.current.sessions[0]?.running).toBe(true);
		expect(projectList.result.current.sessionViews[0]?.running).toBe(true);
	});

	it("opens a mutable Team context menu from the default conversation list", () => {
		const store = createStore();
		const { result } = renderHook(
			() =>
				useDefaultSessionListModel({
					activeSessionPath: "",
					activeTeamSessionId: "",
					cwd: ordinarySession.cwd,
					filter: "conversation",
					onRenameSession: noop,
					onSelectSession: noop,
					sessions: [teamSession],
				}),
			{ wrapper: ({ children }) => <Provider store={store}>{children}</Provider> },
		);
		act(() =>
			result.current.actions.openContextMenu(
				{ clientX: 24, clientY: 36 } as React.MouseEvent,
				teamSession,
			),
		);

		expect(store.get(sessionContextMenuAtom)).toEqual({
			x: 24,
			y: 36,
			session: teamSession,
			allowMutations: true,
			// 下方对话列表里的 Team 会话与普通会话一样可打标签。
			canTag: true,
			// 默认「对话」列表里的会话不属于任何项目，可以单独移动到别的工作空间。
			independent: true,
		});
	});

	it("opens the same mutable Team context menu inside a project", () => {
		const store = createStore();
		const { result } = renderHook(
			() =>
				useProjectGroupModel({
					activeSessionPath: "",
					activeTeamSessionId: "",
					isExpanded: true,
					onCollapse: noop,
					onExpand: noop,
					onNavigateProject: noop,
					onNewSession: noop,
					onRenameSession: noop,
					onSelectSession: noop,
					project: { cwd: ordinarySession.cwd, name: "OpenAstravia", sessionCount: 1, type: "normal" },
					sessions: [teamSession],
				}),
			{ wrapper: ({ children }) => <Provider store={store}>{children}</Provider> },
		);
		const preventDefault = vi.fn();

		act(() =>
			result.current.actions.openSessionContextMenu(
				{ clientX: 48, clientY: 72, preventDefault } as unknown as React.MouseEvent,
				teamSession,
			),
		);

		expect(preventDefault).toHaveBeenCalledOnce();
		expect(store.get(sessionContextMenuAtom)).toEqual({
			x: 48,
			y: 72,
			session: teamSession,
			allowMutations: true,
			// 项目会话与下方对话列表一样可打标签。
			canTag: true,
			independent: false,
		});
	});

	it("maps tag colors for project sessions in the project list", () => {
		const store = createStore();
		store.set(conversationTagsAtom, {
			tags: [{ id: "urgent", name: "Urgent", color: "#ff5f57", createdAt: 1 }],
			assignments: { [ordinarySession.path]: ["urgent"] },
		});
		const { result } = renderHook(
			() =>
				useProjectGroupModel({
					activeSessionPath: "",
					activeTeamSessionId: "",
					isExpanded: true,
					onCollapse: noop,
					onExpand: noop,
					onNavigateProject: noop,
					onNewSession: noop,
					onRenameSession: noop,
					onSelectSession: noop,
					project: { cwd: ordinarySession.cwd, name: "OpenAstravia", sessionCount: 1, type: "normal" },
					sessions: [ordinarySession],
				}),
			{ wrapper: ({ children }) => <Provider store={store}>{children}</Provider> },
		);

		expect(result.current.sessionViews[0]?.tagColors).toEqual(["#ff5f57"]);
	});

	it("renames a Team session through the Team service from either sidebar placement", async () => {
		const renameSession = vi.fn(async () => ({}) as never);
		Object.defineProperty(window, "astravia", {
			configurable: true,
			value: { agentTeams: { renameSession } },
		});
		const { result } = renderHook(
			() =>
				useDefaultSessionListModel({
					activeSessionPath: "",
					activeTeamSessionId: "",
					cwd: ordinarySession.cwd,
					filter: "conversation",
					onRenameSession: noop,
					onSelectSession: noop,
					sessions: [teamSession],
				}),
			{ wrapper },
		);

		act(() => result.current.actions.rename(teamSession, "Renamed team"));
		await waitFor(() => expect(renameSession).toHaveBeenCalledWith(
			{ id: teamSession.teamSessionId, coordinationSessionPath: teamSession.path },
			"Renamed team",
		));
	});

	it("平铺列表里项目会话的选中与重命名按行所属项目的 cwd 路由", () => {
		const defaultCwd = "C:/default-conversations";
		const projectCwd = "C:/project-b";
		const projectSession: SidebarConversationInfo = {
			kind: "conversation",
			id: "project-session",
			path: "C:/sessions/project.jsonl",
			cwd: projectCwd,
			firstMessage: "Work on B",
			modifiedAt: 4,
		};
		const onSelectSession = vi.fn();
		const onRenameSession = vi.fn();
		const store = createStore();
		const { result } = renderHook(
			() =>
				useDefaultSessionListModel({
					activeSessionPath: "",
					activeTeamSessionId: "",
					cwd: defaultCwd,
					filter: "conversation",
					onRenameSession,
					onSelectSession,
					projectOrigins: new Map([
						[sidebarConversationKey(projectSession), { cwd: projectCwd, projectLabel: "B" }],
					]),
				sessions: [projectSession, ordinarySession],
			}),
		{ wrapper: ({ children }) => <Provider store={store}>{children}</Provider> },
	);

		act(() => result.current.actions.select(projectSession));
		expect(onSelectSession).toHaveBeenCalledWith(projectCwd, projectSession);

		act(() => result.current.actions.rename(projectSession, "Renamed"));
		expect(onRenameSession).toHaveBeenCalledWith(projectCwd, projectSession.path, "Renamed");

		// 默认区自己的会话不在表里，仍用传入的默认区 cwd 路由。
		act(() => result.current.actions.select(ordinarySession));
		expect(onSelectSession).toHaveBeenLastCalledWith(defaultCwd, ordinarySession);

		// 项目会话不能在菜单里单独换空间，默认区自己的会话可以。
		act(() =>
			result.current.actions.openContextMenu(
				{ clientX: 1, clientY: 2 } as React.MouseEvent,
				projectSession,
			),
		);
		expect(store.get(sessionContextMenuAtom)?.independent).toBe(false);
		act(() =>
			result.current.actions.openContextMenu(
				{ clientX: 1, clientY: 2 } as React.MouseEvent,
				ordinarySession,
			),
		);
		expect(store.get(sessionContextMenuAtom)?.independent).toBe(true);
	});
});

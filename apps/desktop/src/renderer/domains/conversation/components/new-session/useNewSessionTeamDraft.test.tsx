// @vitest-environment jsdom

import { createAgentTeamFixture } from "@astravia/agent-team";
import type { DesktopTeamSessionSnapshot } from "@preload/api-types/team-conversation-display";
import { inputValueAtom, selectedModelAtom, reasoningByModelAtom } from "@shared/store/atoms";
import { act, renderHook, waitFor } from "@testing-library/react";
import { getDefaultStore } from "jotai";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { takeTeamSessionHandoff } from "../../connectors/team/team-session-handoff";
import { teamTargetKey } from "./target";
import { useNewSessionTeamDraft } from "./useNewSessionTeamDraft";

const translate = vi.hoisted(() => (key: string) => key);
vi.mock("react-i18next", () => ({
	useTranslation: () => ({ t: translate }),
}));

const document = createAgentTeamFixture();
const team = document.teams[0];
if (!team) throw new Error("Agent Team fixture is missing");

const snapshot = {
	session: { id: "team-session-1" },
} as DesktopTeamSessionSnapshot;
const reservedSessionId = "11111111-1111-4111-8111-111111111111";

describe("useNewSessionTeamDraft", () => {
	const list = vi.fn(async () => document);
	const listBlueprints = vi.fn(async () =>
		document.agents.map((agent) => ({ id: agent.blueprintId, avatarUrl: `provided:${agent.blueprintId}` })),
	);
	const createSessionRecord = vi.fn(async () => snapshot);
	const setExecutionMode = vi.fn(async () => snapshot);
	const sendMessage = vi.fn(async () => snapshot);
	const prepareCwd = vi.fn<() => Promise<string | null>>(async () => "C:/projects/selected");
	const options = (onSent = vi.fn()) => ({
		targetKey: teamTargetKey(team.id),
		projectSelection: null,
		prepareCwd,
		onSent,
	});

	beforeEach(() => {
		vi.clearAllMocks();
		getDefaultStore().set(inputValueAtom, "");
		getDefaultStore().set(selectedModelAtom, null);
		getDefaultStore().set(reasoningByModelAtom, {});
		vi.spyOn(crypto, "randomUUID").mockReturnValue(reservedSessionId);
		Object.defineProperty(window, "astravia", {
			configurable: true,
			value: { agentTeams: { list, listBlueprints, createSessionRecord, setExecutionMode, sendMessage } },
		});
	});

	it("uses each member blueprint avatar in the new-session @ suggestions", async () => {
		const { result } = renderHook(() => useNewSessionTeamDraft(options()));

		await waitFor(() => expect(result.current.model?.members.length).toBeGreaterThan(0));
		await waitFor(() =>
			expect(result.current.model?.members.map((member) => member.avatar)).toEqual(
				result.current.model?.members.map((member) => `provided:${member.blueprintId}`),
			),
		);
		expect(listBlueprints).toHaveBeenCalledOnce();
	});

    it("keeps the chosen reasoning when the model is remembered globally, then sends that same selection", async () => {
        const store = getDefaultStore();
        store.set(selectedModelAtom, "p/old");
        store.set(reasoningByModelAtom, {});
        const { result } = renderHook(() => useNewSessionTeamDraft(options()));
        await waitFor(() => expect(result.current.model?.members.length).toBeGreaterThan(0));
        await act(async () => { await result.current.actions?.selectModel("p/new", "high"); });
        act(() => { store.set(selectedModelAtom, "p/new"); });
        expect(result.current.model).toMatchObject({ modelKey: "p/new", reasoning: "high" });
        act(() => result.current.actions?.setDraft("use the selected model"));
        await act(async () => { await result.current.actions?.send(); });
        expect(takeTeamSessionHandoff(reservedSessionId)).toMatchObject({ modelKey: "p/new", reasoning: "high" });
    });

	it("keeps one shared draft when the user changes the new-session target", async () => {
		const sharedDraft = "keep this task @C:/workspace/brief.md";
		getDefaultStore().set(inputValueAtom, sharedDraft);
		const teamKey = teamTargetKey(team.id);
		const initialProps: { targetKey: ReturnType<typeof teamTargetKey> | null } = { targetKey: teamKey };
		const { result, rerender } = renderHook(
			({ targetKey }: { targetKey: ReturnType<typeof teamTargetKey> | null }) =>
				useNewSessionTeamDraft({ ...options(), targetKey }),
			{ initialProps },
		);

		await waitFor(() => expect(result.current.model?.members.length).toBeGreaterThan(0));
		expect(result.current.model?.draft).toBe(sharedDraft);
		expect(result.current.model?.attachments).toEqual([
			expect.objectContaining({ path: "C:/workspace/brief.md", kind: "file" }),
		]);

		rerender({ targetKey: null });
		expect(getDefaultStore().get(inputValueAtom)).toBe(sharedDraft);

		rerender({ targetKey: teamKey });
		expect(result.current.model?.draft).toBe(sharedDraft);
	});

	it("appends a dropped attachment without rewriting the existing draft characters", async () => {
		const original = String.raw`严格逐步（不准确）深度分析以上所有文档，给我生成一套完整的示例剧本《全球死考：刚下刑场你让我去考试》第一季，简体中文，markdown格式，格式完全遵循；文档命名为；保存到：D:\workspace1\work1\示例小说改编团剧本库；版本号定义为v0.1.0，每迭代一次版本号增加0.01，v0.1.10=v0.2.0，v0.9.10=v1.0.0；`;
		const droppedPath = String.raw`D:\workspace1\work1\示例小说原文\《示例文档》第一季.md`;
		const token = "@D:/workspace1/work1/示例小说原文/《示例文档》第一季.md";
		const attachment = { path: droppedPath, name: "《示例文档》第一季.md", kind: "file" as const };
		const { result } = renderHook(() => useNewSessionTeamDraft(options()));

		await waitFor(() => expect(result.current.actions).not.toBeNull());
		act(() => result.current.actions?.setDraft(original));
		act(() => result.current.actions?.addAttachments([attachment]));

		expect(result.current.model?.draft).toBe(`${original} ${token}`);
		expect(result.current.model?.draft.replaceAll(" ", "")).toBe(`${original}${token}`);
		expect(result.current.model?.attachments).toEqual([
			{
				path: "D:/workspace1/work1/示例小说原文/《示例文档》第一季.md",
				name: "《示例文档》第一季.md",
				kind: "file",
			},
		]);

		act(() => result.current.actions?.addAttachments([attachment]));
		expect(result.current.model?.draft).toBe(`${original} ${token}`);
	});

	it("restores member mentions only for their original team while keeping the visible text shared", async () => {
		const member = team.members[0];
		if (!member) throw new Error("Agent Team fixture has no member");
		const teamKey = teamTargetKey(team.id);
		const initialProps: { targetKey: ReturnType<typeof teamTargetKey> | null } = { targetKey: teamKey };
		const { result, rerender } = renderHook(
			({ targetKey }: { targetKey: ReturnType<typeof teamTargetKey> | null }) =>
				useNewSessionTeamDraft({ ...options(), targetKey }),
			{ initialProps },
		);

		await waitFor(() => expect(result.current.model?.members.length).toBeGreaterThan(0));
		act(() =>
			result.current.actions?.setDraft(`@${member.handle} review this`, [
				{
					kind: "member",
					memberId: member.id,
					handle: member.handle,
					label: member.handle,
				},
				{ kind: "text", text: " review this" },
			]),
		);

		expect(getDefaultStore().get(inputValueAtom)).toBe(`@${member.handle} review this`);
		expect(result.current.model?.draftMemberMentions).toHaveLength(1);
		expect(result.current.model?.members.find((candidate) => candidate.id === member.id)?.selected).toBe(true);

		rerender({ targetKey: null });
		expect(getDefaultStore().get(inputValueAtom)).toBe(`@${member.handle} review this`);

		rerender({ targetKey: teamTargetKey("another-team") });
		expect(result.current.model?.draft).toBe(`@${member.handle} review this`);
		expect(result.current.model?.draftMemberMentions).toEqual([]);

		rerender({ targetKey: teamKey });
		await waitFor(() => expect(result.current.model?.draftMemberMentions).toHaveLength(1));
		expect(result.current.model?.members.find((candidate) => candidate.id === member.id)?.selected).toBe(true);
	});

	it("does not resurrect stale member routing after the shared draft is cleared", async () => {
		const member = team.members[0];
		if (!member) throw new Error("Agent Team fixture has no member");
		const text = `@${member.handle} review this`;
		const teamKey = teamTargetKey(team.id);
		const initialProps: { targetKey: ReturnType<typeof teamTargetKey> | null } = { targetKey: teamKey };
		const { result, rerender } = renderHook(
			({ targetKey }: { targetKey: ReturnType<typeof teamTargetKey> | null }) =>
				useNewSessionTeamDraft({ ...options(), targetKey }),
			{ initialProps },
		);

		await waitFor(() => expect(result.current.model?.members.length).toBeGreaterThan(0));
		act(() =>
			result.current.actions?.setDraft(text, [
				{ kind: "member", memberId: member.id, handle: member.handle, label: member.handle },
				{ kind: "text", text: " review this" },
			]),
		);
		rerender({ targetKey: null });
		act(() => {
			getDefaultStore().set(inputValueAtom, "");
			getDefaultStore().set(inputValueAtom, text);
		});

		rerender({ targetKey: teamKey });
		expect(result.current.model?.draft).toBe(text);
		expect(result.current.model?.draftMemberMentions).toEqual([]);
	});

	it("keeps the draft interactive before session creation and sends through the team chain", async () => {
		const onSent = vi.fn();
		const { result } = renderHook(() => useNewSessionTeamDraft(options(onSent)));

		await waitFor(() => expect(result.current.actions).not.toBeNull());
		act(() => result.current.actions?.setDraft("hello team"));
		await act(async () => {
			await result.current.actions?.send();
		});

		expect(createSessionRecord).not.toHaveBeenCalled();
		expect(setExecutionMode).not.toHaveBeenCalled();
		expect(sendMessage).not.toHaveBeenCalled();
		expect(prepareCwd).not.toHaveBeenCalled();
		expect(takeTeamSessionHandoff(reservedSessionId)).toMatchObject({
			text: "hello team",
			memberMentions: [],
			document,
		});
		expect(getDefaultStore().get(inputValueAtom)).toBe("");
		expect(onSent).toHaveBeenCalledWith(reservedSessionId);
	});

	it("captures the selected project as this Team session's workspace", async () => {
		const onSent = vi.fn();
		const { result } = renderHook(() =>
			useNewSessionTeamDraft({
				...options(onSent),
				projectSelection: { kind: "project", cwd: "C:/projects/selected", name: "Selected" },
			}),
		);

		await waitFor(() => expect(result.current.actions).not.toBeNull());
		act(() => result.current.actions?.setDraft("work in project"));
		await act(async () => result.current.actions?.send());

		expect(prepareCwd).toHaveBeenCalledOnce();
		expect(takeTeamSessionHandoff(reservedSessionId)).toMatchObject({
			workspace: { kind: "project", path: "C:/projects/selected" },
		});
		expect(onSent).toHaveBeenCalledWith(reservedSessionId);
	});

	it("keeps the draft on the new-session page when project preparation fails", async () => {
		prepareCwd.mockResolvedValueOnce(null);
		const onSent = vi.fn();
		const { result } = renderHook(() =>
			useNewSessionTeamDraft({
				...options(onSent),
				projectSelection: { kind: "pending-create", name: "New project" },
			}),
		);

		await waitFor(() => expect(result.current.actions).not.toBeNull());
		act(() => result.current.actions?.setDraft("keep me"));
		await act(async () => result.current.actions?.send());

		expect(onSent).not.toHaveBeenCalled();
		expect(result.current.model?.draft).toBe("keep me");
	});

	it("deduplicates repeated sends while the selected project is being prepared", async () => {
		let finishPreparing: ((cwd: string) => void) | undefined;
		prepareCwd.mockImplementationOnce(
			() =>
				new Promise((resolve) => {
					finishPreparing = resolve;
				}),
		);
		const onSent = vi.fn();
		const { result } = renderHook(() =>
			useNewSessionTeamDraft({
				...options(onSent),
				projectSelection: { kind: "project", cwd: "C:/projects/selected", name: "Selected" },
			}),
		);

		await waitFor(() => expect(result.current.actions).not.toBeNull());
		act(() => result.current.actions?.setDraft("only once"));
		await act(async () => {
			const first = result.current.actions?.send();
			const second = result.current.actions?.send();
			expect(prepareCwd).toHaveBeenCalledOnce();
			finishPreparing?.("C:/projects/selected");
			await Promise.all([first, second]);
		});

		expect(onSent).toHaveBeenCalledOnce();
	});

	it("mounts the composer before the team catalog finishes loading", async () => {
		let resolveCatalog: ((value: typeof document) => void) | undefined;
		list.mockImplementationOnce(
			() =>
				new Promise((resolve) => {
					resolveCatalog = resolve;
				}),
		);
		const { result } = renderHook(() => useNewSessionTeamDraft(options()));

		expect(result.current.model).not.toBeNull();
		expect(result.current.actions).not.toBeNull();
		expect(result.current.model?.editorEnabled).toBe(true);
		act(() => result.current.actions?.setDraft("首帧可编辑"));
		expect(result.current.model?.draft).toBe("首帧可编辑");

		await act(async () => {
			resolveCatalog?.(document);
		});
		await waitFor(() => expect(result.current.model?.members.length).toBeGreaterThan(0));
	});

	it("navigates at session handoff and keeps edits separate from the sent snapshot", async () => {
		const onSent = vi.fn();
		const { result } = renderHook(() => useNewSessionTeamDraft(options(onSent)));
		await waitFor(() => expect(result.current.actions).not.toBeNull());
		act(() => result.current.actions?.setDraft("already sent"));

		await act(async () => {
			await result.current.actions?.send();
		});
		await waitFor(() => expect(onSent).toHaveBeenCalledWith(reservedSessionId));
		act(() => result.current.actions?.setDraft("new draft after handoff"));
		expect(result.current.model?.editorEnabled).toBe(true);
		expect(result.current.model?.status).toBe("ready");
		expect(result.current.model?.draft).toBe("new draft after handoff");

		expect(result.current.model?.draft).toBe("new draft after handoff");
		expect(takeTeamSessionHandoff(reservedSessionId)).toMatchObject({ text: "already sent" });
	});

	it("preserves edits made while a selected project is being prepared", async () => {
		let finishPreparing: ((cwd: string) => void) | undefined;
		prepareCwd.mockImplementationOnce(
			() =>
				new Promise((resolve) => {
					finishPreparing = resolve;
				}),
		);
		const onSent = vi.fn();
		const { result } = renderHook(() =>
			useNewSessionTeamDraft({
				...options(onSent),
				projectSelection: { kind: "project", cwd: "C:/projects/selected", name: "Selected" },
			}),
		);

		await waitFor(() => expect(result.current.actions).not.toBeNull());
		act(() => result.current.actions?.setDraft("already sent"));
		let sending: Promise<void> | undefined;
		act(() => {
			sending = result.current.actions?.send();
		});
		act(() => result.current.actions?.setDraft("next task"));
		await act(async () => {
			finishPreparing?.("C:/projects/selected");
			await sending;
		});

		expect(getDefaultStore().get(inputValueAtom)).toBe("next task");
		expect(takeTeamSessionHandoff(reservedSessionId)).toMatchObject({ text: "already sent" });
		expect(onSent).toHaveBeenCalledWith(reservedSessionId);
	});
});

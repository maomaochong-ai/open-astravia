// @vitest-environment jsdom
import {
	automationSessionLinksAtom,
	type BatchProject,
	batchProjectsAtom,
	defaultImConversationCwdAtom,
	manageSessionsProjectAtom,
	projectsAtom,
	type SessionInfo,
	sessionsMapAtom,
	toastsAtom,
} from "@shared/store/atoms";
import { act, cleanup, renderHook } from "@testing-library/react";
import { getDefaultStore } from "jotai";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useSessionContextMenuModel } from "./useSessionContextMenuModel";

vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock("@tanstack/react-router", () => ({ useNavigate: () => vi.fn() }));

const PROJECT = "/work/widgets";
const CONVERSATIONS = "/home/.astravia/conversation";
const CLAW = "/home/.astravia/im-gateway/conversation";
const SESSION_ID = "eff64632-38b2-4a62-bdff-c15fbcbe5c89";
const FILE = "ZWZmNjQ2MzItMzhiMi00YTYyLWJkZmYtYzE1ZmJjYmU1Yzg5.conversation.jsonl";
const WORKSPACE_ID = "d80e8d06-12a3-4d0d-a24a-27d119a7af8b";
const store = getDefaultStore();
const writeText = vi.fn(async (_text: string) => undefined);

const session = (id: string, path: string, cwd: string): SessionInfo => ({
	id,
	path,
	cwd,
	firstMessage: "hi",
	modifiedAt: 1,
});
const projectSession = session(SESSION_ID, `/s/widgets/${FILE}`, PROJECT);
const conversation = session(SESSION_ID, `/s/chat/${FILE}`, `${CONVERSATIONS}/${WORKSPACE_ID}`);

beforeEach(() => {
	writeText.mockClear();
	Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
	Object.defineProperty(window, "astravia", {
		configurable: true,
		value: {
			config: { get: async () => ({ projects: [], archivedProjects: [] }), onProjectsChanged: () => () => {} },
			im: { onSessionChanged: () => () => {} },
			session: { listRunning: async () => [], listSessions: async () => [], onSessionsChanged: () => () => {} },
		},
	});
	store.set(toastsAtom, []);
	store.set(batchProjectsAtom, []);
	store.set(automationSessionLinksAtom, new Map());
	store.set(defaultImConversationCwdAtom, CLAW);
	store.set(manageSessionsProjectAtom, null);
	store.set(projectsAtom, [
		{ cwd: PROJECT, name: "Widgets", sessionCount: 1, type: "normal" },
		{ cwd: CONVERSATIONS, name: "Conversations", sessionCount: 1, type: "normal", isDefault: true },
	]);
	store.set(
		sessionsMapAtom,
		new Map([
			[PROJECT, [projectSession]],
			[CONVERSATIONS, [conversation]],
		]),
	);
});
afterEach(cleanup);

async function copyFrom(target: SessionInfo) {
	let open = true;
	const onClose = () => {
		open = false;
	};
	const { result } = renderHook(() => useSessionContextMenuModel(target, true, false, onClose, vi.fn()));
	await act(async () => result.current.onCopySessionId?.());
	expect(open).toBe(false);
	return {
		label: result.current.labels.copySessionId,
		copied: writeText.mock.calls[0]?.[0],
		toast: store.get(toastsAtom).at(-1),
	};
}

describe("copying a session id from the sidebar menu", () => {
	it("copies a project session's id", async () => {
		const { label, copied, toast } = await copyFrom(projectSession);
		expect(label).toBe("contextMenu.copySessionId.project");
		expect(copied).toBe(`proj-${SESSION_ID}`);
		expect(toast).toMatchObject({ variant: "success", message: "contextMenu.sessionIdCopied" });
	});

	it("copies a conversation's own id, not the uuid of its working directory", async () => {
		const { label, copied, toast } = await copyFrom(conversation);
		expect(label).toBe("contextMenu.copySessionId.conversation");
		expect(copied).toBe(`conv-${SESSION_ID}`);
		expect(toast?.message).toBe("contextMenu.sessionIdCopied");
	});

	it("copies the session id of a batch task, whose row carries the task id", async () => {
		const path = `C:\\s\\batch\\${FILE}`;
		const batch: BatchProject = {
			id: "batch-1",
			name: "Batch",
			prompt: "",
			concurrency: 1,
			createdAt: 1,
			updatedAt: 1,
			tasks: [
				{
					id: "task-1",
					name: "Task",
					cwd: "/batch/1",
					sourcePath: "/src",
					status: "completed",
					sessionPath: path,
					createdAt: 1,
					updatedAt: 1,
				},
			],
		};
		store.set(batchProjectsAtom, [batch]);
		const { label, copied } = await copyFrom(session("task-1", path, "/batch/1"));
		expect(label).toBe("contextMenu.copySessionId.batch");
		expect(copied).toBe(`batch-${SESSION_ID}`);
	});

	it("marks sessions an automation created, but not one the user bound to it", async () => {
		const link = { sessionPath: projectSession.path, taskId: "t1", taskName: "Daily" };
		store.set(automationSessionLinksAtom, new Map([[projectSession.path, { ...link, mode: "new-session" }]]));
		const created = await copyFrom(projectSession);
		expect(created.label).toBe("contextMenu.copySessionId.automation");
		expect(created.copied).toBe(`auto-${SESSION_ID}`);

		writeText.mockClear();
		store.set(automationSessionLinksAtom, new Map([[projectSession.path, { ...link, mode: "same-session" }]]));
		expect((await copyFrom(projectSession)).copied).toBe(`proj-${SESSION_ID}`);
	});

	it("marks Claw sessions, including ones running in a dated subdirectory", async () => {
		const { label, copied } = await copyFrom(session(SESSION_ID, `/s/claw/${FILE}`, `${CLAW}/2026-12-28`));
		expect(label).toBe("contextMenu.copySessionId.claw");
		expect(copied).toBe(`claw-${SESSION_ID}`);
	});

	it("falls back to the listed id for legacy session files", async () => {
		const legacy = session("legacy-id", "/s/2026-03-30T07-33-40-795Z_legacy-id.jsonl", PROJECT);
		store.set(sessionsMapAtom, new Map([[PROJECT, [legacy]]]));
		const { copied } = await copyFrom(legacy);
		expect(copied).toBe("proj-legacy-id");
	});

	it("says so when the clipboard refuses", async () => {
		writeText.mockRejectedValueOnce(new Error("denied"));
		const { toast } = await copyFrom(conversation);
		expect(toast).toMatchObject({ variant: "error", message: "contextMenu.copySessionIdFailed" });
	});
});

describe("managing the project a session belongs to", () => {
	const manageItemFor = (target: SessionInfo) => {
		const { result } = renderHook(() => useSessionContextMenuModel(target, true, true, vi.fn(), vi.fn()));
		return result.current.extraItems?.find((item) => item.id === "manage-project-sessions");
	};

	it("opens the project's session manager, also for a session running in a worktree", () => {
		const worktree = session("w", "/s/there.jsonl", `${PROJECT}/.worktrees/w1`);
		store.set(sessionsMapAtom, new Map([[PROJECT, [worktree]]]));
		const item = manageItemFor(worktree);
		act(() => {
			if (item?.kind === "item") item.onSelect();
		});
		expect(store.get(manageSessionsProjectAtom)?.cwd).toBe(PROJECT);
	});

	it("is not offered for conversations outside a project", () => {
		expect(manageItemFor(conversation)).toBeUndefined();
	});

	it("offers the tag submenu when project sessions can be tagged", () => {
		const { result } = renderHook(() => useSessionContextMenuModel(projectSession, true, true, vi.fn(), vi.fn()));
		expect(result.current.extraItems?.some((item) => item.id === "tags")).toBe(true);
	});
});

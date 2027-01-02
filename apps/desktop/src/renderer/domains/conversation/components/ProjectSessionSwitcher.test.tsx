// @vitest-environment jsdom
import { openSessionFnRef, type SessionInfo, sessionsMapAtom } from "@shared/store/atoms";
import { standaloneActivityByScopeAtom } from "@shared/store/standalone-activity-atoms";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createStore, Provider } from "jotai";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ProjectSessionSwitcher } from "./ProjectSessionSwitcher";

const navigate = vi.fn(async () => undefined);
let listedSessions: SessionInfo[] = [];

vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock("@tanstack/react-router", () => ({ useNavigate: () => navigate }));

function session(path: string, name: string, access?: SessionInfo["access"]): SessionInfo {
	return {
		id: path,
		path,
		cwd: "/repo",
		name,
		firstMessage: name,
		modifiedAt: 1,
		...(access ? { access } : {}),
	};
}

const READABLE = { readHistory: true, resume: true, rename: true, delete: true };
const READ_ONLY = { readHistory: true, resume: false, rename: true, delete: true };
const UNAVAILABLE = { readHistory: false, resume: false, rename: false, delete: false };

beforeEach(() => {
	listedSessions = [];
	Object.defineProperty(window, "astravia", {
		configurable: true,
		value: {
			config: { onProjectsChanged: () => () => {} },
			im: { onSessionChanged: () => () => {} },
			session: {
				listSessions: vi.fn(async () => listedSessions),
				onSessionsChanged: () => () => {},
			},
		},
	});
});

afterEach(() => {
	cleanup();
	openSessionFnRef.current = null;
	navigate.mockClear();
});

describe("ProjectSessionSwitcher", () => {
	it("lists other sessions of the project and opens the selected one", async () => {
		const user = userEvent.setup();
		const store = createStore();
		listedSessions = [
			session("/repo/a.jsonl", "Alpha", READABLE),
			session("/repo/b.jsonl", "Beta", READABLE),
			session("/repo/broken.jsonl", "Broken", UNAVAILABLE),
			session("/repo/gone.jsonl", "Gone", READ_ONLY),
		];
		store.set(sessionsMapAtom, new Map([["/repo", listedSessions]]));
		const open = vi.fn(async () => undefined);
		openSessionFnRef.current = open;
		store.set(
			standaloneActivityByScopeAtom,
			new Map([["/repo/b.jsonl", { enabled: true, keys: ["file"], active: "file" }]]),
		);

		render(
			<Provider store={store}>
				<ProjectSessionSwitcher projectCwd="/repo" projectName="Widgets" currentSessionPath="/repo/a.jsonl" />
			</Provider>,
		);

		await user.click(screen.getByRole("button", { name: "sessionSwitcher.trigger" }));
		expect(await screen.findByRole("menuitem", { name: /Beta/ })).toBeTruthy();
		expect(screen.getByRole("menuitem", { name: /Alpha/ })).toBeTruthy();
		expect(screen.queryByRole("menuitem", { name: /Broken/ })).toBeNull();

		await user.click(screen.getByRole("menuitem", { name: /Beta/ }));
		expect(open).toHaveBeenCalledWith("/repo", "/repo/b.jsonl");
		expect(store.get(standaloneActivityByScopeAtom).get("/repo/b.jsonl")?.active).toBeNull();

		// 只读会话走 viewer 路由。
		await user.click(screen.getByRole("button", { name: "sessionSwitcher.trigger" }));
		await user.click(await screen.findByRole("menuitem", { name: /Gone/ }));
		expect(navigate).toHaveBeenCalledWith({
			to: "/viewer/$path",
			params: { path: encodeURIComponent("/repo/gone.jsonl") },
		});
	});

	it("selecting the current session returns to the conversation tab without reopening it", async () => {
		const user = userEvent.setup();
		const store = createStore();
		listedSessions = [session("/repo/a.jsonl", "Alpha", READABLE)];
		store.set(sessionsMapAtom, new Map([["/repo", listedSessions]]));
		const open = vi.fn(async () => undefined);
		openSessionFnRef.current = open;
		store.set(
			standaloneActivityByScopeAtom,
			new Map([["/repo/a.jsonl", { enabled: true, keys: ["file"], active: "file" }]]),
		);

		render(
			<Provider store={store}>
				<ProjectSessionSwitcher projectCwd="/repo" projectName="Widgets" currentSessionPath="/repo/a.jsonl" />
			</Provider>,
		);

		await user.click(screen.getByRole("button", { name: "sessionSwitcher.trigger" }));
		await user.click(await screen.findByRole("menuitem", { name: /Alpha/ }));

		expect(open).not.toHaveBeenCalled();
		expect(store.get(standaloneActivityByScopeAtom).get("/repo/a.jsonl")?.active).toBeNull();
	});
});

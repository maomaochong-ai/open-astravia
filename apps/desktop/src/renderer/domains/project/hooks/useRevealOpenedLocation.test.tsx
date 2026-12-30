// @vitest-environment jsdom
import {
	activeSessionAtom,
	batchProjectsAtom,
	conversationTagsAtom,
	defaultConversationCwdAtom,
	defaultConversationFilterAtom,
	expandedBatchProjectsAtom,
	expandedProjectsAtom,
	pendingSessionOpenAtom,
} from "@shared/store/atoms";
import { sidebarProjectsOpenAtom } from "@shared/store/sidebar-disclosure-atoms";
import { INITIAL_SPACES, MAIN_SPACE, selectSpace, spacesAtom } from "@shared/store/spaces";
import { act, render } from "@testing-library/react";
import { createStore, Provider } from "jotai";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useRevealOpenedLocation } from "./useRevealOpenedLocation";

// 展开项目后的读列表会等一帧绘制；等待用的定时器活得比用例久，直接放行。
vi.mock("@shared/lib/committed-paint", () => ({ waitForCommittedPaint: async () => "painted" }));

const DEFAULT_CWD = "/test/default-conversations";
const PROJECT_CWD = "/test/work-project";
const PROJECT_SESSION = "/test/sessions/project.jsonl";
const CHAT_SESSION = "/test/sessions/chat.jsonl";

interface Page {
	currentPath: string;
	routeCwd?: string;
	restoring?: boolean;
}

function Harness({ currentPath, routeCwd = "", restoring = false }: Page): null {
	useRevealOpenedLocation({ currentPath, routeCwd, restoring });
	return null;
}

/** 当前在主工作空间，项目在 Work 空间，项目区收起。 */
function setup(initial: Page) {
	const store = createStore();
	store.set(defaultConversationCwdAtom, DEFAULT_CWD);
	store.set(spacesAtom, {
		...INITIAL_SPACES,
		spaces: [{ id: "work", name: "Work", icon: { kind: "solar", value: "code" } }],
		projects: { [PROJECT_CWD]: "work" },
		conversations: {},
	});
	store.set(sidebarProjectsOpenAtom, false);
	const tree = (page: Page) => (
		<Provider store={store}>
			<Harness {...page} />
		</Provider>
	);
	const view = render(tree(initial));
	return {
		store,
		show: (page: Page) => view.rerender(tree(page)),
		selected: () => store.get(spacesAtom).selected,
		startOpening: (cwd: string, sessionPath: string) =>
			act(() => store.set(pendingSessionOpenAtom, { cwd, sessionPath, interactionId: "open" })),
		finishOpening: (cwd: string, sessionPath: string) =>
			act(() => {
				store.set(activeSessionAtom, { cwd, sessionPath, runtimeId: "runtime" } as never);
				store.set(pendingSessionOpenAtom, null);
			}),
	};
}

describe("useRevealOpenedLocation", () => {
	beforeEach(() => {
		vi.stubGlobal("astravia", {
			session: { listSessions: async () => [], onSessionsChanged: () => {} },
			im: { onSessionChanged: () => {} },
			project: { readMeta: async () => null, onProjectsChanged: () => {} },
			config: { get: async () => ({ projects: [] }), onProjectsChanged: () => {} },
		});
	});
	afterEach(() => {
		vi.unstubAllGlobals();
		localStorage.clear();
	});

	it("follows a project session opened from a plugin page into its space and expands the project", () => {
		const app = setup({ currentPath: "/plugin/gallery" });

		app.startOpening(PROJECT_CWD, PROJECT_SESSION);

		expect(app.selected()).toBe("work");
		expect(app.store.get(sidebarProjectsOpenAtom)).toBe(true);
		expect(app.store.get(expandedProjectsAtom)).toEqual(new Set([PROJECT_CWD]));
	});

	it("keeps the space when the opened session turns out to run in an unknown worktree directory", () => {
		const app = setup({ currentPath: "/" });

		app.startOpening(PROJECT_CWD, PROJECT_SESSION);
		app.finishOpening("/elsewhere/worktree", PROJECT_SESSION);

		expect(app.selected()).toBe("work");
	});

	it("leaves later manual space switches and collapses alone", () => {
		const app = setup({ currentPath: "/" });
		app.startOpening(PROJECT_CWD, PROJECT_SESSION);
		app.finishOpening(PROJECT_CWD, PROJECT_SESSION);

		act(() => {
			app.store.set(spacesAtom, (state) => selectSpace(state, MAIN_SPACE));
			app.store.set(expandedProjectsAtom, new Set<string>());
		});
		app.show({ currentPath: "/" });
		expect(app.selected()).toBe(MAIN_SPACE);

		// 从别的页面回到同一个会话：空间要对得上，但收起的项目不再替用户展开。
		app.show({ currentPath: "/automation" });
		app.show({ currentPath: "/" });
		expect(app.selected()).toBe("work");
		expect(app.store.get(expandedProjectsAtom).size).toBe(0);
	});

	it("follows a conversation into the space it was assigned to", () => {
		const app = setup({ currentPath: "/" });
		app.store.set(spacesAtom, (state) => ({
			...state,
			conversations: { [CHAT_SESSION]: "work" },
		}));

		app.startOpening(DEFAULT_CWD, CHAT_SESSION);
		expect(app.selected()).toBe("work");
	});

	it("follows a project's new-session page, but stays put for a plain new conversation", () => {
		const app = setup({ currentPath: "/plugin/gallery" });

		app.show({ currentPath: "/new-session", routeCwd: PROJECT_CWD });
		expect(app.selected()).toBe("work");

		app.show({ currentPath: "/new-session", routeCwd: DEFAULT_CWD });
		expect(app.selected()).toBe("work");
	});

	it("reveals a batch task session under its batch project in the main space", () => {
		const app = setup({ currentPath: "/batch-tasks" });
		act(() => {
			app.store.set(spacesAtom, (state) => selectSpace(state, "work"));
			app.store.set(batchProjectsAtom, [
				{ id: "batch-1", name: "Batch", tasks: [{ id: "t1", cwd: PROJECT_CWD, sessionPath: PROJECT_SESSION }] },
			] as never);
		});

		app.startOpening(PROJECT_CWD, PROJECT_SESSION);

		expect(app.selected()).toBe(MAIN_SPACE);
		expect(app.store.get(expandedBatchProjectsAtom)).toEqual(new Set(["batch-1"]));
	});

	it("does not reopen collapsed sections while restoring the last session at startup", () => {
		const app = setup({ currentPath: "/", restoring: true });

		app.startOpening(PROJECT_CWD, PROJECT_SESSION);
		app.finishOpening(PROJECT_CWD, PROJECT_SESSION);
		app.show({ currentPath: "/" });

		expect(app.store.get(sidebarProjectsOpenAtom)).toBe(false);
		expect(app.store.get(expandedProjectsAtom).size).toBe(0);
	});

	it("leaves the tag filter only when the opened session does not carry that tag", () => {
		const app = setup({ currentPath: "/" });
		app.store.set(conversationTagsAtom, { tags: [], assignments: { [PROJECT_SESSION]: ["blue"] } } as never);
		app.store.set(defaultConversationFilterAtom, "tag:blue");

		app.startOpening(PROJECT_CWD, PROJECT_SESSION);
		expect(app.store.get(defaultConversationFilterAtom)).toBe("tag:blue");

		app.startOpening(DEFAULT_CWD, CHAT_SESSION);
		expect(app.store.get(defaultConversationFilterAtom)).toBe("conversation");
	});

	it("keeps filters while restoring at startup", () => {
		const app = setup({ currentPath: "/", restoring: true });
		app.store.set(defaultConversationFilterAtom, "tag:blue");

		app.startOpening(DEFAULT_CWD, CHAT_SESSION);

		expect(app.store.get(defaultConversationFilterAtom)).toBe("tag:blue");
	});
});

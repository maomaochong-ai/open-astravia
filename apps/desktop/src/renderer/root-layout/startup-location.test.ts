// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const LAST_SESSION_KEY = "astravia-last-active-session";
const SPACES_KEY = "astravia.desktop-spaces.v1";
const session = { cwd: "/work", sessionPath: "/history/work.jsonl" };
const workLocation = { kind: "conversation", cwd: session.cwd, path: session.sessionPath };
const mainLocation = { kind: "project", cwd: "/main-project" };

/** 模拟一次页面加载：模块状态全部重来，localStorage 保留。 */
async function loadPage(launchId: string | null) {
	vi.resetModules();
	const { resetStartupLocationOnLaunch } = await import("./startup-location");
	resetStartupLocationOnLaunch(launchId);
	const { getDefaultStore } = await import("jotai");
	const { spacesAtom } = await import("@shared/store/spaces");
	const { readLastActiveSession } = await import("@shared/store/last-active-session-storage");
	return { spaces: getDefaultStore().get(spacesAtom), lastSession: readLastActiveSession() };
}

/** 用户在 Work 空间里打开了一个会话。 */
function saveOpenSession(): void {
	localStorage.setItem(LAST_SESSION_KEY, JSON.stringify(session));
	localStorage.setItem(
		SPACES_KEY,
		JSON.stringify({
			spaces: [{ id: "work", name: "Work", icon: { kind: "solar", value: "code" } }],
			selected: "work",
			projects: { "/work": "work" },
			conversations: {},
			locations: { work: workLocation, main: mainLocation },
		}),
	);
}

beforeEach(() => localStorage.clear());
afterEach(() => localStorage.clear());

it("starts fresh on each app launch but keeps the open session across reloads within a launch", async () => {
	saveOpenSession();
	const launched = await loadPage("launch-1");
	expect(launched.lastSession).toBeNull();
	expect(launched.spaces.selected).toBe("work");
	expect(launched.spaces.projects).toEqual({ "/work": "work" });
	expect(launched.spaces.locations).toEqual({ main: mainLocation });

	saveOpenSession();
	const reloaded = await loadPage("launch-1");
	expect(reloaded.lastSession).toEqual(session);
	expect(reloaded.spaces.locations.work).toEqual(workLocation);

	const relaunched = await loadPage("launch-2");
	expect(relaunched.lastSession).toBeNull();
	expect(relaunched.spaces.locations.work).toBeUndefined();
	expect(JSON.parse(localStorage.getItem(SPACES_KEY) ?? "{}").locations).toEqual({ main: mainLocation });
});

it("keeps the saved session when the launch cannot be identified", async () => {
	saveOpenSession();
	expect((await loadPage(null)).lastSession).toEqual(session);
});

it("does not show the first-run wizard to existing users after clearing their last session", async () => {
	saveOpenSession();
	await loadPage("launch-1");
	const { isSetupWizardCompleted } = await import("@shared/setup-wizard/storage");
	expect(isSetupWizardCompleted()).toBe(true);
});

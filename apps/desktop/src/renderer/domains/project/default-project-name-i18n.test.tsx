// @vitest-environment jsdom

import { i18n, initI18n } from "@shared/i18n";
import {
	DEFAULT_CONVERSATION_PROJECT_NAME,
	defaultConversationCwdAtom,
	getProjectDisplayName,
	type Project,
	projectDisplayName,
	projectsAtom,
} from "@shared/store/atoms";
import { act, cleanup, render } from "@testing-library/react";
import { createStore, Provider } from "jotai";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SessionHeaderCrumb } from "../conversation/components/SessionHeaderCrumb";
import { buildProjectEntries } from "../command-menu/lib/sources";

// 真实的 i18n 与真实的面包屑组件；只替换路由和 window.astravia 这两个进程外边界。
vi.mock("@tanstack/react-router", () => ({ useNavigate: () => () => undefined }));

const DEFAULT_CWD = "/home/me/.astravia/conversation";
// 默认「对话」项目：useProjects 虚拟注入，名字是写死的中文占位，并带 isDefault。
const defaultProject: Project = {
	cwd: DEFAULT_CWD,
	name: DEFAULT_CONVERSATION_PROJECT_NAME,
	sessionCount: 0,
	type: "normal",
	isDefault: true,
};
const userProject: Project = { cwd: "/repo", name: "Widgets", sessionCount: 1, type: "normal" };

beforeEach(() => {
	vi.stubGlobal(
		"ResizeObserver",
		class {
			observe(): void {}
			unobserve(): void {}
			disconnect(): void {}
		},
	);
	Object.defineProperty(window, "astravia", {
		configurable: true,
		value: {
			config: { get: async () => ({ projects: [], archivedProjects: [] }), onProjectsChanged: () => () => {} },
			im: { onSessionChanged: () => () => {} },
			session: { listRunning: async () => [], listSessions: async () => [], onSessionsChanged: () => () => {} },
			worktrees: { describeSession: async () => null, onChanged: () => () => {} },
			i18n: { initialState: { preference: "en", language: "en" }, onLanguageChanged: () => () => {} },
		},
	});
	initI18n();
});

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
});

async function crumbText(): Promise<string> {
	const store = createStore();
	store.set(projectsAtom, [defaultProject, userProject]);
	store.set(defaultConversationCwdAtom, DEFAULT_CWD);
	const { container } = render(
		<Provider store={store}>
			<SessionHeaderCrumb cwd={DEFAULT_CWD} />
		</Provider>,
	);
	await act(async () => {});
	return container.textContent ?? "";
}

describe("the default conversation project follows the app language", () => {
	it("shows Chat in the session header breadcrumb when the app is in English", async () => {
		await i18n.changeLanguage("en");

		expect(await crumbText()).toBe("Chat/");
	});

	it("keeps 对话 in the breadcrumb when the app is in Chinese", async () => {
		await i18n.changeLanguage("zh");

		expect(await crumbText()).toBe("对话/");
	});

	it("hides the default project name inside a standalone session tab", async () => {
		await i18n.changeLanguage("en");
		const store = createStore();
		store.set(projectsAtom, [defaultProject, userProject]);
		store.set(defaultConversationCwdAtom, DEFAULT_CWD);
		const { container } = render(
			<Provider store={store}>
				<SessionHeaderCrumb cwd={DEFAULT_CWD} inTab />
			</Provider>,
		);
		await act(async () => {});
		expect(container.textContent).toBe("");
	});

	it("switches the breadcrumb when the language changes, without reloading the project list", async () => {
		await i18n.changeLanguage("zh");
		const store = createStore();
		store.set(projectsAtom, [defaultProject]);
		store.set(defaultConversationCwdAtom, DEFAULT_CWD);
		const view = render(
			<Provider store={store}>
				<SessionHeaderCrumb cwd={DEFAULT_CWD} />
			</Provider>,
		);
		await act(async () => {});
		expect(view.container.textContent).toBe("对话/");

		await act(async () => {
			await i18n.changeLanguage("en");
		});
		view.rerender(
			<Provider store={store}>
				<SessionHeaderCrumb cwd={DEFAULT_CWD} />
			</Provider>,
		);
		await act(async () => {});

		expect(view.container.textContent).toBe("Chat/");
	});

	it("shows the session switcher beside a project session and hides it for the default conversation project", async () => {
		await i18n.changeLanguage("en");
		const store = createStore();
		store.set(projectsAtom, [defaultProject, userProject]);
		store.set(defaultConversationCwdAtom, DEFAULT_CWD);
		const view = render(
			<Provider store={store}>
				<SessionHeaderCrumb cwd="/repo" inTab />
			</Provider>,
		);
		await act(async () => {});
		expect(view.getByRole("button", { name: "Switch session in Widgets" })).toBeTruthy();
		expect(view.container.textContent).toContain("Widgets");

		view.rerender(
			<Provider store={store}>
				<SessionHeaderCrumb cwd={DEFAULT_CWD} inTab />
			</Provider>,
		);
		await act(async () => {});
		expect(view.queryByRole("button", { name: /Switch session/ })).toBeNull();
	});

	it("does not rename user projects, even one that is called 对话", async () => {
		await i18n.changeLanguage("en");

		expect(projectDisplayName(userProject)).toBe("Widgets");
		expect(projectDisplayName({ cwd: "/x/对话", name: "对话" })).toBe("对话");
		expect(projectDisplayName({ cwd: "/x/no-name" })).toBe("no-name");
	});

	it("uses the translated name for the chat title and the command menu", async () => {
		await i18n.changeLanguage("en");

		expect(getProjectDisplayName(DEFAULT_CWD, DEFAULT_CWD)).toBe("Chat");
		expect(getProjectDisplayName("/repo", DEFAULT_CWD)).toBe("repo");
		expect(buildProjectEntries([defaultProject, userProject]).map((entry) => entry.title)).toEqual([
			"Chat",
			"Widgets",
		]);

		await i18n.changeLanguage("zh");
		expect(getProjectDisplayName(DEFAULT_CWD, DEFAULT_CWD)).toBe("对话");
		expect(buildProjectEntries([defaultProject]).map((entry) => entry.title)).toEqual(["对话"]);
	});
});

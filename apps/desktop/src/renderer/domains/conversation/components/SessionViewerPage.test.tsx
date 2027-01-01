// @vitest-environment jsdom

import { pageHeaderLeftSlotAtom, pageHeaderRightSlotAtom, pageHeaderTitleAtom } from "@shared/store/atoms";
import { activeSessionAtom } from "@shared/store/chat-atoms";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { getDefaultStore } from "jotai";
import type * as ThemeChat from "@astravia-org/theme-ui/chat";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SessionViewerPage } from "./SessionViewerPage";

const captured = vi.hoisted(() => ({
	onStartExport: vi.fn(),
	onTogglePanel: vi.fn(),
	feed: vi.fn(),
	navigate: vi.fn(),
	activityPanelProps: undefined as Record<string, unknown> | undefined,
	origin: undefined as "subagent" | undefined,
	messages: [{ id: "message-1" }] as unknown[],
}));

vi.mock("@tanstack/react-router", () => ({
	useNavigate: () => captured.navigate,
	useSearch: () => (captured.origin ? { origin: captured.origin, title: "@api" } : {}),
}));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock("@astravia-org/theme-sdk/appearance", () => ({ useThemeSurface: () => undefined }));
vi.mock("@astravia-org/theme-ui/chat", async (importOriginal) => ({
	...(await importOriginal<typeof ThemeChat>()),
	SessionViewerPageView: ({ messageList, activityPanel }: { messageList: ReactNode; activityPanel?: ReactNode }) => (
		<main>
			{messageList}
			{activityPanel}
		</main>
	),
}));
vi.mock("@domains/activity-panel/components/ActivityPanel", () => ({
	ActivityPanel: (props: Record<string, unknown>) => {
		captured.activityPanelProps = props;
		return <aside />;
	},
}));
vi.mock("../hooks/useSessionViewerPageModel", () => ({
	useSessionViewerPageModel: () => ({
		path: "C:/sessions/example.jsonl",
		error: null,
		messages: captured.messages,
		exporting: false,
		exportTitle: "Example",
		isKnowledge: false,
		isIm: true,
		imCwd: "C:/sessions",
		kbCwd: "",
		panelOpen: false,
		emptyPathLabel: "empty",
		errorPrefix: "error",
		onStartExport: captured.onStartExport,
		onTogglePanel: captured.onTogglePanel,
		onExportFinished: vi.fn(),
	}),
}));
vi.mock("./ChatExportHost", () => ({ ChatExportHost: () => null }));
vi.mock("./TranscriptConversation", () => ({
	TranscriptConversation: (props: { messages: { text?: string }[]; workspace: { cwd: string } }) => {
		captured.feed(props);
		return (
			<section data-testid="feed" data-cwd={props.workspace.cwd}>
				{props.messages.map((message) => message.text).join("")}
			</section>
		);
	},
}));

const store = getDefaultStore();

afterEach(() => {
	cleanup();
	vi.clearAllMocks();
	captured.origin = undefined;
	captured.messages = [{ id: "message-1" }];
	store.set(activeSessionAtom, null);
});

describe("SessionViewerPage header composition", () => {
	it("heads a child session with a way back on the left of its name, and keeps the parent's activity panel", async () => {
		captured.origin = "subagent";
		store.set(activeSessionAtom, { runtimeId: "runtime-1", cwd: "/project", sessionPath: "/s/main.jsonl" } as never);
		const page = render(<SessionViewerPage />);
		expect(store.get(pageHeaderTitleAtom)).toBe("@api");
		expect(screen.getByTestId("feed").dataset.cwd).toBe("/project");
		expect(captured.activityPanelProps).toMatchObject({
			pluginScenario: "conversation",
		});
		expect(captured.activityPanelProps?.enablePluginTabs).toBeUndefined();
		const left = render(<>{store.get(pageHeaderLeftSlotAtom)}</>);
		await userEvent.click(screen.getByRole("button", { name: "subagentCard.back" }));
		expect(captured.navigate).toHaveBeenCalledWith({ to: "/" });
		left.unmount();
		page.unmount();
		expect(store.get(pageHeaderLeftSlotAtom)).toBeNull();
		expect(store.get(pageHeaderTitleAtom)).toBeNull();
	});

	it("shows the board posts a worker was given without the model's envelope", () => {
		captured.origin = "subagent";
		captured.messages = [
			{
				id: "m",
				kind: "user",
				text: '<board_post seq="1" from="@coordinator" intent="question">\nStart on the API\n</board_post>',
			},
		];
		render(<SessionViewerPage />);
		expect(screen.getByTestId("feed").textContent).toBe("coordinator.name · intent.question · #1\nStart on the API");
	});

	it("makes the local board delivery envelope readable too", () => {
		captured.origin = "subagent";
		captured.messages = [
			{ id: "m", kind: "user", text: "[#4 @coordinator intent=question] Check the landing flow" },
		];
		render(<SessionViewerPage />);
		expect(screen.getByTestId("feed").textContent).toBe("coordinator.name · intent.question · #4\nCheck the landing flow");
	});

	it("strips the legacy swarm worker task envelope so only the brief is shown", () => {
		captured.origin = "subagent";
		captured.messages = [
			{
				id: "m",
				kind: "user",
				text: [
					"<subagent_task>",
					"id: worker-session-1",
					"path: /root/review",
					"type: swarm-worker",
					"task_name: review",
					"</subagent_task>",
					"",
					"Review the lifecycle changes.",
				].join("\n"),
			},
		];
		render(<SessionViewerPage />);
		expect(screen.getByTestId("feed").textContent).toBe("Review the lifecycle changes.");
	});

	it("mounts viewer actions in the page header and wires their commands", async () => {
		render(<SessionViewerPage />);
		expect(captured.feed).toHaveBeenCalledWith(
			expect.objectContaining({
				workspace: expect.objectContaining({ id: "C:/sessions", cwd: "C:/sessions" }),
				feedKey: "C:/sessions/example.jsonl",
			}),
		);
		expect(store.get(pageHeaderLeftSlotAtom)).toBeNull();
		render(<>{store.get(pageHeaderRightSlotAtom)}</>);
		expect(screen.getByText("sessionViewer.badge.liveUpdate")).toBeTruthy();
		await userEvent.click(screen.getByTitle("sessionViewer.exportButton.title"));
		await userEvent.click(screen.getByTitle("sessionViewer.panelToggleButton.titleOpen"));

		expect(captured.onStartExport).toHaveBeenCalledOnce();
		expect(captured.onTogglePanel).toHaveBeenCalledOnce();
	});
});

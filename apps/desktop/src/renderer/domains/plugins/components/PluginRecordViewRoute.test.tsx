// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { getDefaultStore } from "jotai";
import { afterEach, describe, expect, it, vi } from "vitest";

const searchState = vi.hoisted(() => ({ current: { title: "任务记录" } as Record<string, unknown> }));
const navigate = vi.hoisted(() => vi.fn());
const routeParams = vi.hoisted(() => ({ current: {} as Record<string, string> }));
const recordViewCalls = vi.hoisted(() => [] as Array<Record<string, unknown>>);
const transcriptCalls = vi.hoisted(() => [] as Array<Record<string, unknown>>);

vi.mock("@tanstack/react-router", () => ({
	useNavigate: () => navigate,
	useParams: () => routeParams.current,
	useSearch: () => searchState.current,
}));
vi.mock("react-i18next", () => ({
	useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@domains/activity-panel/components/ActivityPanel", () => ({
	ActivityPanel: () => <div data-testid="activity-panel" />,
}));
vi.mock("@domains/activity-panel/hooks/useActivityPluginScenario", () => ({
	useActivityPluginScenario: () => "conversation",
}));
vi.mock("@domains/conversation/components/TranscriptConversation", () => ({
	TranscriptConversation: (props: {
		messages: Array<{ id: string; role: string; text?: string }>;
		feedKey: string;
		isStreaming: boolean;
	}) => {
		transcriptCalls.push(props as unknown as Record<string, unknown>);
		return (
			<div data-testid="host-transcript" data-feed-key={props.feedKey}>
				{props.messages.map((message) => (
					<p key={message.id} data-role={message.role}>
						{message.text}
					</p>
				))}
			</div>
		);
	},
}));
vi.mock("@shared/workspace/active-session-runtime", () => ({
	useActiveSessionRuntimeIds: () => [],
}));
vi.mock("../runtime/plugin-i18n", () => ({
	PluginI18nBoundary: ({ children }: { children: React.ReactNode }) => <>{children}</>,
	usePluginTextResolver: () => (_pluginId: string, raw: string | undefined) =>
		raw === "%plugin.name%" ? "千里眼" : (raw ?? ""),
}));

import { pageHeaderLeftSlotAtom, pageHeaderTitleAtom, pluginRecordViewsAtom } from "@shared/store/atoms";
import { PluginRecordViewRoute } from "./PluginRecordViewRoute";

afterEach(() => {
	cleanup();
	navigate.mockReset();
	recordViewCalls.length = 0;
	transcriptCalls.length = 0;
	searchState.current = { title: "任务记录" };
	getDefaultStore().set(pluginRecordViewsAtom, []);
	getDefaultStore().set(pageHeaderLeftSlotAtom, null);
	getDefaultStore().set(pageHeaderTitleAtom, null);
});

describe("PluginRecordViewRoute", () => {
	it("renders the registered plugin record component inside the conversation-area shell", () => {
		routeParams.current = { pluginId: "farsight", recordType: "execution", recordId: "exec-1" };
		getDefaultStore().set(pluginRecordViewsAtom, [
			{
				pluginId: "farsight",
				pluginName: "千里眼",
				recordType: "execution",
				component: (props) => {
					recordViewCalls.push(props as unknown as Record<string, unknown>);
					const renderMessageList = props.renderMessageList;
					if (typeof renderMessageList !== "function") return <div data-testid="record-content">记录正文</div>;
					return (
						<div data-testid="record-content">
							{renderMessageList([
								{ id: "u1", role: "user", text: "打开设置" },
								{ id: "a1", role: "assistant", text: "已完成", streaming: true },
							])}
						</div>
					);
				},
			},
		]);
		render(<PluginRecordViewRoute />);
		expect(getDefaultStore().get(pageHeaderTitleAtom)).toBe("任务记录");
		const left = getDefaultStore().get(pageHeaderLeftSlotAtom);
		const header = render(<>{left}</>);
		expect(screen.getByTestId("record-content")).toBeTruthy();
		expect(screen.getByTestId("host-transcript").textContent).toContain("打开设置");
		expect(screen.getByTestId("host-transcript").textContent).toContain("已完成");
		expect(transcriptCalls[0]).toMatchObject({
			feedKey: "plugin-record:farsight:execution:exec-1",
			isStreaming: true,
		});
		expect(screen.getByTestId("activity-panel")).toBeTruthy();
		expect(recordViewCalls[0]).toMatchObject({
			pluginId: "farsight",
			recordType: "execution",
			recordId: "exec-1",
		});
		expect(typeof recordViewCalls[0]?.renderMessageList).toBe("function");
		fireEvent.click(header.getByRole("button", { name: "pluginTurn.backToConversation" }));
		expect(navigate).toHaveBeenCalledWith({ to: "/" });
	});

	it("resolves a %plugin.name% manifest placeholder in the record header", () => {
		routeParams.current = { pluginId: "farsight", recordType: "execution", recordId: "exec-1" };
		searchState.current = {};
		getDefaultStore().set(pluginRecordViewsAtom, [
			{
				pluginId: "farsight",
				pluginName: "%plugin.name%",
				recordType: "execution",
				component: () => <div data-testid="record-content" />,
			},
		]);
		render(<PluginRecordViewRoute />);
		expect(getDefaultStore().get(pageHeaderTitleAtom)).toBe("千里眼");
		expect(screen.queryByText("%plugin.name%")).toBeNull();
	});

	it("keeps malformed percent-encoded ids usable instead of throwing", () => {
		routeParams.current = { pluginId: "farsight", recordType: "execution", recordId: "exec-100%" };
		getDefaultStore().set(pluginRecordViewsAtom, [
			{
				pluginId: "farsight",
				pluginName: "Farsight",
				recordType: "execution",
				component: (props) => {
					recordViewCalls.push(props as unknown as Record<string, unknown>);
					return <div data-testid="record-content" />;
				},
			},
		]);
		render(<PluginRecordViewRoute />);
		expect(screen.getByTestId("record-content")).toBeTruthy();
		expect(recordViewCalls[0]).toMatchObject({ recordId: "exec-100%" });
	});

	it("shows the missing state for an unregistered record type", () => {
		routeParams.current = { pluginId: "farsight", recordType: "unknown", recordId: "exec-1" };
		render(<PluginRecordViewRoute />);
		expect(screen.getByText("pluginTurn.recordMissing")).toBeTruthy();
	});
});

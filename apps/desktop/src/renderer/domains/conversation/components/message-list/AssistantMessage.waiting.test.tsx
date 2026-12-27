// @vitest-environment jsdom

import { render, screen } from "@testing-library/react";
import { createConversationAgentMessage } from "@shared/conversation";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

vi.mock("react-i18next", () => ({
	useTranslation: () => ({
		t: (key: string, values?: Record<string, unknown>) => {
			if (key === "messageList.streamingPhrases") return [];
			if (key.startsWith("messageList.duration.")) return `${values?.seconds ?? 0}s`;
			if (key === "messageList.assistantFoldTip.waiting") return `waited ${values?.duration}`;
			return key;
		},
	}),
}));

vi.mock("@astravia-org/theme-sdk/appearance", () => ({ useThemeSurface: () => null }));
vi.mock("../../hooks/useAssistantMessageModel", () => ({
	useAssistantMessageModel: () => ({
		conclusionText: "",
		exportProcessSegments: [],
		foldData: null,
		isCurrentlyStreaming: true,
		isPredicting: false,
		segments: [],
		durationAvailable: false,
		streamingTailIndex: -1,
		workFoldCount: 0,
	}),
}));
vi.mock("../MessageCardsHost", () => ({ MessageCardsHost: () => null }));
vi.mock("./MessageActions", () => ({
	CopyButton: () => null,
	RelativeTimeLabel: () => null,
	formatTime: () => "",
}));
vi.mock("./MessageTokenUsage", () => ({ MessageTokenUsage: () => null }));
vi.mock("./MessageBlockSegments", () => ({ SegmentRenderer: ({ children }: { children?: ReactNode }) => children }));
vi.mock("./WorkSegmentRenderer", () => ({ WorkSegmentRenderer: () => null }));

import { AssistantMessage } from "./AssistantMessage";

describe("AssistantMessage first-response waiting state", () => {
	it("shows only the running status before the first output: no timer, no divider, no separate waiting label", () => {
		const { container } = render(
			<AssistantMessage
				isStreaming
				isTailMessage
				message={createConversationAgentMessage({
					id: "assistant-waiting",
					phase: "streaming",
					text: "",
					blocks: [],
					startedAt: 1_000,
				})}
			/>,
		);

		expect(container.querySelectorAll(".processing-shimmer")).toHaveLength(1);
		expect(container.querySelector("button")).toBeNull();
		expect(screen.queryByText(/assistantFoldTip|assistantMessage\./)).toBeNull();
	});

	it("uses the caller-provided phase label while the first activity is pending", () => {
		render(
			<AssistantMessage
				isStreaming
				isTailMessage
				pendingLabel="团队正在加载"
				message={createConversationAgentMessage({
					id: "assistant-team-loading",
					phase: "pending",
					text: "",
					blocks: [],
				})}
			/>,
		);

		expect(screen.getByText("团队正在加载")).toBeTruthy();
	});
});

// @vitest-environment jsdom

import {
	activeSessionAtom,
	pendingPlanReviewsAtom,
	pendingQuestionsAtom,
	pendingSessionOpenAtom,
	sandboxPermissionDrawersAtom,
} from "@shared/store/atoms";
import { renderHook } from "@testing-library/react";
import { createStore, Provider } from "jotai";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { selectVisibleInputBarTodos, useInputBarInteractionSource, useInputBarSessionSource } from "./useInputBarSources";

describe("useInputBarSessionSource", () => {
	it("keeps the composer editable while an existing session is still hydrating", () => {
		const store = createStore();
		store.set(activeSessionAtom, null);
		store.set(pendingSessionOpenAtom, {
			cwd: "/repo/target",
			sessionPath: "/sessions/target.jsonl",
			interactionId: "open-target",
		});
		const wrapper = ({ children }: { children: ReactNode }) => <Provider store={store}>{children}</Provider>;

		const { result } = renderHook(() => useInputBarSessionSource(undefined), { wrapper });

		// Before the Runtime handle arrives the input box must already accept focus and typing;
		// sending is staged and waits for the same transition in useSessionMessageSender.
		expect(result.current.hasSession).toBe(true);
		expect(result.current.effectiveCwd).toBe("/repo/target");
		expect(result.current.activeSession).toBeNull();
	});

	it("does not invent a session when neither active nor pending nor cwdOverride exists", () => {
		const store = createStore();
		const wrapper = ({ children }: { children: ReactNode }) => <Provider store={store}>{children}</Provider>;

		const { result } = renderHook(() => useInputBarSessionSource(undefined), { wrapper });

		expect(result.current.hasSession).toBe(false);
		expect(result.current.effectiveCwd).toBe("");
	});
});

describe("selectVisibleInputBarTodos", () => {
	const items = [
		{ id: 1, content: "Ship", status: "in_progress" as const },
		{ id: 2, content: "Done", status: "done" as const },
	];

	it("shows the live checklist while a turn is running", () => {
		expect(selectVisibleInputBarTodos(items, true)).toEqual(items);
	});

	it("hides finished or stale checklists once the turn is idle", () => {
		expect(selectVisibleInputBarTodos(items, false)).toEqual([]);
		expect(selectVisibleInputBarTodos([], true)).toEqual([]);
	});
});

describe("useInputBarInteractionSource", () => {
	it("only exposes a sandbox request to the owning runtime scope", () => {
		const store = createStore();
		store.set(sandboxPermissionDrawersAtom, {
			"team-member-runtime": {
				requestId: "sandbox-request",
				runtimeId: "team-member-runtime",
				title: "Sandbox access",
				message: "Allow path access",
				onConfirm: vi.fn(),
				onCancel: vi.fn(),
			},
		});
		store.set(pendingQuestionsAtom, {
			"team-member-runtime": {
				requestId: "question-request",
				sessionId: "team-member-runtime",
				questions: [],
			},
		});
		const wrapper = ({ children }: { children: ReactNode }) => <Provider store={store}>{children}</Provider>;

		const ordinaryChat = renderHook(() => useInputBarInteractionSource("ordinary-chat-runtime"), { wrapper });
		const owningTeam = renderHook(
			() => useInputBarInteractionSource(["team-leader-runtime", "team-member-runtime"]),
			{ wrapper },
		);
		const newSessionPage = renderHook(() => useInputBarInteractionSource(undefined), { wrapper });

		expect(ordinaryChat.result.current.sandboxPermission).toBeNull();
		expect(newSessionPage.result.current.sandboxPermission).toBeNull();
		expect(owningTeam.result.current.sandboxPermission).toMatchObject({
			requestId: "sandbox-request",
			runtimeId: "team-member-runtime",
		});
		expect(ordinaryChat.result.current.pendingQuestion).toBeUndefined();
		expect(owningTeam.result.current.pendingQuestion).toMatchObject({ requestId: "question-request" });
	});

	it("hands a pending plan review only to the input bar of the session that submitted it", () => {
		const store = createStore();
		store.set(pendingPlanReviewsAtom, {
			"planning-runtime": { requestId: "review-request", sessionId: "planning-runtime", plan: "1. Ship" },
		});
		const wrapper = ({ children }: { children: ReactNode }) => <Provider store={store}>{children}</Provider>;

		const otherChat = renderHook(() => useInputBarInteractionSource("other-runtime"), { wrapper });
		const planningChat = renderHook(() => useInputBarInteractionSource("planning-runtime"), { wrapper });
		const newSessionPage = renderHook(() => useInputBarInteractionSource(undefined), { wrapper });

		expect(otherChat.result.current.pendingPlanReview).toBeUndefined();
		expect(newSessionPage.result.current.pendingPlanReview).toBeUndefined();
		expect(planningChat.result.current.pendingPlanReview).toMatchObject({ requestId: "review-request" });
	});
});

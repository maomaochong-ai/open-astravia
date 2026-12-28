// @vitest-environment jsdom

import { renderHook } from "@testing-library/react";
import { getDefaultStore } from "jotai";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
	const document = {
		schemaVersion: 1 as const,
		id: "swarm-1",
		name: "Swarm",
		cwd: "/work",
		workspaceMode: "shared" as const,
		status: "running" as const,
		coordinator: { id: "coordinator:swarm-1", sessionId: "runtime-1" },
		workers: [
			{ id: "worker-1", handle: "api", title: "接口调研", sessionId: "", state: "running" as const, kind: "readonly" as const },
		],
		tasks: [],
		board: [],
		createdAt: 0,
		updatedAt: 0,
	};
	return {
		document,
		messageWorker: vi.fn(async () => document),
		replaceInputSegments: vi.fn(),
		focusInputEditor: vi.fn(),
		showToast: vi.fn(),
	};
});

vi.mock("react-i18next", () => ({
	useTranslation: () => ({ t: (key: string, options?: Record<string, unknown>) => `${key}:${JSON.stringify(options ?? {})}` }),
}));
vi.mock("./useLiveSwarmSessions", () => ({
	useLiveSwarmSessions: () => ({ sessions: [mocks.document], refresh: async () => undefined }),
}));
vi.mock("@domains/conversation/components/input-bar/editor/inputEditorHandle", () => ({
	focusInputEditor: mocks.focusInputEditor,
	insertMemberToken: vi.fn(),
	replaceInputSegments: mocks.replaceInputSegments,
}));
vi.mock("@shared/store/toast-atoms", () => ({ showToast: mocks.showToast }));

const { inputSegmentsAtom } = await import("@shared/store/chat-atoms");
const { useSwarmComposer } = await import("./useSwarmComposer");

const store = getDefaultStore();

beforeEach(() => {
	mocks.messageWorker.mockClear();
	mocks.replaceInputSegments.mockClear();
	mocks.focusInputEditor.mockClear();
	mocks.showToast.mockClear();
	store.set(inputSegmentsAtom, []);
	Object.defineProperty(window, "astravia", {
		configurable: true,
		value: { agentSwarm: { messageWorker: mocks.messageWorker } },
	});
});

afterEach(() => {
	store.set(inputSegmentsAtom, []);
});

describe("useSwarmComposer", () => {
	it("offers the running swarm's workers to the @ panel", () => {
		const { result } = renderHook(() => useSwarmComposer("runtime-1"));
		expect(result.current.atItems.map((item) => item.id)).toEqual(["swarm:api"]);
	});

	it("sends a draft that names a worker straight to that worker and clears the draft", async () => {
		store.set(inputSegmentsAtom, [
			{ kind: "member", memberId: "swarm:api", handle: "api", label: "api" },
			{ kind: "text", text: " check the logs " },
		]);
		const { result } = renderHook(() => useSwarmComposer("runtime-1"));
		await expect(result.current.sendDirective()).resolves.toBe(true);
		expect(mocks.messageWorker).toHaveBeenCalledWith("swarm-1", "api", "check the logs");
		expect(mocks.replaceInputSegments).toHaveBeenCalledWith([]);
		expect(mocks.showToast).not.toHaveBeenCalled();
	});

	it("lets ordinary drafts go to the coordinator", async () => {
		store.set(inputSegmentsAtom, [{ kind: "text", text: "hello coordinator" }]);
		const { result } = renderHook(() => useSwarmComposer("runtime-1"));
		await expect(result.current.sendDirective()).resolves.toBe(false);
		expect(mocks.messageWorker).not.toHaveBeenCalled();
	});

	it("keeps a directive with no text in the draft and explains why", async () => {
		store.set(inputSegmentsAtom, [{ kind: "member", memberId: "swarm:api", handle: "api", label: "api" }]);
		const { result } = renderHook(() => useSwarmComposer("runtime-1"));
		await expect(result.current.sendDirective()).resolves.toBe(true);
		expect(mocks.messageWorker).not.toHaveBeenCalled();
		expect(mocks.replaceInputSegments).not.toHaveBeenCalled();
		expect(mocks.showToast).toHaveBeenCalledWith(expect.objectContaining({ variant: "info" }));
	});

	it("explains a known refusal when the worker refuses the message", async () => {
		store.set(inputSegmentsAtom, [
			{ kind: "member", memberId: "swarm:api", handle: "api", label: "api" },
			{ kind: "text", text: " check the logs" },
		]);
		mocks.messageWorker.mockRejectedValueOnce(new Error("Swarm is paused; it cannot accept new messages."));
		const { result } = renderHook(() => useSwarmComposer("runtime-1"));
		await expect(result.current.sendDirective()).resolves.toBe(true);

		expect(mocks.replaceInputSegments).not.toHaveBeenCalled();
		expect(mocks.showToast).toHaveBeenCalledWith({
			variant: "error",
			title: 'errors.directMessageFailed:{"worker":"api"}',
			message: "errors.notRunning:{}",
		});
	});

	it("distinguishes an unknown worker from a retired one", async () => {
		store.set(inputSegmentsAtom, [
			{ kind: "member", memberId: "swarm:api", handle: "api", label: "api" },
			{ kind: "text", text: " check the logs" },
		]);
		mocks.messageWorker.mockRejectedValueOnce(new Error("Unknown swarm worker: api"));
		const first = renderHook(() => useSwarmComposer("runtime-1"));
		await expect(first.result.current.sendDirective()).resolves.toBe(true);
		expect(mocks.showToast).toHaveBeenLastCalledWith(
			expect.objectContaining({ message: "errors.unknownWorker:{}" }),
		);

		mocks.messageWorker.mockRejectedValueOnce(new Error("Swarm worker api has retired."));
		const second = renderHook(() => useSwarmComposer("runtime-1"));
		await expect(second.result.current.sendDirective()).resolves.toBe(true);
		expect(mocks.showToast).toHaveBeenLastCalledWith(
			expect.objectContaining({ message: "errors.retiredWorker:{}" }),
		);
	});
});

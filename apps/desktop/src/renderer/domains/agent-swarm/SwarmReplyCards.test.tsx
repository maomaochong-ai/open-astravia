// @vitest-environment jsdom

import type { SwarmSessionDocument } from "@astravia/agent-swarm";
import { swarmWorkerColor } from "@astravia-org/theme-ui/swarm";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const captured = vi.hoisted(() => ({
	navigate: vi.fn(),
	session: null as SwarmSessionDocument | null,
}));

vi.mock("@tanstack/react-router", () => ({ useNavigate: () => captured.navigate }));
vi.mock("react-i18next", () => ({
	useTranslation: () => ({
		t: (key: string, options?: { name?: string }) => (options?.name ? `${key} ${options.name}` : key),
	}),
}));
vi.mock("@shared/components/RendererMarkdownContent", () => ({
	RendererMarkdownContent: ({ text }: { text: string }) => <span data-markdown>{text}</span>,
}));
vi.mock("@domains/conversation/services/open-subagent-record", () => ({
	prepareSubagentRecord: async () => undefined,
}));
vi.mock("@domains/conversation/services/viewer-preview-cache", () => ({
	prefetchViewerPreview: async () => undefined,
}));
vi.mock("./useLiveSwarmSessions", () => ({
	loadSwarmByCoordinator: async () => [],
	useLiveSwarmSessions: () => ({
		sessions: captured.session ? [captured.session] : [],
		refresh: async () => undefined,
	}),
}));

const { SwarmReplyCards } = await import("./SwarmReplyCards");

function swarm(): SwarmSessionDocument {
	return {
		schemaVersion: 1,
		id: "swarm-1",
		name: "Swarm",
		cwd: "/project",
		workspaceMode: "copy",
		status: "running",
		coordinator: { id: "coordinator:swarm-1", sessionId: "runtime-1" },
		workers: [
			{
				id: "worker-1",
				handle: "api",
				sessionId: "w1",
				sessionPath: "/sessions/worker-1.jsonl",
				state: "running",
			},
			{ id: "worker-2", handle: "ui", sessionId: "w2", state: "running" },
		],
		tasks: [],
		board: [
			{
				id: "post-1",
				seq: 1,
				authorWorkerId: "coordinator:swarm-1",
				text: "Check the logs",
				intent: "question",
				to: ["api"],
				source: "user-directive",
				deliveries: [{ recipientId: "worker-1", recipient: "api", intent: "question", status: "pending" }],
				timestamp: 1,
			},
			{
				id: "post-2",
				seq: 2,
				authorWorkerId: "worker-1",
				text: "Logs are clean",
				intent: "question",
				to: ["coordinator"],
				source: "auto-return",
				timestamp: 2,
			},
			{
				id: "post-3",
				seq: 3,
				authorWorkerId: "coordinator:swarm-1",
				text: "Polish the header",
				intent: "question",
				to: ["ui"],
				source: "user-directive",
				deliveries: [{ recipientId: "worker-2", recipient: "ui", intent: "question", status: "pending" }],
				timestamp: 3,
			},
		],
		createdAt: 1,
		updatedAt: 4,
	};
}

afterEach(() => {
	cleanup();
	captured.navigate.mockClear();
	captured.session = null;
});

describe("SwarmReplyCards", () => {
	it("shows a replied exchange with its record action and a pending one", async () => {
		captured.session = swarm();
		render(<SwarmReplyCards runtimeId="runtime-1" />);
		expect(screen.getByText("reply.title @api")).toBeTruthy();
		expect(screen.getByText("Logs are clean")).toBeTruthy();
		expect(screen.getByText("reply.pendingTitle @ui")).toBeTruthy();
		expect(screen.getByText("reply.pending")).toBeTruthy();
		const apiAvatar = document.querySelector<HTMLElement>('[data-swarm-reply="api"] [role="img"]')!;
		const uiAvatar = document.querySelector<HTMLElement>('[data-swarm-reply="ui"] [role="img"]')!;
		expect(apiAvatar.getAttribute("aria-label")).toBe("@api");
		expect(uiAvatar.getAttribute("aria-label")).toBe("@ui");
		expect(apiAvatar.style.getPropertyValue("--pixel-bee-color")).toBe(swarmWorkerColor(0));
		expect(uiAvatar.style.getPropertyValue("--pixel-bee-color")).toBe(swarmWorkerColor(1));
		expect(apiAvatar.style.getPropertyValue("--pixel-bee-color")).not.toBe(
			uiAvatar.style.getPropertyValue("--pixel-bee-color"),
		);
		fireEvent.click(screen.getByText("reply.openRecord"));
		await waitFor(() =>
			expect(captured.navigate).toHaveBeenCalledWith({
				to: "/viewer/$path",
				params: { path: encodeURIComponent("/sessions/worker-1.jsonl") },
				search: { origin: "subagent", title: "api" },
			}),
		);
	});

	it("stays hidden once the swarm has ended or there are no direct messages", () => {
		captured.session = { ...swarm(), status: "completed" };
		const ended = render(<SwarmReplyCards runtimeId="runtime-1" />);
		expect(ended.container.querySelector("[data-swarm-replies]")).toBeNull();
		ended.unmount();
		captured.session = { ...swarm(), board: [] };
		const empty = render(<SwarmReplyCards runtimeId="runtime-1" />);
		expect(empty.container.querySelector("[data-swarm-replies]")).toBeNull();
	});
});

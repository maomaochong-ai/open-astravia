// @vitest-environment jsdom

import type { ConversationUserMessageViewModel } from "@shared/conversation";
import { getDefaultStore } from "jotai";
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type MutableRefObject } from "react";
import { type TeamCommandState, teamCommandStateAtom, teamPendingEditAtom } from "@shared/store/atoms";
import { createTeamUserMessageCommands, type TeamMessageCommandHost } from "./team-user-message-commands";

const store = getDefaultStore();

function message(overrides: Partial<ConversationUserMessageViewModel> = {}): ConversationUserMessageViewModel {
	return {
		id: "message-1",
		kind: "user",
		role: "user",
		text: "把超时阈值降到 8 秒",
		timestamp: 1,
		attachments: [{ kind: "file", path: "/repo/README.md" }],
		entryId: "entry-1",
		...overrides,
	} as ConversationUserMessageViewModel;
}

function host(): {
	hostRef: MutableRefObject<TeamMessageCommandHost | null>;
	beginEdit: ReturnType<typeof vi.fn>;
	deleteMessage: ReturnType<typeof vi.fn>;
	forkAtMessage: ReturnType<typeof vi.fn>;
} {
	const beginEdit = vi.fn();
	const deleteMessage = vi.fn(async () => undefined);
	const forkAtMessage = vi.fn(async () => undefined);
	return {
		hostRef: { current: { beginEdit, deleteMessage, forkAtMessage } } as MutableRefObject<TeamMessageCommandHost | null>,
		beginEdit,
		deleteMessage,
		forkAtMessage,
	};
}

function setState(state: Partial<TeamCommandState>): void {
	store.set(teamCommandStateAtom, {
		sessionId: "session-1",
		isStreaming: false,
		editorEnabled: true,
		...state,
	});
}

afterEach(() => {
	cleanup();
	store.set(teamPendingEditAtom, null);
	store.set(teamCommandStateAtom, { sessionId: null, isStreaming: false, editorEnabled: false });
});

describe("team user message commands", () => {
	it("edits the last message in replace mode and earlier ones as a branch", () => {
		setState({});
		const commands = createTeamUserMessageCommands(host().hostRef);
		const seen: Record<string, { available: boolean; mode?: string }> = {};
		function Probe({ isLast }: { isLast: boolean }) {
			const edit = commands.useEdit(message(), isLast);
			seen[isLast ? "last" : "earlier"] = { available: edit.available, ...(edit.mode ? { mode: edit.mode } : {}) };
			return null;
		}
		render(
			<>
				<Probe isLast={true} />
				<Probe isLast={false} />
			</>,
		);
		expect(seen.last).toEqual({ available: true, mode: "replace" });
		expect(seen.earlier).toEqual({ available: true, mode: "branch" });
	});

	it("keeps edit/delete/fork available while streaming but hides them in a read-only view", () => {
		setState({ isStreaming: true });
		const commands = createTeamUserMessageCommands(host().hostRef);
		let editAvailable: boolean | undefined;
		let deleteAvailable: boolean | undefined;
		let forkAvailable: boolean | undefined;
		function Probe() {
			const target = message();
			editAvailable = commands.useEdit(target, true).available;
			deleteAvailable = commands.useDelete(target).available;
			forkAvailable = commands.useHistory(target).forkAvailable;
			return null;
		}
		render(<Probe />);
		expect(editAvailable).toBe(true);
		expect(deleteAvailable).toBe(true);
		expect(forkAvailable).toBe(true);

		setState({ isStreaming: false, editorEnabled: false });
		const second = createTeamUserMessageCommands(host().hostRef);
		let readOnlyEdit: boolean | undefined;
		let readOnlyDelete: boolean | undefined;
		function ReadOnlyProbe() {
			const target = message();
			readOnlyEdit = second.useEdit(target, true).available;
			readOnlyDelete = second.useDelete(target).available;
			return null;
		}
		render(<ReadOnlyProbe />);
		expect(readOnlyEdit).toBe(false);
		expect(readOnlyDelete).toBe(false);
	});

	it("forwards edit, delete and fork to the host with the message identity", () => {
		setState({});
		const { hostRef, beginEdit, deleteMessage, forkAtMessage } = host();
		const commands = createTeamUserMessageCommands(hostRef);
		const target = message();
		function Probe() {
			const edit = commands.useEdit(target, false);
			const remove = commands.useDelete(target);
			const history = commands.useHistory(target);
			edit.onEdit();
			remove.onDelete();
			history.onFork();
			return null;
		}
		render(<Probe />);
		expect(beginEdit).toHaveBeenCalledWith({
			entryId: "entry-1",
			mode: "branch",
			text: "把超时阈值降到 8 秒",
			attachments: [{ kind: "file", path: "/repo/README.md" }],
		});
		expect(deleteMessage).toHaveBeenCalledWith("entry-1");
		expect(forkAtMessage).toHaveBeenCalledWith("entry-1");
	});

	it("marks the edited message as pending from the shared atom", () => {
		setState({});
		const commands = createTeamUserMessageCommands(host().hostRef);
		let pending: boolean | undefined;
		function Probe() {
			pending = commands.useEdit(message(), true).pending;
			return null;
		}
		const view = render(<Probe />);
		expect(pending).toBe(false);
		store.set(teamPendingEditAtom, { sessionId: "session-1", entryId: "entry-1", mode: "replace" });
		view.rerender(<Probe />);
		expect(pending).toBe(true);
	});
});

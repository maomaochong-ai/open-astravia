// @vitest-environment jsdom

import { pendingQuestionsAtom } from "@shared/store/atoms";
import { act, render, waitFor } from "@testing-library/react";
import { createStore, Provider } from "jotai";
import { $createParagraphNode, $getRoot, createEditor } from "lexical";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setInputEditor } from "../../components/input-bar/editor/inputEditorHandle";
import { FileTokenNode, ImageTokenNode } from "../../components/input-bar/editor/nodes";
import { $readSegments } from "../../components/input-bar/editor/tokens/segments";
import type { InputBarModel } from "../../components/input-bar/types";
import type { TeamChatActions, TeamChatViewModel } from "./teamChatModel";
import { TeamComposerConnector } from "./TeamComposerConnector";

const captured = vi.hoisted(() => ({
	model: undefined as InputBarModel | undefined,
	insertMemberToken: vi.fn(),
	removeMemberToken: vi.fn(),
}));

Object.defineProperty(window, "astravia", {
	configurable: true,
	value: {
		config: { get: vi.fn(async () => ({})) },
	},
});

vi.mock("../../components/InputBar", () => ({
	InputBar: ({ model }: { model: InputBarModel }) => {
		captured.model = model;
		return <div data-testid="input-bar" />;
	},
}));

vi.mock("../../components/input-bar/editor/inputEditorHandle", async () => ({
	...(await vi.importActual<typeof import("../../components/input-bar/editor/inputEditorHandle")>(
		"../../components/input-bar/editor/inputEditorHandle",
	)),
	insertMemberToken: captured.insertMemberToken,
	removeMemberToken: captured.removeMemberToken,
}));

vi.mock("react-i18next", () => ({
	useTranslation: () => ({ t: (key: string) => key }),
}));

beforeEach(() => {
	Object.defineProperty(window, "astravia", {
		configurable: true,
		value: { config: { get: vi.fn(async () => ({})) } },
	});
});

afterEach(() => setInputEditor(null));

function actions(): TeamChatActions {
	return {
		setDraft: vi.fn(),
		selectFiles: vi.fn(async () => undefined),
		selectImages: vi.fn(async () => undefined),
		removeAttachment: vi.fn(),
		addAttachments: vi.fn(),
		send: vi.fn(async () => undefined),
			sendQueuedNow: vi.fn(async () => undefined),
			recallQueuedSend: vi.fn(),
			removeQueuedSend: vi.fn(),
		abort: vi.fn(async () => undefined),
		createSession: vi.fn(async () => undefined),
		openSession: vi.fn(async () => undefined),
		selectModel: vi.fn(async () => undefined),
		selectReasoning: vi.fn(async () => undefined),
		setExecutionMode: vi.fn(async () => undefined),
		beginEdit: vi.fn(),
		cancelEdit: vi.fn(),
		deleteTeamMessage: vi.fn(async () => undefined),
		forkTeamMessage: vi.fn(async () => undefined),
	};
}

function createTestEditor(namespace: string) {
	const editor = createEditor({
		namespace,
		nodes: [FileTokenNode, ImageTokenNode],
		onError: (error) => {
			throw error;
		},
	});
	editor.update(
		() => {
			const paragraph = $createParagraphNode();
			$getRoot().append(paragraph);
			paragraph.selectEnd();
		},
		{ discrete: true },
	);
	return editor;
}

function model(overrides: Partial<TeamChatViewModel> = {}): TeamChatViewModel {
	return {
		teamId: "team-1",
		feedKey: "session-1",
		title: "Team",
		status: "ready",
		draft: "Ship it",
		history: ["Previous"],
		attachments: [{ path: "C:/workspace/brief.md", name: "brief.md", kind: "file" }],
		members: [
			{ id: "member-1", kind: "agent", name: "Research", handle: "research", blueprintId: "researcher", selected: false, status: "working" },
			{ id: "member-2", kind: "agent", name: "Build", handle: "build", blueprintId: "builder", selected: false, status: "idle" },
			{ id: "member-3", kind: "agent", name: "", handle: "custom", blueprintId: "custom", selected: false, status: "idle" },
		],
		leaderMemberId: "member-1",
		feedItems: [],
		editorEnabled: true,
		canSend: true,
		workspace: { id: "team:1", cwd: "C:/workspace", runtimeIds: [] },
		projectCwd: "C:/workspace",
		pluginScenario: "conversation",
		activeSessionId: "session-1",
		sessions: [{ id: "session-1", label: "Conversation 1" }],
		sessionActionsDisabled: false,
		modelKey: "openai/gpt-5",
		reasoning: "high",
		labels: {
			leaderRoute: "Leader",
			memberRoleFallback: "Member",
			placeholder: "Ask the team",
			attachFile: "Add file",
			attachImage: "Add image",
		},
		runtimeSessionIds: ["runtime-1"],
		executionMode: "full-access",
		contextUsage: { percent: 20, contextTokens: 20, contextWindow: 100 },
		isCompacting: false,
		...overrides,
	};
}

describe("TeamComposerConnector", () => {
	it("composes Team state and commands with the existing InputBar contract", () => {
		const viewActions = actions();
		render(
			<TeamComposerConnector
				model={model()}
				actions={viewActions}
				workSurface={null}
				contentWidth="message"
			/>,
		);
		const inputModel = captured.model;
		expect(inputModel).toBeDefined();
		if (!inputModel) throw new Error("InputBar model was not captured");

		expect(inputModel.editor).toMatchObject({ value: "Ship it", history: ["Previous"] });
		expect(inputModel.contentWidth).toBe("message");
		expect(inputModel.editor.persistenceId).toBe("session-1");
		expect(inputModel.commands).toBeDefined();
		expect(inputModel.commands?.onOpen).toBeTypeOf("function");
		expect(inputModel.commands?.atItems).toEqual([
			expect.objectContaining({ kind: "team-member", name: "Research", insertText: "@research " }),
			expect.objectContaining({ kind: "team-member", name: "Build", insertText: "@build " }),
		expect.objectContaining({ kind: "team-member", name: "@custom", insertText: "@custom " }),
		]);
		inputModel.commands?.onAtSelect(inputModel.commands.atItems?.[0] ?? {
			kind: "team-member",
			id: "fallback",
			name: "Fallback",
			insertText: "@fallback ",
		});
		expect(captured.insertMemberToken).toHaveBeenCalledWith(
			"member-1",
			"research",
			"Research",
			expect.any(String),
			expect.stringContaining("Leader"),
			expect.objectContaining({ replaceTrigger: true }),
		);
		expect(inputModel.speechInput).toBeDefined();
		// 头像不再按角色 id 写死：没有提供方的图时，兜底只按档案 id 稳定取一张。
		expect(inputModel.routing?.participants[0]?.avatar).toMatch(/^\.\/agent-team-avatars\/.+\.webp$/);
		expect(inputModel.routing?.participants[0]?.badgeLabel).toBe("Leader");
		expect(inputModel.routing?.participants[1]?.badgeLabel).toBe("Build");
		expect(inputModel.routing?.participants[2]?.badgeLabel).toBe("Member");
		expect(inputModel.routing?.participants[0]?.statusLabel).toBeUndefined();
		expect(inputModel.routing?.labels.trigger).toBeTypeOf("string");
		expect(inputModel.routing?.labels.selected(2)).toBeTypeOf("string");
		expect(inputModel.leadingTools[0]?.kind).toBe("execution-mode");
		expect(inputModel.trailingTools[0]?.kind).toBe("context-usage");
		// 团队会话页不传装饰，输入框不带冬季积雪。
		expect(inputModel.cardDecor).toBeUndefined();
		expect(inputModel.labels.toolbar.queue).toBe("inputBar.toolbar.queue");

		act(() => {
			expect(inputModel.actions.handleEnter()).toBe(true);
			inputModel.routing?.participants[0]?.onSelect();
			inputModel.actions.removeImage("C:/workspace/brief.md");
		});

		expect(viewActions.send).toHaveBeenCalledOnce();
		expect(viewActions.send).toHaveBeenCalledWith("followUp");
		expect(captured.insertMemberToken).toHaveBeenLastCalledWith(
			"member-1",
			"research",
			"Research",
			expect.any(String),
			"@research",
		);
		expect(viewActions.removeAttachment).toHaveBeenCalledWith("C:/workspace/brief.md");
	});

	it("passes the host-supplied card decor through to the input bar", () => {
		const Decor = () => null;
		render(
			<TeamComposerConnector model={model()} actions={actions()} workSurface={null} cardDecor={Decor} />,
		);
		expect(captured.model?.cardDecor).toBe(Decor);
	});

	it("远程项目里拖入本机文件，先复制进会话缓存再作为附件加入", async () => {
		const stageLocalAttachments = vi.fn(async (_sessionId: string, sourcePaths: readonly string[]) =>
			sourcePaths.map((sourcePath) => ({
				sourcePath,
				status: "staged" as const,
				path: `/Users/me/.astravia/image-cache/session-1/attachments/ab12/${sourcePath.split("/").pop()}`,
				sizeBytes: 1,
			})),
		);
		const diagram = new File([new Uint8Array([1])], "diagram.png", { type: "image/png" });
		Object.defineProperty(window, "astravia", {
			configurable: true,
			value: {
				config: { get: vi.fn(async () => ({})) },
				dialog: { stageLocalAttachments },
				fs: { pathForFile: () => "/Users/me/Desktop/diagram.png" },
			},
		});
		const editor = createEditor({
			namespace: "team-composer-remote-drop-test",
			nodes: [FileTokenNode, ImageTokenNode],
			onError: (error) => {
				throw error;
			},
		});
		editor.update(
			() => {
				const paragraph = $createParagraphNode();
				$getRoot().append(paragraph);
				paragraph.selectEnd();
			},
			{ discrete: true },
		);
		setInputEditor(editor);
		const viewActions = actions();
		render(
			<TeamComposerConnector
				model={model({ projectCwd: "ssh://build-01/srv/app" })}
				actions={viewActions}
				workSurface={null}
			/>,
		);

		await act(async () => {
			captured.model?.dropZone.onDrop({
				dataTransfer: { types: ["Files"], files: [diagram] },
				preventDefault: vi.fn(),
				stopPropagation: vi.fn(),
			} as unknown as Parameters<InputBarModel["dropZone"]["onDrop"]>[0]);
		});

		const stagedPath = "/Users/me/.astravia/image-cache/session-1/attachments/ab12/diagram.png";
		await waitFor(() =>
			expect(editor.getEditorState().read(() => $readSegments())).toEqual([
				{ kind: "image", path: stagedPath },
				{ kind: "text", text: " " },
			]),
		);
		expect(stageLocalAttachments.mock.calls).toEqual([["session-1", ["/Users/me/Desktop/diagram.png"]]]);
		expect(viewActions.addAttachments).not.toHaveBeenCalled();
	});

	it("内部拖入目录时保留目录语义，路径即使以图片扩展名结尾也不当作图片", async () => {
		const editor = createTestEditor("team-composer-internal-directory-drop-test");
		setInputEditor(editor);
		render(<TeamComposerConnector model={model()} actions={actions()} workSurface={null} />);

		await act(async () => {
			captured.model?.dropZone.onDrop({
				dataTransfer: {
					types: ["application/astravia-path"],
					files: [],
					getData: (type: string) => {
						if (type === "application/astravia-path") return "C:/workspace/album.png";
						if (type === "application/astravia-path-meta") {
							return JSON.stringify({ isDirectory: true, name: "album.png" });
						}
						return "";
					},
				},
				preventDefault: vi.fn(),
				stopPropagation: vi.fn(),
			} as unknown as Parameters<InputBarModel["dropZone"]["onDrop"]>[0]);
		});

		expect(editor.getEditorState().read(() => $readSegments())).toEqual([
			{ kind: "file", path: "C:/workspace/album.png", isDirectory: true },
			{ kind: "text", text: " " },
		]);
	});

	it("外部拖入目录时按目录文件 token 插入，而不是图片 token", async () => {
		const pathForFile = vi.fn((file: File) => `C:/workspace/${file.name}`);
		Object.defineProperty(window, "astravia", {
			configurable: true,
			value: { config: { get: vi.fn(async () => ({})) }, fs: { pathForFile } },
		});
		const entryFolder = new File([new Uint8Array([1])], "cover.png", { type: "image/png" });
		const emptyFolder = new File([], "empty", { type: "" });
		const editor = createTestEditor("team-composer-external-directory-drop-test");
		setInputEditor(editor);
		render(<TeamComposerConnector model={model()} actions={actions()} workSurface={null} />);

		await act(async () => {
			captured.model?.dropZone.onDrop({
				dataTransfer: {
					types: ["Files"],
					files: [entryFolder, emptyFolder],
					items: [
						{ webkitGetAsEntry: () => ({ isDirectory: true }) },
						undefined,
					],
				},
				preventDefault: vi.fn(),
				stopPropagation: vi.fn(),
			} as unknown as Parameters<InputBarModel["dropZone"]["onDrop"]>[0]);
		});

		expect(editor.getEditorState().read(() => $readSegments())).toEqual([
			{ kind: "file", path: "C:/workspace/cover.png", isDirectory: true },
			{ kind: "text", text: " " },
			{ kind: "file", path: "C:/workspace/empty", isDirectory: true },
			{ kind: "text", text: " " },
		]);
	});

	it("准备远程附件期间切走会话后，不把附件插进新会话的输入框", async () => {
		let release!: (value: readonly { sourcePath: string; status: "staged"; path: string; sizeBytes: number }[]) => void;
		const staging = new Promise<readonly { sourcePath: string; status: "staged"; path: string; sizeBytes: number }[]>(
			(resolve) => {
				release = resolve;
			},
		);
		const stageLocalAttachments = vi.fn(() => staging);
		Object.defineProperty(window, "astravia", {
			configurable: true,
			value: {
				config: { get: vi.fn(async () => ({})) },
				dialog: { stageLocalAttachments },
				fs: { pathForFile: () => "/Users/me/Desktop/diagram.png" },
			},
		});
		const editor = createTestEditor("team-composer-session-switch-drop-test");
		setInputEditor(editor);
		const viewActions = actions();
		const { rerender } = render(
			<TeamComposerConnector
				model={model({ projectCwd: "ssh://build-01/srv/app", activeSessionId: "session-1" })}
				actions={viewActions}
				workSurface={null}
			/>,
		);

		await act(async () => {
			captured.model?.dropZone.onDrop({
				dataTransfer: {
					types: ["Files"],
					files: [new File([new Uint8Array([1])], "diagram.png", { type: "image/png" })],
				},
				preventDefault: vi.fn(),
				stopPropagation: vi.fn(),
			} as unknown as Parameters<InputBarModel["dropZone"]["onDrop"]>[0]);
		});
		expect(stageLocalAttachments).toHaveBeenCalledTimes(1);

		rerender(
			<TeamComposerConnector
				model={model({ projectCwd: "ssh://build-01/srv/app", activeSessionId: "session-2" })}
				actions={viewActions}
				workSurface={null}
			/>,
		);
		await act(async () => {
			release([
				{
					sourcePath: "/Users/me/Desktop/diagram.png",
					status: "staged",
					path: "/Users/me/.astravia/image-cache/session-1/attachments/ab12/diagram.png",
					sizeBytes: 1,
				},
			]);
			await Promise.resolve();
			await Promise.resolve();
		});

		expect(editor.getEditorState().read(() => $readSegments())).toEqual([]);
	});

	it("maps Ctrl+Enter to steer while keeping Enter as followUp", () => {
		const viewActions = actions();
		render(<TeamComposerConnector model={model()} actions={viewActions} workSurface={null} />);
		const inputModel = captured.model;
		if (!inputModel) throw new Error("InputBar model was not captured");
		act(() => {
			inputModel.actions.handleEnter(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true }));
		});
		expect(viewActions.send).toHaveBeenCalledWith("steer");
	});

	it("does not submit the same Ctrl+Enter KeyboardEvent twice", () => {
		const viewActions = actions();
		render(<TeamComposerConnector model={model()} actions={viewActions} workSurface={null} />);
		const inputModel = captured.model;
		if (!inputModel) throw new Error("InputBar model was not captured");
		const event = new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true });
		act(() => {
			inputModel.actions.handleEnter(event);
			inputModel.actions.handleEnter(event);
		});
		expect(viewActions.send).toHaveBeenCalledOnce();
		expect(viewActions.send).toHaveBeenCalledWith("steer");
	});

	it("surfaces a pending ask_user_question owned by one of the team member runtimes", () => {
		const store = createStore();
		store.set(pendingQuestionsAtom, {
			"runtime-1": {
				requestId: "question-request",
				sessionId: "runtime-1",
				questions: [
					{
						question: "Which approach?",
						header: "Approach",
						multiSelect: false,
						options: [
							{ label: "A", description: "First" },
							{ label: "B", description: "Second" },
						],
					},
				],
			},
		});
		const wrapper = ({ children }: { children: ReactNode }) => <Provider store={store}>{children}</Provider>;
		render(<TeamComposerConnector model={model()} actions={actions()} workSurface={null} />, { wrapper });

		expect(captured.model?.pendingQuestion).toMatchObject({
			requestId: "question-request",
			sessionId: "runtime-1",
		});
	});

	it("reports command panel expansion so the page can fade the hero away", () => {
		const onExpandedChange = vi.fn();
		render(
			<TeamComposerConnector
				model={model()}
				actions={actions()}
				workSurface={null}
				onExpandedChange={onExpandedChange}
			/>,
		);

		act(() => captured.model?.commands?.onTriggerChange({ kind: "slash", query: "", length: 1 }));
		expect(onExpandedChange).toHaveBeenLastCalledWith(true);

		act(() => captured.model?.commands?.onTriggerChange(null));
		expect(onExpandedChange).toHaveBeenLastCalledWith(false);
	});

	it("projects a scoped member mention back into an editor token", () => {
		render(
			<TeamComposerConnector
				model={model({
					draft: "@research review this",
					draftMemberMentions: [
						{ participantId: "member-1", handle: "research", start: 0, end: 9 },
					],
				})}
				actions={actions()}
				workSurface={null}
			/>,
		);

		expect(captured.model?.editor.segments).toEqual([
			expect.objectContaining({ kind: "member", memberId: "member-1", handle: "research" }),
			{ kind: "text", text: " review this" },
		]);
	});
});



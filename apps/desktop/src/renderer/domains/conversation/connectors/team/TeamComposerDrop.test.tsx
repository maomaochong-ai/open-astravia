// @vitest-environment jsdom

import { createAgentTeamFixture } from "@astravia/agent-team";
import { inputValueAtom } from "@shared/store/atoms";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { getDefaultStore } from "jotai";
import { $getRoot, $isElementNode, $isTextNode } from "lexical";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { InputBarModel } from "../../components/input-bar/types";
import { useNewSessionTeamDraft } from "../../components/new-session/useNewSessionTeamDraft";
import { teamTargetKey } from "../../components/new-session/target";
import { InputEditor } from "../../components/input-bar/editor/InputEditor";
import { getInputEditor, insertPlainText } from "../../components/input-bar/editor/inputEditorHandle";
import { TeamComposerConnector } from "./TeamComposerConnector";

if (typeof Range !== "undefined" && typeof Range.prototype.getBoundingClientRect !== "function") {
	Range.prototype.getBoundingClientRect = () =>
		({
			bottom: 0,
			height: 0,
			left: 0,
			right: 0,
			top: 0,
			width: 0,
			x: 0,
			y: 0,
			toJSON: () => ({}),
		}) as DOMRect;
}

const captured = vi.hoisted(() => ({
	model: undefined as InputBarModel | undefined,
}));

vi.mock("react-i18next", () => ({
	useTranslation: () => ({ t: (key: string) => key }),
}));

vi.mock("../../components/InputBar", () => ({
	InputBar: ({ model }: { model: InputBarModel }) => {
		captured.model = model;
		const { editor } = model;
		return (
			<div data-testid="drop-zone" onDrop={(event) => model.dropZone.onDrop(event)}>
				{editor.value !== undefined && editor.onValueChange ? (
					<InputEditor
						ariaLabel="Team prompt"
						editable={true}
						namespace={editor.namespace ?? "team-composer-drop-test"}
						value={editor.value}
						segments={editor.segments}
						history={editor.history}
						onValueChange={editor.onValueChange}
						persistenceId={editor.persistenceId}
						cwd={editor.cwd}
						onContextMenu={() => undefined}
						onEnter={() => false}
						onFocusChange={() => undefined}
					/>
				) : null}
			</div>
		);
	},
}));

const teamDocument = createAgentTeamFixture();
const team = teamDocument.teams[0];
if (!team) throw new Error("Agent Team fixture is missing");
const list = vi.fn(async () => teamDocument);
const listBlueprints = vi.fn(async () =>
	teamDocument.agents.map((agent) => ({ id: agent.blueprintId, avatarUrl: `provided:${agent.blueprintId}` })),
);
const createSessionRecord = vi.fn();
const setExecutionMode = vi.fn();
const sendMessage = vi.fn();
const prepareCwd = vi.fn(async () => "C:/workspace");
const onSent = vi.fn();

function NewSessionHarness(): JSX.Element {
	const result = useNewSessionTeamDraft({
		targetKey: teamTargetKey(team.id),
		projectSelection: null,
		prepareCwd,
		onSent,
	});
	if (!result.model || !result.actions) return <div data-testid="loading" />;
	return <TeamComposerConnector model={result.model} actions={result.actions} workSurface={null} />;
}

describe("TeamComposerConnector drop flow", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		getDefaultStore().set(inputValueAtom, "");
		Object.defineProperty(window, "astravia", {
			configurable: true,
			value: {
				config: { get: vi.fn(async () => ({})) },
				fs: { pathForFile: (file: File) => file.name },
				agentTeams: { list, listBlueprints, createSessionRecord, setExecutionMode, sendMessage },
			},
		});
	});

	it("inserts a dragged markdown file at the team prompt caret without re-spacing the draft", async () => {
		const original = String.raw`严格逐步（不准确）深度分析以上所有文档，给我生成一套完整的示例剧本《全球死考：刚下刑场你让我去考试》第一季，简体中文，markdown格式，格式完全遵循；文档命名为；保存到：D:\workspace1\work1\示例小说改编团剧本库；版本号定义为v0.1.0，每迭代一次版本号增加0.01，v0.1.10=v0.2.0，v0.9.10=v1.0.0；`;
		const droppedPath = String.raw`D:\workspace1\work1\示例小说原文\《示例文档》第一季.md`;
		const token = "@D:/workspace1/work1/示例小说原文/《示例文档》第一季.md";
		getDefaultStore().set(inputValueAtom, original);
		const pathForFile = vi.fn(() => droppedPath);
		Object.defineProperty(window, "astravia", {
			configurable: true,
			value: {
				config: { get: vi.fn(async () => ({})) },
				fs: { pathForFile },
				agentTeams: { list, listBlueprints, createSessionRecord, setExecutionMode, sendMessage },
			},
		});
		render(<NewSessionHarness />);

		await waitFor(() => {
			const editor = getInputEditor();
			expect(editor).not.toBeNull();
			expect(editor?.getEditorState().read(() => $getRoot().getTextContent())).toBe(original);
		});
		const editor = getInputEditor();
		if (!editor) throw new Error("Input editor was not mounted");

		act(() => {
			editor.update(
				() => {
					const paragraph = $getRoot().getFirstChild();
					if (!$isElementNode(paragraph)) throw new Error("Missing paragraph");
					const text = paragraph.getFirstChild();
					if (!$isTextNode(text)) throw new Error("Missing draft text");
					text.select(0, 0);
				},
				{ discrete: true },
			);
		});

		const markdown = new File([new Uint8Array([1])], "《示例文档》第一季.md", { type: "text/markdown" });
		fireEvent.drop(screen.getByTestId("drop-zone"), {
			dataTransfer: { types: ["Files"], files: [markdown], getData: () => "" },
		});

		await waitFor(() => {
			expect(editor.getEditorState().read(() => $getRoot().getTextContent())).toBe(`${token} ${original}`);
		});
		await waitFor(() => expect(captured.model?.editor.value).toBe(`${token} ${original}`));
		expect(captured.model?.editor.value?.replaceAll(" ", "")).toBe(`${token}${original}`);
		expect(
			(captured.model?.editor.segments ?? []).filter(
				(segment) => segment.kind === "file" || segment.kind === "image",
			),
		).toEqual([
			{
				kind: "file",
				path: "D:/workspace1/work1/示例小说原文/《示例文档》第一季.md",
			},
		]);

		await act(async () => {
			insertPlainText("X");
		});
		await waitFor(() =>
			expect(editor.getEditorState().read(() => $getRoot().getTextContent())).toBe(`${token} X${original}`),
		);
		await waitFor(() => expect(captured.model?.editor.value).toBe(`${token} X${original}`));
	});
});

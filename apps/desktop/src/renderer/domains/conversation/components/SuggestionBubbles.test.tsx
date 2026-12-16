// @vitest-environment jsdom

import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { activeSessionAtom, inputSegmentsAtom, inputValueAtom, promptSuggestionsAtom } from "@shared/store/atoms";
import { getDefaultStore } from "jotai";
import { $getRoot, $isElementNode, $isTextNode, $setSelection, type LexicalEditor } from "lexical";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { InputEditor } from "./input-bar/editor/InputEditor";
import { getInputEditor } from "./input-bar/editor/inputEditorHandle";
import { SuggestionBubbles } from "./SuggestionBubbles";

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

vi.mock("react-i18next", () => ({
	useTranslation: () => ({ t: (key: string) => key }),
}));

const RUNTIME_ID = "runtime-suggestion-bubbles";
const SUGGESTION = "并补充细节";
const EDIT_BUTTON = "suggestionBubbles.editTooltip";

function seedSuggestionBubble(draft: string): void {
	const store = getDefaultStore();
	store.set(activeSessionAtom, {
		cwd: "C:/workspace",
		sessionPath: "C:/workspace/session.jsonl",
		runtimeId: RUNTIME_ID,
	});
	// 第一条显示在输入框里，气泡只渲染其余条目。
	store.set(promptSuggestionsAtom, { [RUNTIME_ID]: ["第一条建议", SUGGESTION] });
	store.set(inputSegmentsAtom, [{ kind: "text", text: draft }]);
	store.set(inputValueAtom, draft);
}

function renderComposer(): { onFocusChange: ReturnType<typeof vi.fn> } {
	const onFocusChange = vi.fn();
	render(
		<>
			<InputEditor
				ariaLabel="Prompt"
				editable
				namespace={`suggestion-bubbles-${Math.random()}`}
				onContextMenu={vi.fn()}
				onEnter={() => false}
				onFocusChange={onFocusChange}
			/>
			<SuggestionBubbles onSend={vi.fn(async () => undefined)} />
		</>,
	);
	return { onFocusChange };
}

async function editorWithText(text: string): Promise<LexicalEditor> {
	await waitFor(() => {
		const editor = getInputEditor();
		expect(editor?.getEditorState().read(() => $getRoot().getTextContent())).toBe(text);
	});
	const editor = getInputEditor();
	if (!editor) throw new Error("input editor is not mounted");
	return editor;
}

function selectCaret(editor: LexicalEditor, offset: number): void {
	editor.update(
		() => {
			const paragraph = $getRoot().getFirstChild();
			if (!$isElementNode(paragraph)) throw new Error("paragraph is missing");
			const text = paragraph.getFirstChild();
			if (!$isTextNode(text)) throw new Error("text node is missing");
			text.select(offset, offset);
		},
		{ discrete: true },
	);
}

describe("SuggestionBubbles", () => {
	beforeEach(() => {
		const store = getDefaultStore();
		store.set(activeSessionAtom, null);
		store.set(promptSuggestionsAtom, {});
		store.set(inputSegmentsAtom, []);
		store.set(inputValueAtom, "");
	});

	it("已有草稿时把建议插到当前光标处，保留前后文并聚焦输入框", async () => {
		const draft = "先看前文后看后文";
		const caret = 4;
		seedSuggestionBubble(draft);
		renderComposer();
		const editor = await editorWithText(draft);
		selectCaret(editor, caret);

		const editButton = screen.getByRole("button", { name: EDIT_BUTTON });
		fireEvent.mouseDown(editButton);
		fireEvent.click(editButton);

		const expected = `${draft.slice(0, caret)}${SUGGESTION}${draft.slice(caret)}`;
		await waitFor(() => expect(getDefaultStore().get(inputValueAtom)).toBe(expected));
		const textbox = screen.getByRole("textbox", { name: "Prompt" });
		await waitFor(() => expect(document.activeElement).toBe(textbox));
	});

	it("编辑器没有选区时把建议追加到草稿末尾", async () => {
		const draft = "已有草稿";
		seedSuggestionBubble(draft);
		renderComposer();
		const editor = await editorWithText(draft);
		editor.update(
			() => {
				$setSelection(null);
			},
			{ discrete: true },
		);

		act(() => {
			fireEvent.click(screen.getByRole("button", { name: EDIT_BUTTON }));
		});

		await waitFor(() => expect(getDefaultStore().get(inputValueAtom)).toBe(`${draft}${SUGGESTION}`));
	});
});

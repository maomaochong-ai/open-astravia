// @vitest-environment jsdom

import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { filePreviewAtom } from "@shared/store/atoms";
import { type InputSegment, parseInputSegments } from "@shared/lib/input-tokens";
import { $getRoot, $isElementNode, $isTextNode } from "lexical";
import { getDefaultStore } from "jotai";
import { createElement, useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { InputEditor } from "./InputEditor";
import {
	getInputEditor,
	insertFileToken,
	insertMemberToken,
	insertPlainText,
	replaceInputSegments,
} from "./inputEditorHandle";

// Lexical 在焦点选区提交后会用 Range 量位置；jsdom 没有实现这个几何 API。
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

function ControlledDraftEditor({
	initialValue,
	onValueChange,
}: {
	readonly initialValue: string;
	readonly onValueChange?: (value: string, segments?: readonly InputSegment[]) => void;
}): JSX.Element {
	const [value, setValue] = useState(initialValue);
	return createElement(InputEditor, {
		ariaLabel: "Controlled prompt",
		editable: true,
		namespace: "controlled-drop-regression",
		value,
		segments: parseInputSegments(value).segments,
		history: [],
		onValueChange: (next: string, segments?: readonly InputSegment[]) => {
			onValueChange?.(next, segments);
			setValue(next);
		},
		onContextMenu: vi.fn(),
		onEnter: () => false,
		onFocusChange: vi.fn(),
	});
}

describe("InputEditor controlled token mode", () => {
	it("keeps the caret at a file token after the controlled value round-trips", async () => {
		const onValueChange = vi.fn();
		render(createElement(ControlledDraftEditor, { initialValue: "原文段落", onValueChange }));
		await waitFor(() => expect(getInputEditor()).not.toBeNull());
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

		await act(async () => {
			insertFileToken(String.raw`D:\workspace1\work1\示例小说原文\《示例文档》第一季.md`);
		});

		const token = "@D:/workspace1/work1/示例小说原文/《示例文档》第一季.md";
		await waitFor(() =>
			expect(onValueChange).toHaveBeenLastCalledWith(`${token} 原文段落`, expect.any(Array)),
		);
		expect(editor.getEditorState().read(() => $getRoot().getTextContent())).toBe(`${token} 原文段落`);

		await act(async () => {
			insertPlainText("X");
		});

		await waitFor(() =>
			expect(editor.getEditorState().read(() => $getRoot().getTextContent())).toBe(`${token} X原文段落`),
		);
	});
	it("renders a connector-owned file reference with the existing file token node", async () => {
		const onValueChange = vi.fn();
		render(
			<InputEditor
				ariaLabel="Prompt"
				editable
				namespace="team-session"
				value="Review @C:/workspace/brief.md"
				history={[]}
				onValueChange={onValueChange}
				onContextMenu={vi.fn()}
				onEnter={() => false}
				onFocusChange={vi.fn()}
				onTriggerChange={vi.fn()}
			/>,
		);

		await waitFor(() => expect(screen.getByTitle("C:/workspace/brief.md")).toBeTruthy());
		expect(screen.getByText("brief.md")).toBeTruthy();
		expect(onValueChange).not.toHaveBeenCalled();
	});

	it("opens a file token in the preview when clicked, like file badges in sent messages", async () => {
		const path = "/Users/me/.astravia/image-cache/draft/pasted-1.txt";
		render(
			<InputEditor
				ariaLabel="Prompt"
				editable
				namespace="file-token-preview"
				value={`See @${path}`}
				history={[]}
				onValueChange={vi.fn()}
				onContextMenu={vi.fn()}
				onEnter={() => false}
				onFocusChange={vi.fn()}
			/>,
		);

		const chip = await screen.findByTitle(path);
		fireEvent.click(chip);

		// 窄屏（jsdom 默认宽度）走全屏浮层预览；关键是没有会话 cwd 时也照样能点开。
		expect(getDefaultStore().get(filePreviewAtom)).toEqual({ name: "pasted-1.txt", path });
	});

	it("routes shared editor commands back through a connector-owned value", async () => {
		const onValueChange = vi.fn();
		render(
			<InputEditor
				ariaLabel="Prompt"
				editable
				namespace="team-session-command"
				value=""
				history={[]}
				onValueChange={onValueChange}
				onContextMenu={vi.fn()}
				onEnter={() => false}
				onFocusChange={vi.fn()}
			/>,
		);

		await act(async () => {
			replaceInputSegments(parseInputSegments("Review @C:/workspace/brief.md").segments);
		});

		await waitFor(() =>
			expect(onValueChange).toHaveBeenCalledWith("Review @C:/workspace/brief.md", expect.any(Array)),
		);
		expect(screen.getByTitle("C:/workspace/brief.md")).toBeTruthy();
	});

	it("renders selected members as a distinct inline token while projecting @handle text", async () => {
		const onValueChange = vi.fn();
		render(
			<InputEditor
				ariaLabel="Prompt"
				editable
				namespace="team-member-token"
				value=""
				history={[]}
				onValueChange={onValueChange}
				onContextMenu={vi.fn()}
				onEnter={() => false}
				onFocusChange={vi.fn()}
			/>,
		);

		await act(async () => {
			insertMemberToken("member-research", "research", "Research", "./avatar.webp", "Leader");
		});

		await waitFor(() => expect(screen.getByTitle("Research · Leader")).toBeTruthy());
		expect(screen.getByText("@Research")).toBeTruthy();
		await waitFor(() =>
			expect(onValueChange).toHaveBeenCalledWith(
				"@research ",
				expect.arrayContaining([
					expect.objectContaining({ kind: "member", memberId: "member-research", handle: "research" }),
				]),
			),
		);
	});

	it("does not publish or overwrite IME composition text until composition ends", async () => {
		const onValueChange = vi.fn();
		const commonProps = {
			ariaLabel: "Prompt",
			editable: true,
			namespace: "team-ime-compose",
			value: "",
			history: [],
			onValueChange,
			onContextMenu: vi.fn(),
			onEnter: () => false,
			onFocusChange: vi.fn(),
		} as const;
		const { rerender } = render(<InputEditor {...commonProps} />);
		const editor = screen.getByLabelText("Prompt");

		fireEvent.compositionStart(editor);
		await act(async () => {
			replaceInputSegments(parseInputSegments("ni").segments);
		});
		expect(onValueChange).not.toHaveBeenCalled();

		// 组合期间的外部 props 变化不能立刻回写编辑器，否则 IME 候选会被打断。
		rerender(<InputEditor {...commonProps} value="外部草稿" />);
		expect(editor.textContent).toBe("ni");

		fireEvent.compositionEnd(editor);
		await waitFor(() => expect(editor.textContent).toBe("外部草稿"));
		expect(onValueChange).not.toHaveBeenCalled();
	});

	it("publishes the final composed text after composition ends", async () => {
		const onValueChange = vi.fn();
		render(
			<InputEditor
				ariaLabel="Prompt"
				editable
				namespace="team-ime-commit"
				value=""
				history={[]}
				onValueChange={onValueChange}
				onContextMenu={vi.fn()}
				onEnter={() => false}
				onFocusChange={vi.fn()}
			/>,
		);
		const editor = screen.getByLabelText("Prompt");
		fireEvent.compositionStart(editor);
		await act(async () => {
			replaceInputSegments(parseInputSegments("nihao").segments);
		});
		expect(onValueChange).not.toHaveBeenCalled();

		fireEvent.compositionEnd(editor);
		await waitFor(() => expect(onValueChange).toHaveBeenCalledWith("nihao", expect.any(Array)));
	});

	it("updates token semantics when the controlled text itself stays unchanged", async () => {
		const onValueChange = vi.fn();
		const commonProps = {
			ariaLabel: "Prompt",
			editable: true,
			namespace: "team-member-scope-switch",
			value: "@research",
			history: [],
			onValueChange,
			onContextMenu: vi.fn(),
			onEnter: () => false,
			onFocusChange: vi.fn(),
			onTriggerChange: vi.fn(),
		} as const;
		const { rerender } = render(<InputEditor {...commonProps} />);

		expect(screen.queryByTitle("Research · Leader")).toBeNull();
		rerender(
			<InputEditor
				{...commonProps}
				segments={[
					{
						kind: "member",
						memberId: "member-research",
						handle: "research",
						label: "Research",
						meta: "Leader",
					},
				]}
			/>,
		);

		await waitFor(() => expect(screen.getByTitle("Research · Leader")).toBeTruthy());
		rerender(<InputEditor {...commonProps} segments={[{ kind: "text", text: "@research" }]} />);
		await waitFor(() => expect(screen.queryByTitle("Research · Leader")).toBeNull());
		expect(onValueChange).not.toHaveBeenCalled();
	});
});

describe("InputEditor default composer projection", () => {
	it("复制粘贴恢复的结构化 token 会同步到发送快照", async () => {
		const { inputSegmentsAtom, inputValueAtom } = await import("@shared/store/atoms");
		const segments = [
			{ kind: "text" as const, text: "检查 " },
			{ kind: "file" as const, path: "C:/workspace/screenshot.png", isDirectory: false },
			{ kind: "text" as const, text: " 然后调整" },
		];
		const store = getDefaultStore();
		store.set(inputValueAtom, "");
		store.set(inputSegmentsAtom, []);
		render(
			<InputEditor
				ariaLabel="Prompt"
				editable
				namespace="default-composer-structured-snapshot"
				history={[]}
				onContextMenu={vi.fn()}
				onEnter={() => false}
				onFocusChange={vi.fn()}
			/>,
		);

		await act(async () => replaceInputSegments(segments));

		await waitFor(() => expect(store.get(inputSegmentsAtom)).toEqual(segments));
		expect(store.get(inputValueAtom)).toBe("检查 @C:/workspace/screenshot.png 然后调整");
	});

	it("切换会话恢复草稿时不会按扩展名改写 token 类型", async () => {
		const { inputSegmentsAtom, inputValueAtom } = await import("@shared/store/atoms");
		const store = getDefaultStore();
		store.set(inputValueAtom, "");
		store.set(inputSegmentsAtom, []);
		render(
			<InputEditor
				ariaLabel="Prompt"
				editable
				namespace="default-composer-draft-restore"
				history={[]}
				onContextMenu={vi.fn()}
				onEnter={() => false}
				onFocusChange={vi.fn()}
			/>,
		);
		const restored = [{ kind: "file" as const, path: "C:/workspace/screenshot.png", isDirectory: false }];

		act(() => {
			store.set(inputSegmentsAtom, restored);
			store.set(inputValueAtom, "@C:/workspace/screenshot.png");
		});

		await waitFor(() => expect(screen.getByTitle("C:/workspace/screenshot.png")).toBeTruthy());
		expect(store.get(inputSegmentsAtom)).toEqual(restored);
	});
});

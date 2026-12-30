// @vitest-environment jsdom

import {
	$createParagraphNode,
	$createTextNode,
	$getRoot,
	$setSelection,
	createEditor,
	type LexicalEditor,
} from "lexical";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
	clearSpeechText,
	insertConnectorToken,
	insertFileToken,
	insertFileTokens,
	insertInputParts,
	insertPlainText,
	prependPlainText,
	replaceSpeechText,
	setInputEditor,
} from "./inputEditorHandle";
import { ConnectorTokenNode, FileTokenNode, ImageTokenNode } from "./nodes";
import { $readSegments } from "./tokens/segments";
import { $removeTriggerBeforeCaret } from "./tokens/trigger";

describe("insertInputParts", () => {
	afterEach(() => setInputEditor(null));

	it("inserts an ordered text-image sequence with one editor update", async () => {
		const editor = createEditor({
			namespace: "input-editor-test",
			nodes: [ImageTokenNode],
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
		const update = vi.spyOn(editor, "update");
		const committed = new Promise<void>((resolve) => {
			const unregister = editor.registerUpdateListener(() => {
				unregister();
				resolve();
			});
		});

		insertInputParts([
			{ kind: "text", text: "before " },
			{ kind: "image", path: "C:/one.png" },
			{ kind: "text", text: "middle " },
			{ kind: "image", path: "C:/two.png" },
		]);
		await committed;

		expect(update).toHaveBeenCalledOnce();
		expect(editor.getEditorState().read(() => $getRoot().getTextContent())).toBe(
			"before @C:/one.png middle @C:/two.png ",
		);
	});
});

describe("file token spacing and caret", () => {
	afterEach(() => setInputEditor(null));

	function editorWithText(text: string, selectionOffset = text.length) {
		const editor = createEditor({
			namespace: "input-editor-token-spacing-test",
			nodes: [FileTokenNode, ImageTokenNode],
			onError: (error) => {
				throw error;
			},
		});
		editor.update(
			() => {
				const paragraph = $createParagraphNode();
				const node = $createTextNode(text);
				paragraph.append(node);
				$getRoot().append(paragraph);
				node.select(selectionOffset, selectionOffset);
			},
			{ discrete: true },
		);
		setInputEditor(editor);
		return editor;
	}

	function nextCommit(editor: LexicalEditor): Promise<void> {
		return new Promise((resolve) => {
			const unregister = editor.registerUpdateListener(() => {
				unregister();
				resolve();
			});
		});
	}

	function textOf(editor: LexicalEditor): string {
		return editor.getEditorState().read(() => $getRoot().getTextContent());
	}

	it("inserts a file token at the caret without duplicating existing whitespace", async () => {
		const editor = editorWithText(" foo", 0);
		const committed = nextCommit(editor);
		insertFileToken("C:/workspace/notes.md");
		await committed;

		expect(textOf(editor)).toBe("@C:/workspace/notes.md foo");

		const typing = nextCommit(editor);
		insertPlainText("X");
		await typing;

		expect(textOf(editor)).toBe("@C:/workspace/notes.md Xfoo");
	});

	it("separates a token from text on both sides when dropped inside a word", async () => {
		const editor = editorWithText("abcd", 2);
		const committed = nextCommit(editor);
		insertFileToken("C:/workspace/notes.md");
		await committed;

		expect(textOf(editor)).toBe("ab @C:/workspace/notes.md cd");
	});

	it("separates multiple tokens inserted in one editor update", async () => {
		const editor = editorWithText("abc", 0);
		const committed = nextCommit(editor);
		insertFileTokens([
			{ path: "C:/workspace/a.md", isDirectory: false },
			{ path: "C:/workspace/b.md", isDirectory: false },
		]);
		await committed;

		expect(textOf(editor)).toBe("@C:/workspace/a.md @C:/workspace/b.md abc");
	});

	it("inserts plain text at the caret in the middle of an existing draft", async () => {
		const editor = editorWithText("abc", 1);
		const committed = nextCommit(editor);
		insertPlainText("X");
		await committed;

		expect(textOf(editor)).toBe("aXbc");
	});

	it("appends plain text when the editor has no selection", async () => {
		const editor = editorWithText("abc", 1);
		editor.update(
			() => {
				$setSelection(null);
			},
			{ discrete: true },
		);
		const committed = nextCommit(editor);
		insertPlainText("X");
		await committed;

		expect(textOf(editor)).toBe("abcX");
	});

	it("replaces a selected range with plain text", async () => {
		const editor = createEditor({
			namespace: "input-editor-plain-replace-test",
			onError: (error) => {
				throw error;
			},
		});
		editor.update(
			() => {
				const paragraph = $createParagraphNode();
				const node = $createTextNode("old text");
				paragraph.append(node);
				$getRoot().append(paragraph);
				node.select(0, 3);
			},
			{ discrete: true },
		);
		setInputEditor(editor);
		const committed = nextCommit(editor);
		insertPlainText("new");
		await committed;

		expect(textOf(editor)).toBe("new text");
	});

	it("replaces a selected range with the token and its separator", async () => {
		const editor = createEditor({
			namespace: "input-editor-token-replace-test",
			nodes: [FileTokenNode],
			onError: (error) => {
				throw error;
			},
		});
		editor.update(
			() => {
				const paragraph = $createParagraphNode();
				const node = $createTextNode("old text");
				paragraph.append(node);
				$getRoot().append(paragraph);
				node.select(0, 3);
			},
			{ discrete: true },
		);
		setInputEditor(editor);
		const committed = nextCommit(editor);
		insertFileToken("C:/workspace/notes.md");
		await committed;

		expect(textOf(editor)).toBe("@C:/workspace/notes.md text");
	});
});

describe("prependPlainText", () => {
	afterEach(() => setInputEditor(null));

	function editorWith(text?: string) {
		const editor = createEditor({
			namespace: "input-editor-prepend-test",
			nodes: [ImageTokenNode],
			onError: (error) => {
				throw error;
			},
		});
		editor.update(
			() => {
				const paragraph = $createParagraphNode();
				if (text !== undefined) paragraph.append($createTextNode(text));
				$getRoot().append(paragraph);
				// 光标停在末尾：用户刚打完字的真实状态。
				paragraph.selectEnd();
			},
			{ discrete: true },
		);
		setInputEditor(editor);
		return editor;
	}

	it("puts the text in front of what the user already typed", async () => {
		const editor = editorWith("深色主题");
		const committed = new Promise<void>((resolve) => {
			const unregister = editor.registerUpdateListener(() => {
				unregister();
				resolve();
			});
		});

		prependPlainText("帮我设计一个 App 界面：");
		await committed;

		// 光标当时在末尾，插入位置仍必须是开头——这正是它不能复用 insertPlainText 的原因。
		expect(editor.getEditorState().read(() => $getRoot().getTextContent())).toBe("帮我设计一个 App 界面：深色主题");
	});

	it("works on an empty draft", async () => {
		const editor = editorWith();
		const committed = new Promise<void>((resolve) => {
			const unregister = editor.registerUpdateListener(() => {
				unregister();
				resolve();
			});
		});

		prependPlainText("帮我设计一张海报：");
		await committed;

		expect(editor.getEditorState().read(() => $getRoot().getTextContent())).toBe("帮我设计一张海报：");
	});
});

describe("trigger replacement", () => {
	it.each(["已有描述/skill", "已有描述@research"])(
		"removes only the trailing trigger after existing text: %s",
		async (text) => {
			const editor = createEditor({
				namespace: "trigger-replacement-test",
				onError: (error) => {
					throw error;
				},
			});
			editor.update(
				() => {
					const paragraph = $createParagraphNode();
					paragraph.append($createTextNode(text));
					$getRoot().append(paragraph);
					paragraph.selectEnd();
				},
				{ discrete: true },
			);
			setInputEditor(editor);

			const committed = new Promise<void>((resolve) => {
				const unregister = editor.registerUpdateListener(() => {
					unregister();
					resolve();
				});
			});
			editor.update(() => $removeTriggerBeforeCaret());
			await committed;

			expect(editor.getEditorState().read(() => $getRoot().getTextContent())).toBe("已有描述");
			setInputEditor(null);
		},
	);
});

describe("replaceSpeechText", () => {
	afterEach(() => {
		clearSpeechText();
		setInputEditor(null);
	});

	function editorWithContent(initialText?: string): LexicalEditor {
		const editor = createEditor({
			namespace: "speech-input-editor-test",
			onError: (error) => {
				throw error;
			},
		});
		editor.update(
			() => {
				const paragraph = $createParagraphNode();
				if (initialText !== undefined) paragraph.append($createTextNode(initialText));
				$getRoot().append(paragraph);
				paragraph.selectEnd();
			},
			{ discrete: true },
		);
		setInputEditor(editor);
		return editor;
	}

	function textOf(editor: LexicalEditor): string {
		return editor.getEditorState().read(() => $getRoot().getTextContent());
	}

	function dropSelection(editor: LexicalEditor): void {
		editor.update(
			() => {
				$setSelection(null);
			},
			{ discrete: true },
		);
	}

	async function commit(_editor: LexicalEditor, action: () => void): Promise<void> {
		action();
		// Lexical 的非 discrete update 在微任务里提交，让出宏任务确保断言读到最新状态。
		await new Promise<void>((resolve) => setTimeout(resolve, 0));
	}

	// 回归：点击麦克风按钮后编辑器失焦，Windows 上 Lexical 选区会变成 null。
	// 旧实现会把 partial/final 静默丢弃，表现为「能录音但输入框不出字」。
	it("inserts partial and final text when the editor has lost its selection", async () => {
		const editor = editorWithContent("草稿：");
		dropSelection(editor);

		await commit(editor, () => replaceSpeechText("你好"));
		expect(textOf(editor)).toBe("草稿：你好");

		// 每个 partial 之前都模拟一次失焦，验证 partial 仍是替换而不是重复追加。
		dropSelection(editor);
		await commit(editor, () => replaceSpeechText("你好世界"));
		expect(textOf(editor)).toBe("草稿：你好世界");

		dropSelection(editor);
		await commit(editor, () => replaceSpeechText("你好世界。"));
		expect(textOf(editor)).toBe("草稿：你好世界。");

		clearSpeechText();
		dropSelection(editor);
		await commit(editor, () => replaceSpeechText("下一句"));
		expect(textOf(editor)).toBe("草稿：你好世界。下一句");
	});

	it("inserts into an empty editor that has no selection", async () => {
		const editor = editorWithContent();
		dropSelection(editor);

		await commit(editor, () => replaceSpeechText("你好"));
		await commit(editor, () => replaceSpeechText("你好世界"));

		expect(textOf(editor)).toBe("你好世界");
	});

	it("still replaces the previous speech segment when the caret moved elsewhere", async () => {
		const editor = editorWithContent("草稿：");
		dropSelection(editor);
		await commit(editor, () => replaceSpeechText("你好"));

		editor.update(
			() => {
				$getRoot().selectStart();
			},
			{ discrete: true },
		);
		await commit(editor, () => replaceSpeechText("你好世界"));

		expect(textOf(editor)).toBe("草稿：你好世界");
	});

	it("keeps the existing caret position for the first speech segment", async () => {
		const editor = editorWithContent("abcd");
		editor.update(
			() => {
				const paragraph = $getRoot().getFirstChild();
				if (paragraph) paragraph.selectStart();
			},
			{ discrete: true },
		);
		await commit(editor, () => replaceSpeechText("X"));

		expect(textOf(editor)).toBe("Xabcd");
	});
});

describe("insertConnectorToken", () => {
	afterEach(() => setInputEditor(null));

	it("指定工具的 MCP 引用写成 @mcp:服务名/工具名，读回时保留服务名与工具名", async () => {
		const editor = createEditor({
			namespace: "input-editor-connector-test",
			nodes: [ConnectorTokenNode],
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
		const committed = new Promise<void>((resolve) => {
			const unregister = editor.registerUpdateListener(() => {
				unregister();
				resolve();
			});
		});

		insertConnectorToken({ name: "github", label: "GitHub", tool: "list_issues" });
		await committed;

		expect(editor.getEditorState().read(() => $getRoot().getTextContent())).toBe("@mcp:github/list_issues ");
		expect(editor.getEditorState().read(() => $readSegments())).toEqual([
			{ kind: "connector", name: "github", tool: "list_issues", label: "GitHub" },
			{ kind: "text", text: " " },
		]);
	});
});

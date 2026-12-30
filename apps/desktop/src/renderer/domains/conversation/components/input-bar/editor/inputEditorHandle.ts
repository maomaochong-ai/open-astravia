import type { InputSegment } from "@shared/lib/input-tokens";
import {
	$createParagraphNode,
	$createRangeSelection,
	$getNodeByKey,
	$getRoot,
	$getSelection,
	$isRangeSelection,
	$isTextNode,
	$nodesOfType,
	$setSelection,
	type LexicalEditor,
	type LexicalNode,
} from "lexical";
import {
	$createConnectorTokenNode,
	$createFileTokenNode,
	$createImageTokenNode,
	$createMemberTokenNode,
	$createPluginTokenNode,
	$createSkillTokenNode,
	ImageTokenNode,
	MemberTokenNode,
} from "./nodes";
import { $applySegments, $insertTokenNodes, $readSegments, $readSelectedSegments } from "./tokens/segments";
import { $removeTriggerBeforeCaret } from "./tokens/trigger";

/**
 * 当前挂载的输入编辑器。
 *
 * 输入框的真相源是 Lexical EditorState，但插 token 的调用方散落在 composer 之外
 * （面板选中、@ 面板、拖拽、插件 setInputValue、首屏 skill 快选），全部 prop 下钻
 * 既啰嗦又要穿过 theme-ui 的视图边界，因此这里用一个模块级 handle 收口。
 * 同一时刻只可能有一个 InputBar 挂载（会话页与新会话页是不同路由）。
 * 未挂载时所有操作静默 no-op——批量任务 dialog 用的是自己的 textarea。
 */
let current: LexicalEditor | null = null;
let speechRange: { key: string; start: number; end: number } | null = null;

export function setInputEditor(editor: LexicalEditor | null): void {
	current = editor;
	if (!editor) speechRange = null;
}

export function getInputEditor(): LexicalEditor | null {
	return current;
}

export interface InsertTokenOptions {
	/**
	 * 面板选中时为 true：先回删用户键入的 `/foo` / `@foo` 触发词，再插 token。
	 * 拖拽、插件注入等没有触发词的入口必须留 false，否则会吃掉光标前的普通单词。
	 */
	replaceTrigger?: boolean;
}

export type InputInsertionPart =
	| { kind: "text"; text: string }
	| { kind: "image"; path: string }
	| { kind: "file"; path: string; isDirectory: boolean };

export function $insertInputParts(parts: readonly InputInsertionPart[]): void {
	for (const part of parts) {
		if (part.kind === "file") {
			$insertTokenNodes([$createFileTokenNode(part.path, part.isDirectory)]);
			continue;
		}
		if (part.kind === "image") {
			$insertTokenNodes([$createImageTokenNode(part.path)]);
			continue;
		}
		const selection = $getSelection();
		if ($isRangeSelection(selection)) selection.insertText(part.text);
	}
}

function insert(nodes: () => LexicalNode[], options?: InsertTokenOptions): void {
	current?.update(() => {
		if (options?.replaceTrigger) $removeTriggerBeforeCaret();
		$insertTokenNodes(nodes());
	});
}

export function insertSkillToken(name: string, alias?: string, icon?: string, options?: InsertTokenOptions): void {
	insert(() => [$createSkillTokenNode(name, alias, icon)], options);
}

/** 插入插件引用：插件是能力包，插入的是它本身而不是包内某个技能。 */
export function insertPluginToken(name: string, label?: string, icon?: string, options?: InsertTokenOptions): void {
	insert(() => [$createPluginTokenNode(name, label, icon)], options);
}

export interface ConnectorTokenInput {
	/** mcp.json 里的服务名。 */
	name: string;
	label: string;
	iconUrl?: string;
	/** 只引用该服务的某个工具时传入。 */
	tool?: string;
}

export function insertConnectorToken(connector: ConnectorTokenInput, options?: InsertTokenOptions): void {
	insert(
		() => [$createConnectorTokenNode(connector.name, connector.label, connector.iconUrl, connector.tool)],
		options,
	);
}

export function insertFileToken(path: string, isDirectory = false, options?: InsertTokenOptions): void {
	insert(() => [$createFileTokenNode(path, isDirectory)], options);
}

/**
 * 一次 Lexical transaction 插入多个文件 token。
 * 拖入几十个文件时逐项调 insertFileToken 会各触发一次投影 atom 与 React commit，
 * 输入框里已有很多文本时尤其明显，这里合并成一次更新。
 */
export function insertFileTokens(entries: readonly { path: string; isDirectory: boolean }[]): void {
	if (entries.length === 0) return;
	current?.update(() => {
		$insertTokenNodes(entries.map((entry) => $createFileTokenNode(entry.path, entry.isDirectory)));
	});
}

export function insertImageToken(path: string, options?: InsertTokenOptions): void {
	insert(() => [$createImageTokenNode(path)], options);
}

/** Insert a styled member reference while preserving its plain @handle wire form. */
export function insertMemberToken(
	memberId: string,
	handle: string,
	label: string,
	avatar?: string,
	meta?: string,
	options?: InsertTokenOptions,
): void {
	insert(() => [$createMemberTokenNode(memberId, handle, label, avatar, meta)], options);
}

export function removeMemberToken(memberId: string): void {
	current?.update(() => {
		for (const node of $nodesOfType(MemberTokenNode)) {
			if (node.getMemberId() === memberId) node.remove();
		}
	});
}

/**
 * 在一次 Lexical transaction 中插入一组文本和图片。批量粘贴不能逐项调用
 * insertImageToken / insertPlainText，否则每张图都会各自触发投影 atom、React
 * render 和 DOM commit。
 */
export function insertInputParts(parts: readonly InputInsertionPart[]): void {
	if (parts.length === 0) return;
	current?.update(() => $insertInputParts(parts));
}

/** 从文本流里移除某张图片的 token（上方缩略图行的 × 按钮）。 */
export function removeImageToken(path: string): void {
	current?.update(() => {
		for (const node of $nodesOfType(ImageTokenNode)) {
			if (node.getPath() === path) node.remove();
		}
	});
}

/** 整体替换内容（重编辑回填、外部 setInputValue）。 */
export function replaceInputSegments(segments: readonly InputSegment[]): void {
	current?.update(() => {
		$applySegments(segments);
	});
}

export function focusInputEditor(): void {
	current?.focus();
	// Lexical 的 focus() 只调度选区收敛，不保证失焦状态下 DOM 根节点重新获得焦点。
	current?.getRootElement()?.focus({ preventScroll: true });
}

/** 执行面板内建命令后移除 `/query`，不向输入流插入任何模型可见内容。 */
export function removeInputTrigger(): void {
	current?.update(() => $removeTriggerBeforeCaret());
}

/** 当前选区文本；无选区返回空串。右键菜单的复制/剪切依赖它。 */
export function readSelectionText(): string {
	if (!current) return "";
	return current.getEditorState().read(() => {
		const selection = $getSelection();
		if (!$isRangeSelection(selection) || selection.isCollapsed()) return "";
		return selection.getTextContent();
	});
}

/** Current selection in its lossless text/token representation for clipboard operations. */
export function readSelectionSegments(): InputSegment[] {
	if (!current) return [];
	return current.getEditorState().read(() => $readSelectedSegments());
}

export function readInputSegments(): readonly InputSegment[] {
	if (!current) return [];
	return current.getEditorState().read(() => $readSegments());
}

export function removeSelection(): void {
	current?.update(() => {
		const selection = $getSelection();
		if ($isRangeSelection(selection) && !selection.isCollapsed()) selection.removeText();
	});
}

/** 在光标处插入纯文本（右键粘贴、建议回填）。选区非空时替换选区，无选区时追加到末尾。 */
export function insertPlainText(text: string): void {
	current?.update(() => {
		const selection = $getSelection();
		if ($isRangeSelection(selection)) {
			selection.insertText(text);
			return;
		}
		$getRoot().selectEnd();
		const fallback = $getSelection();
		if ($isRangeSelection(fallback)) fallback.insertText(text);
	});
}

/**
 * 在草稿最前面插入纯文本，并把光标留在插入内容之后。
 *
 * 不走 insertPlainText：那个插在光标处，而用户多半刚点完别处、光标不在开头，甚至根本
 * 没聚焦过输入框。这里的语义是「给已有内容加个前缀」，位置必须由调用方定死。
 */
export function prependPlainText(text: string): void {
	current?.update(() => {
		const root = $getRoot();
		const paragraph = root.getFirstChild();
		const selection = $createRangeSelection();
		if (paragraph === null) {
			root.selectStart();
			const created = $getSelection();
			if ($isRangeSelection(created)) created.insertText(text);
			return;
		}
		selection.anchor.set(paragraph.getKey(), 0, "element");
		selection.focus.set(paragraph.getKey(), 0, "element");
		$setSelection(selection);
		selection.insertText(text);
	});
}

/** Replace the active `/` or `@` trigger with caller supplied plain text. */
export function insertTextAtTrigger(text: string): void {
	current?.update(() => {
		$removeTriggerBeforeCaret();
		const selection = $getSelection();
		if ($isRangeSelection(selection)) selection.insertText(text);
	});
}

/**
 * 流式语音文本：后续 partial 替换上一次识别片段，而不是不断追加。
 *
 * 点击麦克风按钮后编辑器常会失焦（Windows 上 Lexical 选区会变成 null），不能假设
 * `$getSelection()` 始终是 RangeSelection：没有选区时回退到草稿末尾，有上一次语音片段时
 * 无论当前光标在哪里都先恢复并替换该片段，避免文本被静默丢弃或重复追加。
 */
export function replaceSpeechText(text: string): void {
	if (!text) return;
	current?.update(() => {
		const previous = speechRange;
		const previousNode = previous ? $getNodeByKey(previous.key) : null;
		const canReplacePrevious =
			previous !== null &&
			$isTextNode(previousNode) &&
			previous.start >= 0 &&
			previous.start <= previous.end &&
			previous.end <= previousNode.getTextContentSize();
		if (canReplacePrevious) {
			const range = $createRangeSelection();
			range.setTextNodeRange(previousNode, previous.start, previousNode, previous.end);
			$setSelection(range);
		} else {
			speechRange = null;
			if (!$isRangeSelection($getSelection())) {
				const root = $getRoot();
				if (root.getFirstChild() === null) root.append($createParagraphNode());
				root.selectEnd();
			}
		}
		const nextSelection = $getSelection();
		if (!$isRangeSelection(nextSelection)) {
			speechRange = null;
			return;
		}
		nextSelection.insertText(text);
		const end = nextSelection.anchor.offset;
		speechRange = { key: nextSelection.anchor.key, start: end - text.length, end };
	});
}

export function clearSpeechText(): void {
	speechRange = null;
}

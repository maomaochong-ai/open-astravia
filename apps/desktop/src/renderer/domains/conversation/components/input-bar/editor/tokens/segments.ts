import type { InputSegment } from "@shared/lib/input-tokens";
import {
	$createLineBreakNode,
	$createParagraphNode,
	$createTextNode,
	$getRoot,
	$getSelection,
	$isElementNode,
	$isLineBreakNode,
	$isRangeSelection,
	$isTextNode,
	type LexicalNode,
} from "lexical";
import {
	$createConnectorTokenNode,
	$createFileTokenNode,
	$createImageTokenNode,
	$createMemberTokenNode,
	$createPluginTokenNode,
	$createSkillTokenNode,
	$isConnectorTokenNode,
	$isFileTokenNode,
	$isImageTokenNode,
	$isMemberTokenNode,
	$isPluginTokenNode,
	$isSkillTokenNode,
} from "../nodes";

function pushText(out: InputSegment[], text: string): void {
	if (text === "") return;
	const last = out[out.length - 1];
	if (last?.kind === "text") {
		last.text += text;
		return;
	}
	out.push({ kind: "text", text });
}

function collect(node: LexicalNode, out: InputSegment[]): void {
	if ($isSkillTokenNode(node)) {
		out.push({
			kind: "skill",
			name: node.getName(),
			...(node.getAlias() ? { alias: node.getAlias() } : {}),
			...(node.getIcon() ? { icon: node.getIcon() } : {}),
		});
		return;
	}
	if ($isPluginTokenNode(node)) {
		out.push({
			kind: "plugin",
			name: node.getName(),
			...(node.getLabel() ? { label: node.getLabel() } : {}),
			...(node.getIcon() ? { icon: node.getIcon() } : {}),
		});
		return;
	}
	if ($isConnectorTokenNode(node)) {
		out.push({
			kind: "connector",
			name: node.getName(),
			label: node.getLabel(),
			...(node.getTool() ? { tool: node.getTool() } : {}),
			...(node.getIconUrl() ? { iconUrl: node.getIconUrl() } : {}),
		});
		return;
	}
	if ($isFileTokenNode(node)) {
		out.push({ kind: "file", path: node.getPath(), isDirectory: node.isDirectory() });
		return;
	}
	if ($isImageTokenNode(node)) {
		out.push({ kind: "image", path: node.getPath() });
		return;
	}
	if ($isMemberTokenNode(node)) {
		out.push({
			kind: "member",
			memberId: node.getMemberId(),
			handle: node.getHandle(),
			label: node.getLabel(),
			...(node.getAvatar() ? { avatar: node.getAvatar() } : {}),
			...(node.getMeta() ? { meta: node.getMeta() } : {}),
		});
		return;
	}
	if ($isLineBreakNode(node)) {
		pushText(out, "\n");
		return;
	}
	if ($isTextNode(node)) {
		pushText(out, node.getTextContent());
		return;
	}
	if ($isElementNode(node)) {
		for (const child of node.getChildren()) collect(child, out);
	}
}

/** 读出当前编辑器内容的 segments 表示。须在 editor.read / editor.update 内调用。 */
export function $readSegments(): InputSegment[] {
	const out: InputSegment[] = [];
	const paragraphs = $getRoot().getChildren();
	paragraphs.forEach((paragraph, index) => {
		// 输入框语义是「单段 + 软换行」；真出现多段时按换行拼接，不丢内容。
		if (index > 0) pushText(out, "\n");
		collect(paragraph, out);
	});
	return out;
}

/**
 * Read the current range without flattening atomic tokens to their wire text.
 * Text nodes at either edge are sliced to the exact selected offsets; token
 * nodes keep the identity and presentation metadata needed for a lossless paste.
 */
export function $readSelectedSegments(): InputSegment[] {
	const selection = $getSelection();
	if (!$isRangeSelection(selection) || selection.isCollapsed()) return [];
	const [anchor, focus] = selection.getStartEndPoints();
	const [start, end] = selection.isBackward() ? [focus, anchor] : [anchor, focus];
	const out: InputSegment[] = [];
	for (const node of selection.getNodes()) {
		if ($isTextNode(node)) {
			const text = node.getTextContent();
			const from = start.type === "text" && start.key === node.getKey() ? start.offset : 0;
			const to = end.type === "text" && end.key === node.getKey() ? end.offset : text.length;
			pushText(out, text.slice(from, to));
			continue;
		}
		if (
			$isSkillTokenNode(node) ||
			$isPluginTokenNode(node) ||
			$isConnectorTokenNode(node) ||
			$isFileTokenNode(node) ||
			$isImageTokenNode(node) ||
			$isMemberTokenNode(node) ||
			$isLineBreakNode(node)
		) {
			collect(node, out);
		}
	}
	return out;
}

function segmentNodes(segment: InputSegment): LexicalNode[] {
	switch (segment.kind) {
		case "member":
			return [$createMemberTokenNode(segment.memberId, segment.handle, segment.label, segment.avatar, segment.meta)];
		case "skill":
			return [$createSkillTokenNode(segment.name, segment.alias, segment.icon)];
		case "plugin":
			return [$createPluginTokenNode(segment.name, segment.label, segment.icon)];
		case "connector":
			// 从旧文本还原时拿不到展示名与 logo，用真实名兜底；结构化来源保留完整展示信息。
			return [$createConnectorTokenNode(segment.name, segment.label ?? segment.name, segment.iconUrl)];
		case "file":
			return [$createFileTokenNode(segment.path, segment.isDirectory ?? false)];
		case "image":
			return [$createImageTokenNode(segment.path)];
		case "text": {
			const nodes: LexicalNode[] = [];
			const lines = segment.text.split("\n");
			lines.forEach((line, index) => {
				if (index > 0) nodes.push($createLineBreakNode());
				if (line !== "") nodes.push($createTextNode(line));
			});
			return nodes;
		}
	}
}

/** 用 segments 整体替换编辑器内容（外部写入 / 重编辑回填走这里）。 */
export function $applySegments(segments: readonly InputSegment[]): void {
	const root = $getRoot();
	root.clear();
	const paragraph = $createParagraphNode();
	for (const segment of segments) paragraph.append(...segmentNodes(segment));
	root.append(paragraph);
	paragraph.selectEnd();
}

/** Insert a structured segment range at the current selection without reparsing wire text. */
export function $insertSegments(segments: readonly InputSegment[]): void {
	const nodes = segments.flatMap(segmentNodes);
	if (nodes.length === 0) return;
	const selection = $getSelection();
	if ($isRangeSelection(selection)) {
		selection.insertNodes(nodes);
		return;
	}
	const paragraph = $getRoot().getLastChild();
	if ($isElementNode(paragraph)) {
		paragraph.append(...nodes);
		paragraph.selectEnd();
	}
}

type AdjacentSignal = "content" | "space" | "break";
type AdjacentKind = AdjacentSignal | "none";

function $leadingSignal(node: LexicalNode): AdjacentSignal | null {
	if ($isTextNode(node)) {
		const text = node.getTextContent();
		if (text === "") return null;
		return /^\s/.test(text) ? "space" : "content";
	}
	if ($isLineBreakNode(node)) return "break";
	if ($isElementNode(node)) {
		for (const child of node.getChildren()) {
			const signal = $leadingSignal(child);
			if (signal) return signal;
		}
		return null;
	}
	return "content";
}

function $trailingSignal(node: LexicalNode): AdjacentSignal | null {
	if ($isTextNode(node)) {
		const text = node.getTextContent();
		if (text === "") return null;
		return /\s$/.test(text) ? "space" : "content";
	}
	if ($isLineBreakNode(node)) return "break";
	if ($isElementNode(node)) {
		const children = node.getChildren();
		for (let index = children.length - 1; index >= 0; index -= 1) {
			const child = children[index];
			if (!child) continue;
			const signal = $trailingSignal(child);
			if (signal) return signal;
		}
		return null;
	}
	return "content";
}

function $nextKind(node: LexicalNode): AdjacentKind {
	let current: LexicalNode = node;
	while (true) {
		let sibling = current.getNextSibling();
		while (sibling) {
			const signal = $leadingSignal(sibling);
			if (signal) return signal;
			sibling = sibling.getNextSibling();
		}
		const parent = current.getParent();
		if (!$isElementNode(parent) || !parent.isInline()) return "none";
		current = parent;
	}
}

function $previousKind(node: LexicalNode): AdjacentKind {
	let current: LexicalNode = node;
	while (true) {
		let sibling = current.getPreviousSibling();
		while (sibling) {
			const signal = $trailingSignal(sibling);
			if (signal) return signal;
			sibling = sibling.getPreviousSibling();
		}
		const parent = current.getParent();
		if (!$isElementNode(parent) || !parent.isInline()) return "none";
		current = parent;
	}
}

function $precedingKindAt(node: LexicalNode, offset: number): AdjacentKind {
	if ($isTextNode(node)) {
		const text = node.getTextContent();
		if (offset > 0) {
			const char = text.charAt(offset - 1);
			if (char !== "") return /\s/.test(char) ? "space" : "content";
		}
		return $previousKind(node);
	}
	if ($isElementNode(node)) {
		const children = node.getChildren();
		const start = Math.min(offset, children.length) - 1;
		for (let index = start; index >= 0; index -= 1) {
			const child = children[index];
			if (!child) continue;
			const signal = $trailingSignal(child);
			if (signal) return signal;
		}
		return $previousKind(node);
	}
	return "none";
}

function $followingKindAt(node: LexicalNode, offset: number): AdjacentKind {
	if ($isTextNode(node)) {
		const text = node.getTextContent();
		if (offset < text.length) {
			const char = text.charAt(offset);
			if (char !== "") return /\s/.test(char) ? "space" : "content";
		}
		return $nextKind(node);
	}
	if ($isElementNode(node)) {
		const children = node.getChildren();
		for (let index = Math.max(0, offset); index < children.length; index += 1) {
			const child = children[index];
			if (!child) continue;
			const signal = $leadingSignal(child);
			if (signal) return signal;
		}
		return $nextKind(node);
	}
	return "none";
}

function $advanceCaretPastWhitespace(): void {
	const selection = $getSelection();
	if (!$isRangeSelection(selection)) return;
	const { anchor } = selection;
	if (anchor.type !== "text") return;
	const node = anchor.getNode();
	if (!$isTextNode(node)) return;
	const text = node.getTextContent();
	let offset = anchor.offset;
	while (offset < text.length && /\s/.test(text.charAt(offset))) offset += 1;
	if (offset !== anchor.offset) node.select(offset, offset);
}

/**
 * 在光标处插入 token，并确保它与相邻内容按行内/行首边界正确分隔——
 * 相邻 token 或内容之间没有空白时 `@a@b` 无法被 parseInputSegments 回读。
 */
export function $insertTokenNodes(nodes: readonly LexicalNode[]): void {
	if (nodes.length === 0) return;
	const selection = $getSelection();
	if (!$isRangeSelection(selection)) {
		const paragraph = $getRoot().getLastChild();
		if (!$isElementNode(paragraph)) return;
		const pieces: LexicalNode[] = [];
		if ($trailingSignal(paragraph) === "content") pieces.push($createTextNode(" "));
		for (const [index, node] of nodes.entries()) {
			if (index > 0) pieces.push($createTextNode(" "));
			pieces.push(node);
		}
		pieces.push($createTextNode(" "));
		paragraph.append(...pieces);
		paragraph.selectEnd();
		return;
	}
	if (!selection.isCollapsed()) selection.removeText();
	const insertion = $getSelection();
	if (!$isRangeSelection(insertion)) return;
	const { anchor } = insertion;
	const anchorNode = anchor.getNode();
	const needsLeading = $precedingKindAt(anchorNode, anchor.offset) === "content";
	const needsTrailing = $followingKindAt(anchorNode, anchor.offset) !== "space";
	const pieces: LexicalNode[] = [];
	if (needsLeading) pieces.push($createTextNode(" "));
	for (const [index, node] of nodes.entries()) {
		if (index > 0) pieces.push($createTextNode(" "));
		pieces.push(node);
	}
	if (needsTrailing) pieces.push($createTextNode(" "));
	insertion.insertNodes(pieces);
	if (!needsTrailing) $advanceCaretPastWhitespace();
}

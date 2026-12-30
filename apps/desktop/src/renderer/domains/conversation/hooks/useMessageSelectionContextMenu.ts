import { selectionToText } from "@shared/lib/formula-selection";
import { focusInputRequestAtom, inputValueAtom } from "@shared/store/atoms";
import { useSetAtom } from "jotai";
import { type MouseEvent, type RefObject, useCallback, useRef, useState } from "react";

export interface MessageSelectionMenuState {
	entryId?: string;
	origin?: HTMLElement;
	selectedText: string;
	x: number;
	y: number;
}

function readSelectedTextInContainer(container: HTMLElement | null): string {
	const selection = window.getSelection();
	if (!selection || selection.isCollapsed || selection.rangeCount === 0) return "";
	const text = selectionToText(selection);
	if (!text) return "";
	const anchor = selection.anchorNode;
	if (!container || !anchor || !container.contains(anchor)) return "";
	return text;
}

export interface MessageSelectionContextMenuModel {
	selection: MessageSelectionMenuState | null;
	close: () => void;
	containerRef: RefObject<HTMLDivElement | null>;
	onCopy: () => void;
	onAddToInput: () => void;
	onContextMenuCapture: (event: MouseEvent<HTMLDivElement>) => void;
}

/**
 * Selection-based right-click menu state for the message list.
 * Only opens when the user has selected text inside the list.
 *
 * `insertText` 覆盖「加到输入框」的落地处：团队会话的草稿不住在全局 inputValueAtom
 * 里，传进来的是它自己的 draft 写入器。
 */
export function useMessageSelectionContextMenu(insertText?: (text: string) => void): MessageSelectionContextMenuModel {
	const setInputValue = useSetAtom(inputValueAtom);
	const setFocusInputRequest = useSetAtom(focusInputRequestAtom);
	const containerRef = useRef<HTMLDivElement>(null);
	const [selection, setSelection] = useState<MessageSelectionMenuState | null>(null);

	const close = useCallback(() => setSelection(null), []);

	const onContextMenuCapture = useCallback((event: MouseEvent<HTMLDivElement>) => {
		const selectedText = readSelectedTextInContainer(containerRef.current);
		if (!selectedText) return;
		event.preventDefault();
		event.stopPropagation();
		const textSelection = window.getSelection();
		const anchor = textSelection?.anchorNode?.parentElement?.closest<HTMLElement>("[data-entry-id]");
		const focus = textSelection?.focusNode?.parentElement?.closest<HTMLElement>("[data-entry-id]");
		setSelection({
			selectedText,
			x: event.clientX,
			y: event.clientY,
			entryId: anchor && anchor === focus ? anchor.dataset.entryId : undefined,
			origin: anchor ?? undefined,
		});
	}, []);

	const onCopy = useCallback(() => {
		const text = selection?.selectedText ?? "";
		close();
		if (!text) return;
		void navigator.clipboard.writeText(text).catch((error) => {
			console.warn("[useMessageSelectionContextMenu] copy failed", error);
		});
	}, [close, selection?.selectedText]);

	const onAddToInput = useCallback(() => {
		const text = selection?.selectedText ?? "";
		close();
		if (!text) return;
		if (insertText) {
			insertText(text);
			return;
		}
		setInputValue(text);
		setFocusInputRequest((prev) => prev + 1);
	}, [close, insertText, selection?.selectedText, setFocusInputRequest, setInputValue]);

	return {
		selection,
		close,
		containerRef,
		onCopy,
		onAddToInput,
		onContextMenuCapture,
	};
}
